import { describe, expect, it } from 'vitest';
import { nextTabStop } from './useModalFocus';

describe('modal focus trap: where Tab goes (SF-42)', () => {
  it('Tab on the last control wraps to the first', () => {
    expect(nextTabStop(3, 2, false)).toBe(0);
  });
  it('Shift+Tab on the first control wraps to the last', () => {
    expect(nextTabStop(3, 0, true)).toBe(2);
  });
  it('between two controls inside the dialog the browser moves focus itself', () => {
    expect(nextTabStop(3, 0, false)).toBeNull();
    expect(nextTabStop(3, 1, false)).toBeNull();
    expect(nextTabStop(3, 1, true)).toBeNull();
    expect(nextTabStop(3, 2, true)).toBeNull();
  });
  it('focus on the dialog itself or behind it is pulled inside', () => {
    expect(nextTabStop(3, -1, false)).toBe(0);
    expect(nextTabStop(3, -1, true)).toBe(2);
  });
  it('a dialog with one control keeps focus on it', () => {
    expect(nextTabStop(1, 0, false)).toBe(0);
    expect(nextTabStop(1, 0, true)).toBe(0);
  });
  it('a dialog with no controls has nowhere to send focus', () => {
    expect(nextTabStop(0, -1, false)).toBeNull();
  });
});
