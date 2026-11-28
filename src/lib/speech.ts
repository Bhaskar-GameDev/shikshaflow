/** Spoken confirmations via the browser's speechSynthesis. Silent when muted or unsupported. */

export function canSpeak(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

export function stopSpeaking(): void {
  if (canSpeak()) window.speechSynthesis.cancel();
}

export function speak(text: string, muted: boolean): void {
  if (muted || !canSpeak() || !text) return;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-IN';
    utterance.rate = 1.02;
    const voice = synth.getVoices().find((v) => v.lang === 'en-IN') ?? synth.getVoices().find((v) => v.lang.startsWith('en'));
    if (voice) utterance.voice = voice;
    synth.speak(utterance);
  } catch {
    /* speech is a convenience; never let it break the flow */
  }
}
