import type { Lang } from '../types';
import type { Spoken } from './phrases';

/** Spoken replies via the browser's speechSynthesis. Silent when muted or unsupported. */

const VOICE_LANG: Record<Lang, string> = { en: 'en-IN', hi: 'hi-IN', te: 'te-IN' };

export function canSpeak(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

export function stopSpeaking(): void {
  if (canSpeak()) window.speechSynthesis.cancel();
}

function pickVoice(lang: Lang): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  const want = VOICE_LANG[lang].toLowerCase();
  const prefix = want.slice(0, 2);
  const matches = voices.filter((v) => v.lang.toLowerCase().replace('_', '-') === want || v.lang.toLowerCase().startsWith(prefix));
  // Offline, network voices fail silently: prefer ones installed on the device.
  return matches.find((v) => v.localService && v.lang.toLowerCase().replace('_', '-') === want) ?? matches.find((v) => v.localService) ?? matches[0] ?? null;
}

/** True when the device can speak this language natively (otherwise the English fallback is used). */
export function hasVoiceFor(lang: Lang): boolean {
  return canSpeak() && pickVoice(lang) !== null;
}

/** Speaks in the teacher's language, or the English fallback when the device has no such voice. */
export function speak(input: string | Spoken, muted: boolean): void {
  if (muted || !canSpeak() || !input) return;
  const spoken: Spoken = typeof input === 'string' ? { text: input, lang: 'en', fallback: input } : input;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    let lang = spoken.lang;
    let voice = pickVoice(lang);
    let text = spoken.text;
    if (!voice && lang !== 'en') {
      lang = 'en';
      voice = pickVoice('en');
      text = spoken.fallback;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = VOICE_LANG[lang];
    utterance.rate = lang === 'en' ? 1.02 : 0.95;
    if (voice) utterance.voice = voice;
    synth.speak(utterance);
  } catch {
    /* speech is a convenience; never let it break the flow */
  }
}
