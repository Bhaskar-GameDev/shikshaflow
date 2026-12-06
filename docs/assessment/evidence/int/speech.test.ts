import { afterEach, it, vi } from 'vitest';
const log = (...a: unknown[]) => console.log('[INT]', ...a);
type V = { lang: string; name: string; localService: boolean };
async function run(voices: V[], input: { text: string; lang: 'en' | 'hi' | 'te'; fallback: string }) {
  vi.resetModules();
  const spoken: { text: string; lang: string; voice?: string; rate: number }[] = [];
  class U { text: string; lang = ''; rate = 1; voice: V | null = null; constructor(t: string) { this.text = t; } }
  vi.stubGlobal('SpeechSynthesisUtterance', U);
  vi.stubGlobal('window', { speechSynthesis: { getVoices: () => voices, cancel() {}, speak(u: U) { spoken.push({ text: u.text.slice(0, 40), lang: u.lang, voice: u.voice?.name, rate: u.rate }); } } });
  const { speak, hasVoiceFor } = await import('/home/user/shikshaflow/src/lib/speech');
  speak(input, false);
  return { spoken, hasHi: hasVoiceFor('hi'), hasTe: hasVoiceFor('te') };
}
afterEach(() => vi.unstubAllGlobals());
const hi = { text: 'सेव हो गया।', lang: 'hi' as const, fallback: 'Saved. Register updated.' };
const te = { text: 'సేవ్ అయింది.', lang: 'te' as const, fallback: 'Saved. Register updated.' };
it('voices', async () => {
  log('no voices (Chrome before voiceschanged), hi:', JSON.stringify(await run([], hi)));
  log('only en-US remote, hi:', JSON.stringify(await run([{ lang: 'en-US', name: 'Google US English', localService: false }], hi)));
  log('hi-IN remote + en-IN local, hi:', JSON.stringify(await run([{ lang: 'hi-IN', name: 'Google hindi', localService: false }, { lang: 'en-IN', name: 'en local', localService: true }], hi)));
  log('android hi_IN underscore, hi:', JSON.stringify(await run([{ lang: 'hi_IN', name: 'hi android', localService: true }], hi)));
  log('te missing, hi present, te:', JSON.stringify(await run([{ lang: 'hi-IN', name: 'hi', localService: true }], te)));
  log('"he-IL" voice matches prefix? hi:', JSON.stringify(await run([{ lang: 'hi', name: 'bare hi', localService: true }, { lang: 'en-GB', name: 'gb', localService: true }], hi)));
});
