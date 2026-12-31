package com.nurturedesk.app;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.AssetManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;

import androidx.core.app.ActivityCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.k2fsa.sherpa.onnx.OnlineModelConfig;
import com.k2fsa.sherpa.onnx.OnlineRecognizer;
import com.k2fsa.sherpa.onnx.OnlineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OnlineStream;
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig;
import com.k2fsa.sherpa.onnx.OnlineZipformer2CtcModelConfig;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;

/**
 * 语音记录用的语音识别（把一句话转成文字交给前端解析，不保存录音）。
 *
 * 两条引擎：
 *  1. 离线引擎（优先）：随包内置 sherpa-onnx 中文流式模型 + 原生 16kHz PCM 录音。
 *     不依赖系统语音服务、不联网、不会有 OEM 识别服务的提示音；国内多数 ROM
 *     （ColorOS / OriginOS / MIUI 等）根本不向第三方应用暴露 RecognitionService，
 *     只靠系统 SpeechRecognizer 在这些手机上是「给了麦克风权限也用不了」。
 *  2. 系统引擎（兜底）：SpeechRecognizer。只在这台手机没内置模型可用时才走。
 *
 * 权限：
 *  - 麦克风权限（RECORD_AUDIO）被拒后，系统可能记住「不再询问」，再弹窗也不会出现；
 *    所以 start() 会先看 shouldShowRequestPermissionRationale，判断是「还能问」还是
 *    「只能去系统设置里开」，把结果交给前端展示「去系统设置」按钮；
 *  - openSettings() 直接打开本应用的系统设置页；status() 返回当前权限状态。
 *
 * 做法约定：所有耗时动作（解包模型、加载模型、录音识别）都在后台线程，主线程只收发消息。
 */
@CapacitorPlugin(
        name = "VoiceInput",
        permissions = {
                @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
        }
)
public class VoiceInputPlugin extends Plugin implements RecognitionListener {

    /** 离线模型目录：assets 里的 sherpa-model（构建前由 scripts/fetch-sherpa-model.mjs 准备），运行时解到 filesDir */
    private static final String MODEL_DIR = "sherpa-model";
    private static final int SAMPLE_RATE = 16000;
    /** 单次听写最长时间，超时自动收尾 */
    private static final long MAX_LISTEN_MS = 20000L;
    /** 每次读 100ms 音频（16000Hz × 0.1s） */
    private static final int CHUNK_SHORTS = 1600;
    private static final String PREFS = "nd_voice_input";
    private static final String KEY_ASKED = "mic_asked";

    private final Handler main = new Handler(Looper.getMainLooper());

    /** 系统引擎 */
    private SpeechRecognizer recognizer;
    private boolean systemListening = false;

    /** 离线引擎：模型较重，进程内只加载一次 */
    private static final Object MODEL_LOCK = new Object();
    private static OnlineRecognizer sharedRecognizer;

    /** 当前离线会话（同一时间只允许一个） */
    private static final class OfflineSession {
        final AudioRecord record;
        final OnlineRecognizer recognizer;
        final OnlineStream stream;
        volatile boolean stopRequested = false;
        volatile boolean cancelRequested = false;

        OfflineSession(AudioRecord record, OnlineRecognizer recognizer, OnlineStream stream) {
            this.record = record;
            this.recognizer = recognizer;
            this.stream = stream;
        }
    }

    private volatile OfflineSession offlineSession;

    /* ------------------------------------------------------------------ *
     *  插件方法
     * ------------------------------------------------------------------ */

    /** 保持老接口：现在离线引擎随包内置，语音识别总是可用 */
    @PluginMethod
    public void available(final PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("available", true);
        ret.put("system", systemEngineReady());
        ret.put("offline", true);
        call.resolve(ret);
    }

    /**
     * 当前权限与引擎状态：
     *  - permission: granted（已授权）/ prompt（还没问过）/ denied（拒过一次，还能再弹窗）/
     *                blocked（系统记住了拒绝，只能去系统设置里开）
     *  - system / offline: 这条引擎是否可用；system 只是「手机上有系统语音服务」，
     *                       auto 模式下只要有内置离线模型就优先用离线引擎
     */
    @PluginMethod
    public void status(final PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("permission", permissionLabel());
        ret.put("system", systemEngineReady());
        ret.put("offline", true);
        ret.put("modelReady", sharedRecognizer != null);
        call.resolve(ret);
    }

