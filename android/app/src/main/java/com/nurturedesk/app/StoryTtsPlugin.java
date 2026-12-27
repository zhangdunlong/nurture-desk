package com.nurturedesk.app;

import android.content.Context;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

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
 */
@CapacitorPlugin(name = "StoryTts")
public class StoryTtsPlugin extends Plugin {

    private final Handler main = new Handler(Looper.getMainLooper());
    private final List<Runnable> queue = new ArrayList<Runnable>();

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
                            emit("done", utteranceId, "");
                        }

                        @Override
                        public void onError(String utteranceId) {
                            emit("error", utteranceId, "系统朗读引擎出错");
                        }

                        @Override
                        public void onError(String utteranceId, int errorCode) {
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

    /** 停止当前朗读并清掉尚未初始化完成的排队请求 */
    @PluginMethod
    public void stop(final PluginCall call) {
        queue.clear();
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
