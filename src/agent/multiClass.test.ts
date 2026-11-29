import { describe, expect, it } from 'vitest';
import { splitByClass } from './multiClass';

describe('splitByClass', () => {
  const labels = ['6A', '3B'];
  it('splits a two-class command', () => {
    expect(splitByClass('6A mein Ravi Kumar absent, MDM 38. Class 3B mein Aarav absent, MDM 30', labels)).toEqual([
      { label: '6A', text: '6A mein Ravi Kumar absent, MDM 38' },
      { label: '3B', text: 'Class 3B mein Aarav absent, MDM 30' },
    ]);
  });
  it('keeps text before the first class with the first segment', () => {
    expect(splitByClass('Attendance: 6A lo Arjun raledu, 3 B lo Diya raledu', labels).map((s) => s.label)).toEqual(['6A', '3B']);
    expect(splitByClass('Attendance: 6A lo Arjun raledu, 3 B lo Diya raledu', labels)[0].text).toContain('Attendance');
  });
  it('ignores single-class commands', () => {
    expect(splitByClass('Class 6A: Ravi absent', labels)).toEqual([]);
  });
});
