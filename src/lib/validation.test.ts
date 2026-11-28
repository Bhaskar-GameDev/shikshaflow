import { describe, expect, it } from 'vitest';
import {
  sanitizePhoneInput,
  validateCellEdit,
  validateClassLabel,
  validateMaxMarks,
  validatePhone,
  validateStudentName,
  validateSubjectName,
} from './validation';

describe('field validation constraints', () => {
  it('sanitizes phone input to max 10 digits', () => {
    expect(sanitizePhoneInput('+91 98765-43210')).toBe('9198765432');
    expect(sanitizePhoneInput('98abc76543210')).toBe('9876543210');
  });

  it('validates Indian 10-digit mobile numbers', () => {
    expect(validatePhone('')).toBeNull();
    expect(validatePhone('', true)).not.toBeNull();
    expect(validatePhone('9876543210')).toBeNull();
    expect(validatePhone('6123456789')).toBeNull();
    expect(validatePhone('1234567890')).not.toBeNull();
    expect(validatePhone('98765')).not.toBeNull();
  });

  it('validates student names', () => {
    expect(validateStudentName('Ravi Kumar')).toBeNull();
    expect(validateStudentName('A')).not.toBeNull();
    expect(validateStudentName('Ravi123')).not.toBeNull();
  });

  it('validates class labels and uniqueness', () => {
    expect(validateClassLabel('6A', ['7B'])).toBeNull();
    expect(validateClassLabel('6a', ['6A'])).not.toBeNull();
    expect(validateClassLabel('6A@!', [])).not.toBeNull();
  });

  it('validates subject names and reserved columns', () => {
    expect(validateSubjectName('Hindi_UT2', ['Maths_UT2'])).toBeNull();
    expect(validateSubjectName('Roll_No', [])).not.toBeNull();
    expect(validateSubjectName('Maths_UT2', ['Maths_UT2'])).not.toBeNull();
  });

  it('validates max marks', () => {
    expect(validateMaxMarks('20')).toBeNull();
    expect(validateMaxMarks('0')).not.toBeNull();
    expect(validateMaxMarks('10.5')).not.toBeNull();
  });

  it('validates inline sheet cell edits', () => {
    expect(validateCellEdit('Attendance', 'Parent_Phone', '9876543210')).toBeNull();
    expect(validateCellEdit('Attendance', 'Parent_Phone', '12345')).not.toBeNull();
    expect(validateCellEdit('Attendance', 'Status', 'Present')).toBeNull();
    expect(validateCellEdit('Attendance', 'Status', 'Maybe')).not.toBeNull();
    expect(validateCellEdit('Marks_PMR', 'Maths_UT2', '18', { Max_Marks: 20 })).toBeNull();
    expect(validateCellEdit('Marks_PMR', 'Maths_UT2', 'AB', { Max_Marks: 20 })).toBeNull();
    expect(validateCellEdit('Marks_PMR', 'Maths_UT2', '25', { Max_Marks: 20 })).not.toBeNull();
    expect(validateCellEdit('Daily_Diary', 'Date', '2026-11-28')).toBeNull();
    expect(validateCellEdit('Daily_Diary', 'Date', '28/11/2026')).not.toBeNull();
    expect(validateCellEdit('Daily_Diary', 'Period', '13')).not.toBeNull();
  });
});
