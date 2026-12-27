import { useSyncExternalStore } from 'react';
import { getVoiceSettings, subscribeVoice } from '../data/voice';
import type { VoiceSettings } from '../lib/story/speech';

/** 订阅本机声音设置（朗读模式、语速、离线声线、克隆服务） */
export function useVoiceSettings(): VoiceSettings {
  return useSyncExternalStore(subscribeVoice, getVoiceSettings, getVoiceSettings);
}
