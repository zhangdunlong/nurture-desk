package com.nurturedesk.app;

import android.content.Context;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 故事朗读（Android 原生 TextToSpeech）。
 *
 * 为什么不用 WebView 的 speechSynthesis：系统 WebView 83 里它不可用/不出声，
 * 而原生 TextToSpeech 走系统已经装好的离线语音引擎（各家 ROM 自带或用户装的），
 * 不联网也能念，且能接收逐句完成回调，前端据此推进到下一段、给当前段高亮。
 *
 * 约定：
 *   - 前端一次只送一段（一段最多 60 字），用唯一 id 区分；完成/出错按 id 回传事件。
 *   - rate / pitch 由前端算好传入（pitch = 离线声线的音高系数），这里只做范围保护。
 *   - 朗读引擎初始化是异步的：未就绪时把请求排进 queue，就绪（或失败）后统一回话。
 *   - 本插件只负责「念」，不记录「讲过了」——那是页面上的动作，朗读不等于讲完。
 *   - synthesizeToFile：把一段话导出成 16bit PCM WAV（base64 回传，缓存文件用完即删），
 *     给前端「本机音色转换」用（导出 → 改音高/共振峰 → 播放）；失败一律 reject，前端回落朗读。
 */
@CapacitorPlugin(name = "StoryTts")
public class StoryTtsPlugin extends Plugin {

    private final Handler main = new Handler(Looper.getMainLooper());
    private final List<Runnable> queue = new ArrayList<Runnable>();

    /**
     * TextToSpeech.Engine.KEY_PARAM_RATE / KEY_PARAM_PITCH 在 AOSP 里是 @hide 常量，公开 SDK 编不出来；
     * 系统 TTS 服务读取的键名就是 "rate" 与 "pitch"（浮点）。
     */
    private static final String PARAM_RATE = "rate";
    private static final String PARAM_PITCH = "pitch";

    private static class SynthJob {
        final PluginCall call;
        final File file;
        SynthJob(PluginCall call, File file) {
            this.call = call;
            this.file = file;
        }
    }

    /** 正在进行的「导出语音」任务：utteranceId → 回调与临时文件 */
    private final Map<String, SynthJob> synthJobs = new HashMap<String, SynthJob>();

    private TextToSpeech tts;
    private boolean ready = false;
    private boolean failed = false;
    private String failMsg = "";
    private String langTag = "";

    @Override
    public void load() {
        initTts();
    }

