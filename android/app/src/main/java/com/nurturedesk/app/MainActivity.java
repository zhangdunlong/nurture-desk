package com.nurturedesk.app;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // 自定义插件必须在 super.onCreate 之前注册（Capacitor 6）
        registerPlugin(AppUpdatePlugin.class);
        registerPlugin(AppIconPlugin.class);
        registerPlugin(StoryTtsPlugin.class);
        registerPlugin(VoiceRecorderPlugin.class);
        registerPlugin(VoiceInputPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
