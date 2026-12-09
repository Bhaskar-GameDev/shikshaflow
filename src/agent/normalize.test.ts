import { describe, expect, it } from 'vitest';
import { canonicalize } from './normalize';
import { parseLocal } from './localParser';

describe('mid-day meal synonyms', () => {
  it.each([
    'MDM 30',
    'midday meal 30',
    'midday meals 30',
    'mid-day meals 30',
    'mid day meal 30',
    'meal 30',
    'meals 30',
    'khana 30',
    'bhojanam 30',
    'meal count 30',
  ])('understands "%s" as a meal count', (phrase) => {
    expect(canonicalize(phrase)).toContain('mdm');
    expect(parseLocal(phrase).mdmCount).toBe(30);
  });

  it('keeps the meal count next to attendance', () => {
    const intent = parseLocal('ravi absent, midday meals 32');
    expect(intent.absentees).toEqual(['ravi']);
    expect(intent.mdmCount).toBe(32);
  });
});
