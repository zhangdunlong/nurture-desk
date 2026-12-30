package com.nurturedesk.app;

import android.Manifest;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;

/**
 * 语音记录用的系统语音识别（Android SpeechRecognizer）。
 *
 * 为什么不走 WebView 的 Web Speech：系统 WebView 83 没有 SpeechRecognition，
 * 只有原生 SpeechRecognizer 能用。识别引擎由手机系统提供（可能是离线包，也可能走厂商/Google 服务），
 * 这里只负责把识别出的文字交回前端，不保存任何录音。
 *
 * 前端负责「把文字翻成记录」，本插件只管听写；没有可用识别服务时 available 返回 false，
 * 界面退回文字输入（或用输入法自带的语音输入）。
 */
@CapacitorPlugin(
        name = "VoiceInput",
        permissions = {
                @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
        }
)
public class VoiceInputPlugin extends Plugin implements RecognitionListener {

    private SpeechRecognizer recognizer;
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean listening = false;

    @PluginMethod
    public void available(final PluginCall call) {
        boolean ok = false;
        try {
            ok = SpeechRecognizer.isRecognitionAvailable(getContext());
        } catch (Exception e) {
            ok = false;
        }
        JSObject ret = new JSObject();
        ret.put("available", ok);
        call.resolve(ret);
    }

    @PluginMethod
    public void start(final PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "micPermissionCallback");
            return;
        }
        doStart(call);
    }

    @PermissionCallback
    private void micPermissionCallback(final PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            doStart(call);
        } else {
            call.reject("需要麦克风权限才能语音记录");
        }
    }

    private void doStart(final PluginCall call) {
        final String lang = call.getString("lang", "zh-CN");
        main.post(new Runnable() {
            @Override
            public void run() {
                try {
                    destroyRecognizer();
                    if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
                        call.reject("这台手机没有可用的语音识别服务");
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
                    listening = true;
                    recognizer.startListening(intent);
                    JSObject ret = new JSObject();
                    ret.put("started", true);
                    call.resolve(ret);
                } catch (Exception e) {
                    destroyRecognizer();
                    String m = e.getMessage();
                    call.reject("语音识别启动失败：" + (m == null || m.isEmpty() ? e.getClass().getSimpleName() : m));
                }
            }
        });
    }

    @PluginMethod
    public void stop(final PluginCall call) {
        main.post(new Runnable() {
            @Override
            public void run() {
                if (recognizer != null && listening) {
                    try {
                        recognizer.stopListening();
                    } catch (Exception e) {
                        // 已经结束或服务断开：交给 onResults / onError 收尾
                    }
                }
            }
        });
        call.resolve();
    }

    @PluginMethod
    public void cancel(final PluginCall call) {
        main.post(new Runnable() {
            @Override
            public void run() {
                destroyRecognizer();
            }
        });
        call.resolve();
    }

    private void destroyRecognizer() {
        listening = false;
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
    protected void handleOnDestroy() {
        destroyRecognizer();
        super.handleOnDestroy();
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
            JSObject d = new JSObject();
            d.put("text", list.get(0));
            notifyListeners("partial", d);
        }
    }

    @Override
    public void onResults(Bundle results) {
        listening = false;
        ArrayList<String> list = results == null ? null : results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        String text = (list != null && !list.isEmpty() && list.get(0) != null) ? list.get(0) : "";
        JSObject d = new JSObject();
        d.put("text", text);
        notifyListeners("result", d);
        destroyRecognizer();
    }

    @Override
    public void onError(int error) {
        boolean was = listening;
        listening = false;
        destroyRecognizer();
        if (!was) return;
        JSObject d = new JSObject();
        d.put("code", error);
        notifyListeners("error", d);
    }

    @Override
    public void onEvent(int eventType, Bundle params) {
    }
}
