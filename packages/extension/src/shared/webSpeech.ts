import type { TargetLanguage } from '@earsub/core';

export interface BrowserVoiceItem {
  name: string;
  lang: string;
  localService: boolean;
}

export function listWebSpeechVoices(): Promise<BrowserVoiceItem[]> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return Promise.resolve([]);
  }
  const mapVoices = () =>
    window.speechSynthesis.getVoices().map((v) => ({
      name: v.name,
      lang: v.lang,
      localService: v.localService,
    }));

  const existing = mapVoices();
  if (existing.length > 0) return Promise.resolve(existing);

  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(mapVoices()), 500);
    window.speechSynthesis.onvoiceschanged = () => {
      clearTimeout(timer);
      resolve(mapVoices());
    };
  });
}

export function stopWebSpeech(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export function speakWithWebSpeech(options: {
  text: string;
  targetLanguage: TargetLanguage;
  voiceName?: string;
  rate?: number;
  volume?: number;
}): Promise<void> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return Promise.reject(new Error('Web Speech API is not supported in this browser.'));
  }

  return new Promise((resolve, reject) => {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(options.text);
    utterance.lang = options.targetLanguage;
    utterance.rate = Math.min(2.0, Math.max(0.5, options.rate ?? 1.0));
    utterance.volume = Math.min(1.0, Math.max(0.0, options.volume ?? 1.0));

    const voices = window.speechSynthesis.getVoices();
    const langPrefix = options.targetLanguage.split('-')[0].toLowerCase();
    const selected =
      (options.voiceName ? voices.find((v) => v.name === options.voiceName) : undefined) ||
      voices.find((v) => v.lang.toLowerCase() === options.targetLanguage.toLowerCase()) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));

    if (selected) {
      utterance.voice = selected;
    }

    utterance.onend = () => resolve();
    utterance.onerror = (ev) => {
      if (ev.error === 'canceled' || ev.error === 'interrupted') {
        resolve();
      } else {
        reject(new Error(`Browser Web Speech error: ${ev.error}`));
      }
    };

    window.speechSynthesis.speak(utterance);
  });
}
