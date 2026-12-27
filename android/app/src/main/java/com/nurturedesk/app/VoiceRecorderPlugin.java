package com.nurturedesk.app;

import android.Manifest;
import android.content.Context;
import android.media.MediaRecorder;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;

/**
 * 声音训练录音（Android 原生 MediaRecorder）。
 *
 * 为什么不让 WebView 的 getUserMedia 直接录：系统 WebView 83 对页面捕获麦克风
 * 需要一层 WebChromeClient 权限桥，不同 ROM 表现不一；原生 MediaRecorder 只依赖
 * RECORD_AUDIO 运行时权限，录出来是 16kHz 单声道 AAC（m4a），体积小、解码稳。
 *
 * 输出不落用户目录：写在 cacheDir/voice 下，读完 base64 立刻删除；取消也删。
 * 前端拿到 base64 后自己决定是只在本机分析基频，还是提交给用户配置的声音服务。
 */
@CapacitorPlugin(
        name = "VoiceRecorder",
        permissions = {
                @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
        }
)
public class VoiceRecorderPlugin extends Plugin {

    private static final String DIR = "voice";

    private MediaRecorder recorder;
    private File outFile;
    private long startedAt = 0L;

    @PluginMethod
    public void start(final PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "micPermissionCallback");
            return;
        }
        startRecording(call);
    }

    @PermissionCallback
    private void micPermissionCallback(final PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            startRecording(call);
        } else {
            call.reject("需要麦克风权限才能录下你的声音");
        }
    }

    private void startRecording(final PluginCall call) {
        try {
            releaseRecorder(true);
            File dir = new File(getContext().getCacheDir(), DIR);
            if (!dir.exists() && !dir.mkdirs()) {
                call.reject("无法创建录音临时目录");
                return;
            }
            outFile = new File(dir, "rec_" + System.currentTimeMillis() + ".m4a");
            recorder = new MediaRecorder();
            recorder.setAudioSource(MediaRecorder.AudioSource.MIC);
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            recorder.setAudioSamplingRate(16000);
            recorder.setAudioEncodingBitRate(64000);
            recorder.setAudioChannels(1);
            recorder.setOutputFile(outFile.getAbsolutePath());
            recorder.prepare();
            recorder.start();
            startedAt = System.currentTimeMillis();
            JSObject ret = new JSObject();
            ret.put("started", true);
            call.resolve(ret);
        } catch (Exception e) {
            releaseRecorder(true);
            String m = e.getMessage();
            call.reject("开始录音失败：" + (m == null || m.isEmpty() ? e.getClass().getSimpleName() : m));
        }
    }

    @PluginMethod
    public void stop(final PluginCall call) {
        if (recorder == null || outFile == null) {
            call.reject("还没有在录音");
            return;
        }
        long dur = System.currentTimeMillis() - startedAt;
        boolean stopped = false;
        try {
            recorder.stop();
            stopped = true;
        } catch (Exception e) {
            // 录得太短（不到一秒）时 MediaRecorder.stop 会抛 RuntimeException
        }
        releaseRecorder(false);
        File f = outFile;
        outFile = null;
        if (!stopped || f == null || !f.exists()) {
            if (f != null) f.delete();
            call.reject("录音太短了，请至少读满几秒钟");
            return;
        }
        try {
            byte[] bytes = readAll(f);
            f.delete();
            if (bytes.length == 0) {
                call.reject("没有录到声音，请靠近麦克风再试一次");
                return;
            }
            JSObject ret = new JSObject();
            ret.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP));
            ret.put("mime", "audio/mp4");
            ret.put("durationMs", dur);
            call.resolve(ret);
        } catch (Exception e) {
            f.delete();
            String m = e.getMessage();
            call.reject("读取录音失败：" + (m == null ? e.getClass().getSimpleName() : m));
        }
    }

    @PluginMethod
    public void cancel(final PluginCall call) {
        releaseRecorder(true);
        outFile = null;
        call.resolve();
    }

    private void releaseRecorder(boolean deleteFile) {
        if (recorder != null) {
            try {
                if (!deleteFile) {
                    // 调用方已 stop 过；这里只做释放
                }
                recorder.reset();
            } catch (Exception e) {
                // 忽略
            }
            try {
                recorder.release();
            } catch (Exception e) {
                // 忽略
            }
            recorder = null;
        }
        if (deleteFile && outFile != null && outFile.exists()) {
            outFile.delete();
        }
        if (deleteFile) outFile = null;
    }

    private static byte[] readAll(File f) throws Exception {
        FileInputStream in = new FileInputStream(f);
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        } finally {
            try {
                in.close();
            } catch (Exception e) {
                // 忽略
            }
        }
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        // 退到后台就停掉录音，避免把后台环境音也录进去
        if (recorder != null) {
            releaseRecorder(true);
            outFile = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        releaseRecorder(true);
        outFile = null;
        super.handleOnDestroy();
    }
}
