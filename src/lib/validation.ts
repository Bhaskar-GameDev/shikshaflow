import type { Row } from '../types';

/** Strip non-digits and cap at 10 characters for Indian mobile numbers. */
export function sanitizePhoneInput(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 10);
}

/** Validates an Indian 10-digit mobile number (starts with 6–9). Empty is valid when optional. */
export function validatePhone(phone: string, required = false): string | null {
  const clean = phone.trim();
  if (!clean) return required ? 'Phone number is required.' : null;
  if (!/^[6-9]\d{9}$/.test(clean)) {
    return 'Enter a valid 10-digit mobile number (starts with 6–9).';
  }
  return null;
}

/** Validates a student's name (2–60 chars, must contain letters, no digits/symbols). */
export function validateStudentName(name: string): string | null {
  const clean = name.trim();
  if (!clean) return 'Student name is required.';
  if (clean.length < 2 || clean.length > 60) {
    return 'Name must be between 2 and 60 characters.';
  }
  if (!/^[a-zA-Z\u0900-\u097F\u0C00-\u0C7F\s.'-]+$/.test(clean)) {
    return 'Name can only contain letters, spaces, dots, hyphens, or apostrophes.';
  }
  return null;
}

/** Validates a class label (1–20 chars, alphanumeric / spaces / hyphens, unique). */
export function validateClassLabel(label: string, existingLabels: string[] = []): string | null {
  const clean = label.trim();
  if (!clean) return 'Class name is required.';
  if (clean.length > 20) return 'Class name must be 20 characters or fewer.';
  if (!/^[a-zA-Z0-9\s_-]+$/.test(clean)) {
    return 'Class name can only contain letters, numbers, spaces, - or _.';
  }
  if (existingLabels.some((l) => l.toLowerCase() === clean.toLowerCase())) {
    return `Class "${clean}" already exists.`;
  }
  return null;
}

/** Validates a subject column name (1–30 chars, alphanumeric/underscore, not reserved). */
export function validateSubjectName(name: string, existingSubjects: string[] = []): string | null {
  const clean = name.trim().replace(/\s+/g, '_');
  if (!clean) return 'Subject name is required.';
  if (clean.length > 30) return 'Subject name must be 30 characters or fewer.';
  if (!/^[a-zA-Z0-9_]+$/.test(clean)) {
    return 'Subject name can only contain letters, numbers, and underscores.';
  }
  if (['Roll_No', 'Student_Name', 'Max_Marks'].some((r) => r.toLowerCase() === clean.toLowerCase())) {
    return `"${clean}" is a reserved column name.`;
  }
  if (existingSubjects.some((s) => s.toLowerCase() === clean.toLowerCase())) {
    return `Subject "${clean}" already exists.`;
  }
  return null;
}

/** Validates maximum marks (integer 1–1000). */
export function validateMaxMarks(raw: string): string | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 1000) {
    return 'Max marks must be a whole number between 1 and 1000.';
  }
  return null;
}

/** Validates an inline cell edit in SheetViewer based on sheet name and column. */
export function validateCellEdit(
  sheetName: string,
  column: string,
  rawValue: string,
  row?: Row,
): string | null {
  const val = rawValue.trim();

  if (column === 'Parent_Phone') {
    return validatePhone(val, false);
  }
  if (column === 'Student_Name') {
    return validateStudentName(val);
  }
  if (column === 'Roll_No') {
    if (!val) return 'Roll number cannot be empty.';
    if (val.length > 10 || !/^[a-zA-Z0-9-]+$/.test(val)) {
      return 'Roll number must be 1–10 letters/digits.';
    }
    return null;
  }
  if (column === 'Date') {
    if (!val) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      return 'Date must be in YYYY-MM-DD format.';
    }
    return null;
  }
  if (column === 'Period') {
    if (!val) return null;
    const n = Number(val);
    if (!Number.isInteger(n) || n < 1 || n > 12) {
      return 'Period must be a whole number between 1 and 12.';
    }
    return null;
  }
  if (column === 'Total_Present' || column === 'MDM_Count' || column === 'Present_Count') {
    if (!val) return null;
    const n = Number(val);
    if (!Number.isInteger(n) || n < 0 || n > 500) {
      return `${column} must be a whole number between 0 and 500.`;
    }
    return null;
  }
  if (column === 'Max_Marks') {
    return validateMaxMarks(val);
  }
  if (sheetName === 'Attendance' && column === 'Status') {
    if (!val) return null;
    if (!/^(present|absent|p|a)$/i.test(val)) {
      return 'Attendance Status must be Present, Absent, P, or A.';
    }
    return null;
  }
  if (sheetName === 'Marks_PMR' && column !== 'Roll_No' && column !== 'Student_Name' && column !== 'Max_Marks') {
    if (!val || /^(ab|absent)$/i.test(val)) return null;
    const n = Number(val);
    const max = Number(row?.Max_Marks) || 20;
    if (Number.isNaN(n) || n < 0 || n > max) {
      return `Marks must be between 0 and ${max} (or "AB" for absent).`;
    }
    return null;
  }

  return null;
}
