import { describe, expect, it } from 'vitest';
import { parentMessage } from './insights';

describe('needs-attention parent message (SF-30)', () => {
  it('a reading-only flag does not claim the child was absent', () => {
    const m = parentMessage('Chandu Rao', '6A', ['Reading accuracy 62%']);
    expect(m).not.toMatch(/absent/i);
    expect(m).toContain('needs some extra help with reading');
  });
  it('names the real reasons', () => {
    const m = parentMessage('Ganesh Babu', '6A', ['Absent 3 days in a row', 'Below pass in 2 subjects']);
    expect(m).toContain('Ganesh has been absent for 3 days in a row and is finding 2 subjects difficult');
  });
  it('English text is unchanged when no language is given', () => {
    expect(parentMessage('Asha Kumari', '3B', ['Attendance 74.5%'])).toBe("Namaste, this is Asha's class teacher (Class 3B). Asha has come to school on only 74.5% of days. Could you please call me so we can talk?");
    expect(parentMessage('Asha Kumari', '3B', [])).toContain('Asha is on my list to talk to you about');
  });
  it('Hindi: one sentence per real reason, the name kept as in the register, no claim of absence for a reading flag', () => {
    const m = parentMessage('Ganesh Babu', '6A', ['Absent 3 days in a row', 'Below pass in 2 subjects'], 'hi');
    expect(m).toBe('नमस्ते। यह संदेश Ganesh (कक्षा 6A) के कक्षा अध्यापक की ओर से है। Ganesh लगातार 3 दिनों से स्कूल से अनुपस्थित है। Ganesh को 2 विषयों में कठिनाई हो रही है। कृपया मुझे फ़ोन करें ताकि हम बात कर सकें।');
    const reading = parentMessage('Chandu Rao', '6A', ['Reading accuracy 62%', 'Reading slipping'], 'hi');
    expect(reading).not.toContain('अनुपस्थित');
    expect(reading.match(/पढ़ने में/g)).toHaveLength(1);
    expect(parentMessage('Chandu Rao', '6A', [], 'hi')).toContain('Chandu के बारे में आपसे बात करनी है।');
  });
  it('Telugu: the same reasons in Telugu', () => {
    const m = parentMessage('Meena Kumari', '6A', ['Attendance 70%', 'Reading accuracy 55%'], 'te');
    expect(m).toBe('నమస్కారం. ఇది Meena (6A తరగతి) క్లాస్ టీచర్ నుండి సందేశం. Meena హాజరు 70% మాత్రమే ఉంది. Meena కు చదవడంలో కొంత అదనపు సహాయం అవసరం. దయచేసి నాకు ఫోన్ చేయండి, మనం మాట్లాడుకుందాం.');
    expect(parentMessage('Meena Kumari', '6A', ['Absent 4 days in a row'], 'te')).toContain('Meena వరుసగా 4 రోజులుగా పాఠశాలకు రావడం లేదు.');
  });
});
