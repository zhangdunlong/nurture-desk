import { useSyncExternalStore } from 'react';
import { getVoiceSettings, subscribeVoice } from '../data/voice';
import type { VoiceSettings } from '../lib/story/speech';

/** 订阅本机声音设置（朗读模式、语速、离线音色画像、克隆服务） */
export function useVoiceSettings(): VoiceSettings {
  return useSyncExternalStore(subscribeVoice, getVoiceSettings, getVoiceSettings);
}
