import { describe, expect, it } from 'vitest';
import { SKIP, type Plan } from './types';
import { resolveSpokenReply } from './voiceReply';

/** Only `ambiguities` matters to the resolver; the rest of the plan is irrelevant here. */
function planWith(candidates: string[]): Plan {
  return {
    ambiguities: [
      {
        key: 'ravi',
        spoken: 'Ravi',
        contexts: ['Attendance'],
        reason: 'multiple',
        candidates: candidates.map((label, i) => ({ key: `k${i}`, label, score: 0.9 })),
      },
    ],
  } as unknown as Plan;
}

const ravi = planWith(['Ravi Kumar (01)', 'Ravi Teja (02)']);

describe('resolveSpokenReply', () => {
  it('picks a candidate by full name, with Wispr-style punctuation', () => {
    expect(resolveSpokenReply('Ravi Teja.', ravi)).toEqual({ type: 'resolveName', key: 'ravi', choice: 'k1' });
    expect(resolveSpokenReply('haan, Ravi Kumar wala', ravi)).toEqual({ type: 'resolveName', key: 'ravi', choice: 'k0' });
  });

  it('picks a candidate by surname alone', () => {
    expect(resolveSpokenReply('Teja', ravi)).toEqual({ type: 'resolveName', key: 'ravi', choice: 'k1' });
  });

  it('understands ordinals in English, Hinglish and Tenglish', () => {
    expect(resolveSpokenReply('pehla wala', ravi)).toMatchObject({ choice: 'k0' });
    expect(resolveSpokenReply('first one', ravi)).toMatchObject({ choice: 'k0' });
    expect(resolveSpokenReply('the second one', ravi)).toMatchObject({ choice: 'k1' });
    expect(resolveSpokenReply('rendava', ravi)).toMatchObject({ choice: 'k1' });
    expect(resolveSpokenReply('pehla kar do', ravi)).toMatchObject({ choice: 'k0' });
    expect(resolveSpokenReply('teesra kar do', planWith(['Ravi A (1)', 'Ravi B (2)', 'Ravi C (3)']))).toMatchObject({ choice: 'k2' });
  });

  it('skips the question', () => {
    expect(resolveSpokenReply('Skip.', ravi)).toEqual({ type: 'resolveName', key: 'ravi', choice: SKIP });
    expect(resolveSpokenReply('chhodo', ravi)).toMatchObject({ choice: SKIP });
  });

  it('uses a spoken roll number independently of candidate order, including leading zeroes', () => {
    const options = planWith(['Ravi Teja (Roll 17)', 'Ravi Kumar (Roll 02)']);
    expect(resolveSpokenReply('roll number seventeen', options)).toMatchObject({ choice: 'k0' });
    expect(resolveSpokenReply('roll 2', options)).toMatchObject({ choice: 'k1' });
    expect(resolveSpokenReply('roll 1', options)).toBeNull();
    expect(resolveSpokenReply('option 2', options)).toMatchObject({ choice: 'k1' });
    expect(resolveSpokenReply('second period is science', options)).toBeNull();
    expect(resolveSpokenReply('MDM two', options)).toBeNull();
  });

  it('does not treat a new command or an unclear reply as an answer', () => {
    expect(resolveSpokenReply('Sita absent, 11 present, MDM 10', ravi)).toBeNull();
    expect(resolveSpokenReply('Ravi', ravi)).toBeNull();
    expect(resolveSpokenReply('confirm', ravi)).toBeNull();
  });

  it('does nothing when no question is open', () => {
    expect(resolveSpokenReply('pehla wala', null)).toBeNull();
    expect(resolveSpokenReply('pehla wala', { ambiguities: [] } as unknown as Plan)).toBeNull();
  });
});
