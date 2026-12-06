import { describe, expect, it } from 'vitest';
import { LOCKOUT_MS, MAX_LOCKOUT_MS, afterWrongPin, classesFor, demoUsers, hashPin, isValidPin, lockedForMs, loadPinFailures, rememberPinLength, rememberedPinLength, savePinFailures, verifyPin, type PinFailure } from './users';
import { installMemoryStorage } from '../test/memoryStorage';

describe('staff profiles', () => {
  it('hashes PINs per user (same PIN, different hash) and never stores them in plain text', async () => {
    const a = await hashPin('u-a', '1234');
    const b = await hashPin('u-b', '1234');
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it('verifies the right PIN only', async () => {
    const [lakshmi] = await demoUsers();
    expect(await verifyPin(lakshmi, '1111')).toBe(true);
    expect(await verifyPin(lakshmi, '2222')).toBe(false);
    expect(await verifyPin(lakshmi, '111')).toBe(false);
  });

  it('accepts PINs of 4 or 6 digits', async () => {
    expect(isValidPin('0420')).toBe(true);
    expect(isValidPin('042019')).toBe(true);
    expect(['', '123', '12345', '1234567', '12a4', '12345a'].some(isValidPin)).toBe(false);
    const user = { id: 'u-x', name: 'X', role: 'teacher' as const, classes: [], pinHash: await hashPin('u-x', '482913') };
    expect(await verifyPin(user, '482913')).toBe(true);
    // The first four digits of a 6-digit PIN are not the PIN.
    expect(await verifyPin(user, '4829')).toBe(false);
  });

  it('remembers on the phone how long a profile’s PIN is, and can forget it', () => {
    installMemoryStorage();
    expect(rememberedPinLength('u-x')).toBeNull();
    rememberPinLength('u-x', 6);
    rememberPinLength('u-y', 4);
    expect(rememberedPinLength('u-x')).toBe(6);
    rememberPinLength('u-x', null);
    expect(rememberedPinLength('u-x')).toBeNull();
    expect(rememberedPinLength('u-y')).toBe(4);
  });

  it('scopes teachers to their classes and headteachers to all', async () => {
    const [lakshmi, ramesh, rao] = await demoUsers();
    const all = ['6A', '3B', '7C'];
    expect(classesFor(lakshmi, all)).toEqual(['6A', '3B']);
    expect(classesFor(ramesh, all)).toEqual(['3B']);
    expect(classesFor(rao, all)).toEqual(all);
  });
});

describe('wrong-PIN lockout on the phone (SF-15)', () => {
  const wrong = (f: PinFailure | undefined, times: number, now: number): PinFailure => {
    let out = f;
    for (let i = 0; i < times; i++) out = afterWrongPin(out, now);
    return out as PinFailure;
  };

  it('locks on the fifth wrong PIN and not before', () => {
    const four = wrong(undefined, 4, 1000);
    expect(four).toEqual({ count: 4, until: 0, locks: 0 });
    expect(lockedForMs(four, 1000)).toBe(0);
    const five = afterWrongPin(four, 1000);
    expect(five).toEqual({ count: 0, until: 1000 + LOCKOUT_MS, locks: 1 });
    expect(lockedForMs(five, 1000)).toBe(LOCKOUT_MS);
    expect(lockedForMs(five, 1000 + LOCKOUT_MS)).toBe(0);
  });

  it('doubles the wait for each lock in a row, up to 15 minutes', () => {
    let f: PinFailure | undefined;
    const waits: number[] = [];
    for (let lock = 0; lock < 8; lock++) {
      f = wrong(f, 5, 0);
      waits.push(f.until);
    }
    expect(waits).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, MAX_LOCKOUT_MS, MAX_LOCKOUT_MS, MAX_LOCKOUT_MS]);
  });

  it('survives a reload: the counts are read back from the phone', () => {
    installMemoryStorage();
    savePinFailures({ 'u-lakshmi': wrong(undefined, 5, 5000) });
    const back = loadPinFailures();
    expect(lockedForMs(back['u-lakshmi'], 6000)).toBe(LOCKOUT_MS - 1000);
    expect(loadPinFailures()['u-ramesh']).toBeUndefined();
  });

  it('ignores damaged saved counts and never waits longer than the longest lock', () => {
    const storage = installMemoryStorage();
    storage.setItem('shikshaflow.pinFailures.v1', '{"a":null,"b":{"count":"x"},"c":{"count":1,"until":0,"locks":0}}');
    expect(Object.keys(loadPinFailures())).toEqual(['c']);
    storage.setItem('shikshaflow.pinFailures.v1', 'not json');
    expect(loadPinFailures()).toEqual({});
    // A clock that was wrong when the lock was set cannot lock a profile for days.
    expect(lockedForMs({ count: 0, until: 9_999_999_999_999, locks: 1 }, 1000)).toBe(MAX_LOCKOUT_MS);
  });
});
