import { describe, expect, it } from 'vitest';
import { spokenChangeDay } from './query';

const NOW = new Date(2026, 11, 9); // 2026-12-09, local time

describe('spokenChangeDay: today wins unless the command names a day', () => {
  it('no day said -> null (the register date, today by default, is used)', () => {
    expect(spokenChangeDay('Ravi absent, MDM 30', NOW)).toBeNull();
    expect(spokenChangeDay('Sita aur Arjun nahi aaye', NOW)).toBeNull();
  });

  it.each([
    ['Ravi was absent yesterday', '2026-12-08'],
    ['kal Ravi absent tha', '2026-12-08'],
    ['ninna Sita raledu', '2026-12-08'],
    ['parson MDM 25', '2026-12-07'],
    ['day before yesterday Ravi was absent', '2026-12-07'],
    ['Ravi absent on 2026-12-05', '2026-12-05'],
    ['Ravi absent 05/12/2026', '2026-12-05'],
    ['aaj Ravi absent', '2026-12-09'],
  ])('"%s" -> %s', (phrase, iso) => {
    expect(spokenChangeDay(phrase, NOW)).toBe(iso);
  });

  it('a question never moves the register', () => {
    expect(spokenChangeDay('kal kaun absent tha?', NOW)).toBeNull();
    expect(spokenChangeDay('kitne bacche present the kal', NOW)).toBeNull();
    expect(spokenChangeDay('who was absent yesterday', NOW)).toBeNull();
  });

  it('only attendance and meal commands move', () => {
    expect(spokenChangeDay('diary mein likho kal holiday hai', NOW)).toBeNull();
    expect(spokenChangeDay('kal UT1 hoga, diary note karo', NOW)).toBeNull();
  });

  it('marks fractions are not dates', () => {
    expect(spokenChangeDay('Ravi absent tha, Sita got 15/20', NOW)).toBeNull();
  });

  it('a future day is never written', () => {
    expect(spokenChangeDay('Ravi absent on 2026-12-15', NOW)).toBeNull();
    expect(spokenChangeDay('Ravi absent 2099-01-01', NOW)).toBeNull();
  });
});