    /** 打开本应用的系统设置页（权限被系统记住拒绝时用） */
    @PluginMethod
    public void openSettings(final PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            i.setData(Uri.fromParts("package", getContext().getPackageName(), null));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Exception e) {
            // 打不开设置页：前端仍有文字提示，不阻塞
        }
        call.resolve();
    }

    /** 预热：提前准备离线模型（语音面板一打开就调，省得点麦克风再等） */
    @PluginMethod
    public void warmup(final PluginCall call) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                final JSObject ret = new JSObject();
                try {
                    ensureRecognizer();
                    ret.put("ready", true);
                } catch (Throwable e) {
                    ret.put("ready", false);
                    ret.put("message", describe(e));
                }
                main.post(new Runnable() {
                    @Override
                    public void run() {
                        call.resolve(ret);
                    }
                });
            }
        }, "nd-voice-warmup").start();
    }

    /**
     * 开始一次听写。无论成功失败都 resolve（不 reject），结果：
     *   { started: true, engine: 'offline' | 'system' }
     *   { started: false, reason: 'permission_denied' | 'permission_blocked' | 'busy' | ...,
     *     message: '给人看的原因' }
     */
    @PluginMethod
    public void start(final PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            doStart(call);
            return;
        }
        String label = permissionLabel();
        if ("blocked".equals(label)) {
            resolveStartFail(call, "permission_blocked", "麦克风权限被系统关掉了。点「去系统设置」，在权限里允许麦克风，再回来试。");
            return;
        }
        prefs().edit().putBoolean(KEY_ASKED, true).apply();
        requestPermissionForAlias("microphone", call, "micPermissionCallback");
    }

    @PermissionCallback
    private void micPermissionCallback(final PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            doStart(call);
            return;
        }
        if ("blocked".equals(permissionLabel())) {
            resolveStartFail(call, "permission_blocked", "麦克风权限被系统关掉了。点「去系统设置」，在权限里允许麦克风，再回来试。");
        } else {
            resolveStartFail(call, "permission_denied", "没有麦克风权限，不能语音记录。再点一次麦克风可以重新授权，或点「去系统设置」打开。");
        }
    }

    @PluginMethod
    public void stop(final PluginCall call) {
        if (recognizer != null && systemListening) {
            try {
                recognizer.stopListening();
            } catch (Exception e) {
                // 已经结束或服务断开：交给 onResults / onError 收尾
            }
        }
        OfflineSession s = offlineSession;
        if (s != null) s.stopRequested = true;
        call.resolve();
    }

    @PluginMethod
    public void cancel(final PluginCall call) {
        main.post(new Runnable() {
            @Override
            public void run() {
                destroySystemRecognizer();
            }
        });
        OfflineSession s = offlineSession;
        if (s != null) {
            s.cancelRequested = true;
            s.stopRequested = true;
        }
        call.resolve();
    }

    /* ------------------------------------------------------------------ *
     *  权限
     * ------------------------------------------------------------------ */

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private String permissionLabel() {
        if (getPermissionState("microphone") == PermissionState.GRANTED) return "granted";
        boolean asked = prefs().getBoolean(KEY_ASKED, false);
        if (!asked) return "prompt";
        boolean rationale = false;
        Activity act = getActivity();
        if (act != null) {
            try {
                rationale = ActivityCompat.shouldShowRequestPermissionRationale(act, Manifest.permission.RECORD_AUDIO);
            } catch (Exception e) {
                rationale = false;
            }
        }
        return rationale ? "denied" : "blocked";
    }

    private boolean systemEngineReady() {
        try {
            return SpeechRecognizer.isRecognitionAvailable(getContext());
        } catch (Exception e) {
            return false;
        }
    }

    /* ------------------------------------------------------------------ *
     *  启动分发
     * ------------------------------------------------------------------ */

    private void doStart(final PluginCall call) {
        String pref = call.getString("engine", "auto");
        boolean systemOk = systemEngineReady();
        if ("offline".equals(pref)) {
            startOffline(call);
            return;
        }
        if ("system".equals(pref)) {
            if (systemOk) startSystem(call);
            else startOffline(call);
            return;
        }
        // auto（默认）：能用包内离线模型就一直走离线引擎。系统语音服务只作没有内置模型时的兜底：
        // 很多国内 ROM 的 RecognitionService 能通过 isRecognitionAvailable 检查，真正识别时却
        // 直接回调一个错误码（服务没配置 / 需要联网 / 只给自家应用用），用户等半天只看到一句
        // 「语音识别没有成功」。所以「存在系统服务」不等于「系统识别可用」，不能优先它。
        if (bundledModelPresent() || !systemOk) {
            startOffline(call);
            return;
        }
        startSystem(call);
    }

    /** 包内是否带着离线模型（assets/sherpa-model：tokens.txt + 流式 zipformer 三件套或 CTC 单模型） */
    private boolean bundledModelPresent() {
        try {
            String[] names = getContext().getAssets().list(MODEL_DIR);
            if (names == null) return false;
            boolean tokens = false, enc = false, dec = false, joiner = false, ctc = false;
            for (String n : names) {
                if ("tokens.txt".equals(n)) tokens = true;
                else if ("encoder.onnx".equals(n)) enc = true;
                else if ("decoder.onnx".equals(n)) dec = true;
                else if ("joiner.onnx".equals(n)) joiner = true;
                else if ("model.onnx".equals(n)) ctc = true;
            }
            return tokens && ((enc && dec && joiner) || ctc);
        } catch (Exception e) {
            return false;
        }
    }

    private void resolveStartOk(final PluginCall call, final String engine) {
        main.post(new Runnable() {
            @Override
            public void run() {
                JSObject ret = new JSObject();
                ret.put("started", true);
                ret.put("engine", engine);
                call.resolve(ret);
            }
        });
    }

    private void resolveStartFail(final PluginCall call, final String reason, final String message) {
        main.post(new Runnable() {
            @Override
            public void run() {
                JSObject ret = new JSObject();
                ret.put("started", false);
                ret.put("reason", reason);
                ret.put("message", message);
                call.resolve(ret);
            }
        });
    }

    /* ------------------------------------------------------------------ *
     *  系统引擎（有 RecognitionService 的手机才用）
     * ------------------------------------------------------------------ */

    private void startSystem(final PluginCall call) {
        final String lang = call.getString("lang", "zh-CN");
        main.post(new Runnable() {
            @Override
            public void run() {
                try {
                    destroySystemRecognizer();
                    if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
                        resolveStartFail(call, "no_engine", "这台手机没有可用的系统语音识别服务");
                        return;
                    }
                    recognizer = SpeechRecognizer.createSpeechRecognizer(getContext());
                    recognizer.setRecognitionListener(VoiceInputPlugin.this);
                    Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
                    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang);
                    intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                    intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
                    intent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getContext().getPackageName());
                    systemListening = true;
                    recognizer.startListening(intent);
                    resolveStartOk(call, "system");
                } catch (Exception e) {
                    destroySystemRecognizer();
                    resolveStartFail(call, "system_failed", "语音识别启动失败：" + describe(e));
                }
            }
        });
    }

    private void destroySystemRecognizer() {
        systemListening = false;
        if (recognizer != null) {
            try {
                recognizer.cancel();
            } catch (Exception e) {
                // 忽略
            }
            try {
                recognizer.destroy();
            } catch (Exception e) {
                // 忽略
            }
            recognizer = null;
        }
    }

    @Override
    public void onReadyForSpeech(Bundle params) {
    }

    @Override
    public void onBeginningOfSpeech() {
    }

    @Override
    public void onRmsChanged(float rmsdB) {
    }

    @Override
    public void onBufferReceived(byte[] buffer) {
    }

    @Override
    public void onEndOfSpeech() {
    }

    @Override
    public void onPartialResults(Bundle partialResults) {
        if (partialResults == null) return;
        ArrayList<String> list = partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (list != null && !list.isEmpty() && list.get(0) != null) {
            emitPartial(list.get(0));
        }
    }

    @Override
    public void onResults(Bundle results) {
        systemListening = false;
        ArrayList<String> list = results == null ? null : results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        String text = (list != null && !list.isEmpty() && list.get(0) != null) ? list.get(0) : "";
        emitResult(text);
        destroySystemRecognizer();
    }

    @Override
    public void onError(int error) {
        boolean was = systemListening;
        systemListening = false;
        destroySystemRecognizer();
        if (!was) return;
        final int code = error;
        main.post(new Runnable() {
            @Override
            public void run() {
                JSObject d = new JSObject();
                d.put("code", code);
                notifyListeners("error", d);
            }
        });
    }

    @Override
    public void onEvent(int eventType, Bundle params) {
    }

    /* ------------------------------------------------------------------ *
     *  离线引擎（sherpa-onnx 流式模型 + AudioRecord 16kHz PCM）
     * ------------------------------------------------------------------ */

    private void startOffline(final PluginCall call) {
        if (offlineSession != null) {
            resolveStartFail(call, "busy", "上一段语音还在收尾，稍等半秒再试。");
            return;
        }
        new Thread(new Runnable() {
            @Override
            public void run() {
                OnlineRecognizer rec;
                try {
                    rec = ensureRecognizer();
                } catch (Throwable e) {
                    resolveStartFail(call, "model_failed", "离线语音模型没有准备好：" + describe(e));
                    return;
                }
                AudioRecord ar = null;
                OnlineStream stream = null;
                boolean started = false;
                try {
                    int minBuf = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
                    if (minBuf <= 0) throw new IOException("麦克风不支持 16kHz 录音");
                    int bufBytes = Math.max(minBuf * 2, 6400);
                    ar = buildRecord(bufBytes);
                    if (ar == null) throw new IOException("麦克风初始化失败，可能被别的应用占用了");
                    ar.startRecording();
                    if (ar.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) throw new IOException("麦克风没有启动");
                    stream = rec.createStream("");
                    OfflineSession sess = new OfflineSession(ar, rec, stream);
                    offlineSession = sess;
                    started = true;
                    resolveStartOk(call, "offline");
                    runOfflineLoop(sess);
                } catch (Throwable e) {
                    if (started) {
                        emitError("离线语音识别出错：" + describe(e));
                    } else {
                        resolveStartFail(call, "audio_failed", "语音识别启动失败：" + describe(e));
                    }
                    closeQuietly(ar, stream);
                }
            }
        }, "nd-voice-offline").start();
    }

    private void runOfflineLoop(OfflineSession sess) {
        short[] buf = new short[CHUNK_SHORTS];
        float[] fbuf = new float[CHUNK_SHORTS];
        long startedAt = System.currentTimeMillis();
        String lastPartial = "";
        String finalText = null;
        String failure = null;
        try {
            while (true) {
                if (sess.cancelRequested) break;
                int n = sess.record.read(buf, 0, buf.length);
                if (n <= 0) {
                    if (sess.cancelRequested) break;
                    if (n == AudioRecord.ERROR_INVALID_OPERATION || n == AudioRecord.ERROR_BAD_VALUE) {
                        failure = "录不到声音，请检查麦克风是否被占用";
                        break;
                    }
                    continue;
                }
                for (int i = 0; i < n; i++) {
                    fbuf[i] = buf[i] / 32768.0f;
                }
                float[] feed = (n == fbuf.length) ? fbuf : Arrays.copyOf(fbuf, n);
                sess.stream.acceptWaveform(feed, SAMPLE_RATE);
                while (sess.recognizer.isReady(sess.stream)) {
                    sess.recognizer.decode(sess.stream);
                }
                String text = clean(sess.recognizer.getResult(sess.stream).getText());
                if (!text.isEmpty() && !text.equals(lastPartial)) {
                    lastPartial = text;
                    emitPartial(text);
                }
                if (sess.recognizer.isEndpoint(sess.stream)) {
                    if (!text.isEmpty()) {
                        // 端点到了：补 0.8s 静音把尾字冲出来，再作为最终结果
                        float[] tail = new float[(int) (0.8f * SAMPLE_RATE)];
                        sess.stream.acceptWaveform(tail, SAMPLE_RATE);
                        while (sess.recognizer.isReady(sess.stream)) {
                            sess.recognizer.decode(sess.stream);
                        }
                        String t2 = clean(sess.recognizer.getResult(sess.stream).getText());
                        finalText = t2.isEmpty() ? text : t2;
                        break;
                    }
                    // 还没说话就触发端点（安静太久）：清空重新等
                    sess.recognizer.reset(sess.stream);
                    lastPartial = "";
                }
                if (sess.stopRequested) break;
                if (System.currentTimeMillis() - startedAt >= MAX_LISTEN_MS) break;
            }
            if (!sess.cancelRequested) {
                if (failure != null) {
                    emitError(failure);
                } else {
                    String out = finalText;
                    if (out == null) {
                        sess.stream.inputFinished();
                        while (sess.recognizer.isReady(sess.stream)) {
                            sess.recognizer.decode(sess.stream);
                        }
                        out = clean(sess.recognizer.getResult(sess.stream).getText());
                    }
                    emitResult(out);
                }
            }
        } catch (Throwable e) {
            if (!sess.cancelRequested) emitError("离线语音识别出错：" + describe(e));
        } finally {
            if (offlineSession == sess) offlineSession = null;
            closeQuietly(sess.record, sess.stream);
        }
    }

    private AudioRecord buildRecord(int bufBytes) {
        // 先用标准 MIC 音源：部分国内 ROM 会把第三方应用的 VOICE_RECOGNITION 音源
        // 当作语音助手专用通道，录到的几乎是静音；MIC 是普通录音应用的通用音源。
        try {
            AudioRecord ar = new AudioRecord(
                    MediaRecorder.AudioSource.MIC,
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    bufBytes);
            if (ar.getState() == AudioRecord.STATE_INITIALIZED) return ar;
            try {
                ar.release();
            } catch (Exception e) {
                // 忽略
            }
        } catch (Exception e) {
            // 试下一档音源
        }
        try {
            AudioRecord ar = new AudioRecord(
                    MediaRecorder.AudioSource.VOICE_RECOGNITION,
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    bufBytes);
            if (ar.getState() == AudioRecord.STATE_INITIALIZED) return ar;
            try {
                ar.release();
            } catch (Exception e) {
                // 忽略
            }
        } catch (Exception e) {
            // 忽略
        }
        return null;
    }

    private void closeQuietly(AudioRecord ar, OnlineStream stream) {
        if (ar != null) {
            try {
                if (ar.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) ar.stop();
            } catch (Exception e) {
                // 忽略
            }
            try {
                ar.release();
            } catch (Exception e) {
                // 忽略
            }
        }
        if (stream != null) {
            try {
                stream.release();
            } catch (Exception e) {
                // 忽略
            }
        }
    }

    private static String clean(String s) {
        if (s == null) return "";
        return s.trim();
    }

    /* ------------------------------------------------------------------ *
     *  模型准备：assets/sherpa-model → filesDir/sherpa-model（只拷一次）
     *  模型目录约定（固定文件名，方便换模型）：
     *    流式 zipformer：encoder.onnx + decoder.onnx + joiner.onnx + tokens.txt
     *    流式 CTC：     model.onnx + tokens.txt
     * ------------------------------------------------------------------ */

    private OnlineRecognizer ensureRecognizer() throws IOException {
        synchronized (MODEL_LOCK) {
            if (sharedRecognizer != null) return sharedRecognizer;
            File dir = new File(getContext().getFilesDir(), MODEL_DIR);
            if (!modelComplete(dir)) {
                deleteRecursive(dir);
                if (!dir.exists() && !dir.mkdirs()) throw new IOException("无法创建模型目录");
                copyAssetDir(getContext().getAssets(), MODEL_DIR, dir);
                if (!modelComplete(dir)) throw new IOException("离线语音模型文件不完整");
            }
            sharedRecognizer = createRecognizer(dir);
            return sharedRecognizer;
        }
    }

    private static boolean modelComplete(File dir) {
        if (dir == null || !dir.isDirectory()) return false;
        File tokens = new File(dir, "tokens.txt");
        if (!tokens.isFile() || tokens.length() < 100) return false;
        File enc = new File(dir, "encoder.onnx");
        if (enc.isFile()
                && enc.length() > 100000
                && new File(dir, "decoder.onnx").isFile()
                && new File(dir, "joiner.onnx").isFile()) {
            return true;
        }
        File m = new File(dir, "model.onnx");
        return m.isFile() && m.length() > 100000;
    }

    private static OnlineRecognizer createRecognizer(File dir) {
        OnlineModelConfig mc = new OnlineModelConfig();
        File enc = new File(dir, "encoder.onnx");
        if (enc.isFile()) {
            OnlineTransducerModelConfig t = new OnlineTransducerModelConfig();
            t.setEncoder(enc.getAbsolutePath());
            t.setDecoder(new File(dir, "decoder.onnx").getAbsolutePath());
            t.setJoiner(new File(dir, "joiner.onnx").getAbsolutePath());
            mc.setTransducer(t);
            mc.setModelType("zipformer");
        } else {
            OnlineZipformer2CtcModelConfig c = new OnlineZipformer2CtcModelConfig();
            c.setModel(new File(dir, "model.onnx").getAbsolutePath());
            mc.setZipformer2Ctc(c);
        }
        mc.setTokens(new File(dir, "tokens.txt").getAbsolutePath());
        mc.setNumThreads(2);
        mc.setProvider("cpu");
        mc.setDebug(false);

        OnlineRecognizerConfig cfg = new OnlineRecognizerConfig();
        cfg.setModelConfig(mc);
        return new OnlineRecognizer((AssetManager) null, cfg);
    }

    private static void copyAssetDir(AssetManager am, String src, File dst) throws IOException {
        String[] names = am.list(src);
        if (names == null || names.length == 0) {
            copyAssetFile(am, src, dst);
            return;
        }
        if (!dst.exists() && !dst.mkdirs()) throw new IOException("无法创建目录：" + dst.getName());
        for (String name : names) {
            copyAssetDir(am, src + "/" + name, new File(dst, name));
        }
    }

    private static void copyAssetFile(AssetManager am, String src, File dst) throws IOException {
        InputStream in = am.open(src);
        try {
            OutputStream out = new FileOutputStream(dst);
            try {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            } finally {
                try {
                    out.close();
                } catch (Exception e) {
                    // 忽略
                }
            }
        } finally {
            try {
                in.close();
            } catch (Exception e) {
                // 忽略
            }
        }
    }

    private static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null) {
                for (File k : kids) deleteRecursive(k);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    /* ------------------------------------------------------------------ *
     *  事件回传
     * ------------------------------------------------------------------ */

    private void emitPartial(final String text) {
        main.post(new Runnable() {
            @Override
            public void run() {
                JSObject d = new JSObject();
                d.put("text", text);
                notifyListeners("partial", d);
            }
        });
    }

    private void emitResult(final String text) {
        main.post(new Runnable() {
            @Override
            public void run() {
                JSObject d = new JSObject();
                d.put("text", text);
                notifyListeners("result", d);
            }
        });
    }

    private void emitError(final String message) {
        main.post(new Runnable() {
            @Override
            public void run() {
                JSObject d = new JSObject();
                d.put("code", 0);
                d.put("message", message);
                notifyListeners("error", d);
            }
        });
    }

    private static String describe(Throwable e) {
        if (e == null) return "未知错误";
        String m = e.getMessage();
        return (m == null || m.isEmpty()) ? e.getClass().getSimpleName() : m;
    }

    /* ------------------------------------------------------------------ *
     *  生命周期
     * ------------------------------------------------------------------ */

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        // 退到后台就不要再收音：避免把后台环境音录进去
        OfflineSession s = offlineSession;
        if (s != null) {
            s.cancelRequested = true;
            s.stopRequested = true;
        }
        main.post(new Runnable() {
            @Override
            public void run() {
                destroySystemRecognizer();
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        OfflineSession s = offlineSession;
        if (s != null) {
            s.cancelRequested = true;
            s.stopRequested = true;
        }
        destroySystemRecognizer();
        super.handleOnDestroy();
    }
}