    private void initTts() {
        if (tts != null) return;
        final Context ctx = getContext().getApplicationContext();
        tts = new TextToSpeech(ctx, new TextToSpeech.OnInitListener() {
            @Override
            public void onInit(int status) {
                if (status != TextToSpeech.SUCCESS || tts == null) {
                    failed = true;
                    failMsg = "系统朗读引擎初始化失败，请在系统设置里检查文字转语音（TTS）";
                    flushQueue();
                    return;
                }
                int r = tts.setLanguage(Locale.SIMPLIFIED_CHINESE);
                if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) {
                    r = tts.setLanguage(Locale.CHINESE);
                }
                langTag = Locale.SIMPLIFIED_CHINESE.toLanguageTag();
                if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) {
                    failed = true;
                    failMsg = "系统朗读引擎没有中文语音，请先在系统设置里下载或启用中文语音";
                    flushQueue();
                    return;
                }
                ready = true;
                failed = false;
                failMsg = "";
                try {
                    tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                        @Override
                        public void onStart(String utteranceId) {
                            emit("start", utteranceId, "");
                        }

                        @Override
                        public void onDone(String utteranceId) {
                            if (finishSynth(utteranceId, true, "")) return;
                            emit("done", utteranceId, "");
                        }

                        @Override
                        public void onError(String utteranceId) {
                            if (finishSynth(utteranceId, false, "系统朗读引擎导出出错")) return;
                            emit("error", utteranceId, "系统朗读引擎出错");
                        }

                        @Override
                        public void onError(String utteranceId, int errorCode) {
                            if (finishSynth(utteranceId, false, "系统朗读引擎导出出错（" + errorCode + "）")) return;
                            emit("error", utteranceId, "系统朗读引擎出错（" + errorCode + "）");
                        }
                    });
                } catch (Exception e) {
                    // 监听装不上只影响进度事件，不影响朗读本身；保险起见仍按可用处理
                }
                flushQueue();
            }
        });
    }

    private void flushQueue() {
        List<Runnable> copy = new ArrayList<Runnable>(queue);
        queue.clear();
        for (int i = 0; i < copy.size(); i++) copy.get(i).run();
    }

    /** 等引擎就绪后执行 ok；引擎不可用则执行 fail。回调都切到主线程。 */
    private void whenReady(final Runnable ok, final Runnable fail) {
        if (ready) {
            onMain(ok);
            return;
        }
        if (failed) {
            onMain(fail);
            return;
        }
        queue.add(new Runnable() {
            @Override
            public void run() {
                onMain(ready ? ok : fail);
            }
        });
    }

    private void onMain(Runnable r) {
        if (Looper.myLooper() == Looper.getMainLooper()) r.run();
        else main.post(r);
    }

    /** 导出任务结束：读临时 WAV → base64 → 删文件 → 主线程回话。返回 false 表示不是导出任务（走朗读进度事件）。 */
    private boolean finishSynth(final String utteranceId, final boolean ok, final String message) {
        final SynthJob job;
        synchronized (synthJobs) {
            job = synthJobs.remove(utteranceId);
        }
        if (job == null) return false;
        onMain(new Runnable() {
            @Override
            public void run() {
                byte[] data = null;
                File f = job.file;
                if (ok && f != null && f.exists() && f.length() > 44) {
                    FileInputStream in = null;
                    try {
                        in = new FileInputStream(f);
                        ByteArrayOutputStream bo = new ByteArrayOutputStream();
                        byte[] buf = new byte[8192];
                        int n;
                        while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
                        data = bo.toByteArray();
                    } catch (Exception e) {
                        data = null;
                    } finally {
                        if (in != null) {
                            try {
                                in.close();
                            } catch (Exception e) {
                                // 忽略
                            }
                        }
                    }
                }
                if (f != null && f.exists()) {
                    try {
                        f.delete();
                    } catch (Exception e) {
                        // 忽略
                    }
                }
                if (ok && data != null && data.length > 44) {
                    JSObject ret = new JSObject();
                    ret.put("audioBase64", Base64.encodeToString(data, Base64.NO_WRAP));
                    ret.put("mime", "audio/wav");
                    job.call.resolve(ret);
                } else if (ok) {
                    job.call.reject("系统朗读引擎没有导出音频");
                } else {
                    job.call.reject(message == null || message.isEmpty() ? "系统朗读引擎导出失败" : message);
                }
            }
        });
        return true;
    }

    /** 取消并拒绝所有未完成的导出任务（停止 / 销毁时调用），顺手删临时文件 */
    private void cancelSynthJobs(final String reason) {
        final List<SynthJob> jobs;
        synchronized (synthJobs) {
            jobs = new ArrayList<SynthJob>(synthJobs.values());
            synthJobs.clear();
        }
        for (int i = 0; i < jobs.size(); i++) {
            final SynthJob job = jobs.get(i);
            if (job.file != null && job.file.exists()) {
                try {
                    job.file.delete();
                } catch (Exception e) {
                    // 忽略
                }
            }
            onMain(new Runnable() {
                @Override
                public void run() {
                    job.call.reject(reason);
                }
            });
        }
    }

    private void emit(final String status, final String id, final String message) {
        final JSObject ev = new JSObject();
        ev.put("id", id == null ? "" : id);
        ev.put("status", status);
        ev.put("message", message == null ? "" : message);
        Runnable send = new Runnable() {
            @Override
            public void run() {
                try {
                    notifyListeners("progress", ev);
                } catch (Exception e) {
                    // 页面已销毁：丢弃进度事件
                }
            }
        };
        main.post(send);
    }

    private static float floatArg(PluginCall call, String name, float def) {
        Float v = call.getFloat(name);
        return v == null ? def : v.floatValue();
    }

    private static float clamp(float v, float lo, float hi) {
        if (Float.isNaN(v)) return 1f;
        return Math.max(lo, Math.min(hi, v));
    }

    private static String msgOf(Exception e) {
        String m = e.getMessage();
        return m == null || m.isEmpty() ? e.getClass().getSimpleName() : m;
    }

    /**
     * 念一段话。
     * 参数：text（必填）、rate（0.5–2.0，默认 1）、pitch（0.5–2.0，默认 1）、id（进度事件里带回）。
     */
    @PluginMethod
    public void speak(final PluginCall call) {
        final String text = call.getString("text", "");
        if (text == null || text.trim().isEmpty()) {
            call.reject("没有要朗读的内容");
            return;
        }
        final float rate = clamp(floatArg(call, "rate", 1f), 0.5f, 2.0f);
        final float pitch = clamp(floatArg(call, "pitch", 1f), 0.5f, 2.0f);
        String rawId = call.getString("id", "");
        final String id = (rawId == null || rawId.isEmpty()) ? "u" + System.currentTimeMillis() : rawId;

        initTts();
        whenReady(new Runnable() {
            @Override
            public void run() {
                try {
                    tts.setSpeechRate(rate);
                    tts.setPitch(pitch);
                    Bundle params = new Bundle();
                    int r = tts.speak(text, TextToSpeech.QUEUE_FLUSH, params, id);
                    if (r != TextToSpeech.SUCCESS) {
                        call.reject("系统朗读引擎没有接受这次朗读");
                        return;
                    }
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("id", id);
                    call.resolve(ret);
                } catch (Exception e) {
                    call.reject("朗读失败：" + msgOf(e));
                }
            }
        }, new Runnable() {
            @Override
            public void run() {
                call.reject(failMsg == null || failMsg.isEmpty() ? "系统朗读引擎不可用" : failMsg);
            }
        });
    }

    /**
     * 把一段话导出成 WAV（系统 TTS 合成到缓存文件，读完即删）。
     * 参数同 speak：text、rate（0.5–2.0）、pitch（0.5–2.0）、id；返回 { audioBase64, mime:'audio/wav' }。
     */
    @PluginMethod
    public void synthesizeToFile(final PluginCall call) {
        final String text = call.getString("text", "");
        if (text == null || text.trim().isEmpty()) {
            call.reject("没有要合成的内容");
            return;
        }
        final float rate = clamp(floatArg(call, "rate", 1f), 0.5f, 2.0f);
        final float pitch = clamp(floatArg(call, "pitch", 1f), 0.5f, 2.0f);
        String rawId = call.getString("id", "");
        String safeId = (rawId == null || rawId.isEmpty()) ? "s" : rawId.replaceAll("[^A-Za-z0-9_\\-]", "_");
        final String uid = safeId + "_" + System.nanoTime();

        initTts();
        whenReady(new Runnable() {
            @Override
            public void run() {
                try {
                    if (tts == null) {
                        call.reject("系统朗读引擎不可用");
                        return;
                    }
                    File out = new File(getContext().getCacheDir(), "nd_tts_" + uid + ".wav");
                    tts.setSpeechRate(rate);
                    tts.setPitch(pitch);
                    synchronized (synthJobs) {
                        synthJobs.put(uid, new SynthJob(call, out));
                    }
                    Bundle params = new Bundle();
                    params.putFloat(PARAM_RATE, rate);
                    params.putFloat(PARAM_PITCH, pitch);
                    int r = tts.synthesizeToFile(text, params, out, uid);
                    if (r != TextToSpeech.SUCCESS) {
                        SynthJob job;
                        synchronized (synthJobs) {
                            job = synthJobs.remove(uid);
                        }
                        if (out.exists()) out.delete();
                        call.reject("系统朗读引擎没有接受这次语音导出");
                    }
                } catch (Exception e) {
                    SynthJob job;
                    synchronized (synthJobs) {
                        job = synthJobs.remove(uid);
                    }
                    if (job != null && job.file != null && job.file.exists()) job.file.delete();
                    call.reject("导出语音失败：" + msgOf(e));
                }
            }
        }, new Runnable() {
            @Override
            public void run() {
                call.reject(failMsg == null || failMsg.isEmpty() ? "系统朗读引擎不可用" : failMsg);
            }
        });
    }

    /** 停止当前朗读并清掉尚未初始化完成的排队请求；未完成的语音导出也一并取消 */
    @PluginMethod
    public void stop(final PluginCall call) {
        queue.clear();
        cancelSynthJobs("朗读已取消");
        onMain(new Runnable() {
            @Override
            public void run() {
                if (tts != null) {
                    try {
                        tts.stop();
                    } catch (Exception e) {
                        // 忽略：引擎已断开
                    }
                }
                call.resolve();
            }
        });
    }

    /** 引擎是否可用：ready=false 且 failed=false 表示还在初始化 */
    @PluginMethod
    public void status(final PluginCall call) {
        initTts();
        whenReady(new Runnable() {
            @Override
            public void run() {
                JSObject ret = new JSObject();
                ret.put("ready", true);
                ret.put("failed", false);
                ret.put("lang", langTag);
                ret.put("message", "");
                call.resolve(ret);
            }
        }, new Runnable() {
            @Override
            public void run() {
                JSObject ret = new JSObject();
                ret.put("ready", false);
                ret.put("failed", true);
                ret.put("lang", "");
                ret.put("message", failMsg == null ? "系统朗读引擎不可用" : failMsg);
                call.resolve(ret);
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        queue.clear();
        cancelSynthJobs("页面已关闭");
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (Exception e) {
                // 忽略
            }
            tts = null;
        }
        super.handleOnDestroy();
    }
}
