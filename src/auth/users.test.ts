import { describe, expect, it } from 'vitest';
import { classesFor, demoUsers, hashPin, isValidPin, verifyPin } from './users';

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

  it('accepts only 4-digit PINs', () => {
    expect(isValidPin('0420')).toBe(true);
    expect(['', '123', '12345', '12a4'].some(isValidPin)).toBe(false);
  });

  it('scopes teachers to their classes and headteachers to all', async () => {
    const [lakshmi, ramesh, rao] = await demoUsers();
    const all = ['6A', '3B', '7C'];
    expect(classesFor(lakshmi, all)).toEqual(['6A', '3B']);
    expect(classesFor(ramesh, all)).toEqual(['3B']);
    expect(classesFor(rao, all)).toEqual(all);
  });
});
