import { previousSchoolDays, toISODate } from '../lib/dates.js';
import type { ReadingCheck } from '../lib/reading';
import type { AttendanceHistory, Row, Workbook } from '../types';
import { createDefaultWorkbook } from './defaultWorkbook.js';

/**
 * Ready-to-demo classes. Only "Ravi" is deliberately ambiguous (Ravi Kumar / Ravi Teja);
 * every other first name is unique so the demo scripts resolve cleanly.
 * Phone numbers are obviously fake (90000 00xxx).
 */
export const DEMO_CLASSES: { label: string; names: string[] }[] = [
  {
    label: '6A',
    names: [
      'Ravi Kumar', 'Ravi Teja', 'Sita Devi', 'Arjun Reddy', 'Meena Kumari', 'Kiran Rao', 'Lakshmi Priya',
      'Suresh Babu', 'Anitha Rani', 'Venkat Sai', 'Divya Sri', 'Karthik Naik', 'Pooja Sharma', 'Rahul Verma',
      'Sneha Patel', 'Mohammed Irfan', 'Fatima Begum', 'Ganesh Yadav', 'Harika Reddy', 'Imran Khan',
      'Jyothi Lakshmi', 'Kavya Nair', 'Lokesh Goud', 'Manoj Tiwari', 'Nandini Rao', 'Omkar Patil',
      'Rakesh Singh', 'Sai Charan', 'Tejaswini Rao', 'Vamshi Krishna', 'Yamini Devi', 'Zoya Sheikh',
      'Bhavya Sri', 'Chandu Naik', 'Deepak Gupta', 'Esha Reddy', 'Farhan Ali', 'Gowtham Varma',
      'Swathi Rani', 'Prakash Goud',
    ],
  },
  {
    label: '3B',
    names: [
      'Aarav Gupta', 'Ananya Singh', 'Aditya Kumar', 'Bhumi Yadav', 'Chirag Mishra', 'Diya Verma',
      'Gaurav Pandey', 'Isha Tiwari', 'Kabir Khan', 'Khushi Sharma', 'Lakshya Jain', 'Mahi Chauhan',
      'Naveen Kumar', 'Neha Gupta', 'Om Prakash', 'Pari Saxena', 'Rohan Mehta', 'Riya Agarwal',
      'Sahil Ansari', 'Sana Qureshi', 'Shivam Dubey', 'Tanvi Joshi', 'Utkarsh Rai', 'Vaishnavi Patel',
      'Vivek Shukla', 'Yash Rathore', 'Zara Siddiqui', 'Arpit Soni', 'Kriti Bhatt', 'Manav Thakur',
      'Nisha Rawat', 'Pranav Kulkarni',
    ],
  },
];

/** Deterministic 0..1 noise so the demo history looks the same on every device. */
function noise(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

const roll = (i: number): string => String(i + 1).padStart(2, '0');

/**
 * Story beats baked into the demo so "Needs attention" has something real to say:
 * - Ravi Kumar missed the last 2 days -> the Hinglish demo marks him absent today = 3 in a row, live.
 * - Ganesh Yadav has missed the last 3 days.  - Imran Khan is at ~60% attendance.
 * - Lokesh Goud is below pass in two subjects.  - Chandu Naik and Kavya Nair have weak reading checks.
 */
const ABSENT_LAST_DAYS: Record<string, number> = { 'Ravi Kumar': 2, 'Ganesh Yadav': 3, 'Rohan Mehta': 3 };
const LOW_ATTENDANCE = new Set(['Imran Khan', 'Sana Qureshi']);

function demoStatus(label: string, iso: string, name: string, dayIndexFromLatest: number): 'Present' | 'Absent' {
  if ((ABSENT_LAST_DAYS[name] ?? 0) > dayIndexFromLatest) return 'Absent';
  // Story students are otherwise always present, so the only signal is the streak.
  if (ABSENT_LAST_DAYS[name]) return 'Present';
  const r = noise(`${label}${iso}${name}`);
  if (LOW_ATTENDANCE.has(name)) return r > 0.4 ? 'Present' : 'Absent';
  // Nobody else gets a long accidental streak: at most one random absence in any 3 days.
  return r > 0.08 || dayIndexFromLatest < 3 ? 'Present' : 'Absent';
}

export function buildDemoWorkbook(label: string, names: string[], now: Date): Workbook {
  const wb = createDefaultWorkbook(label, `Class_${label}_Register.xlsx`);
  const phoneBase = label === '6A' ? 100 : 500;
  const [att, mdm, marks, diary] = wb.sheets;
  // Today starts unmarked: the demo's first voice command takes the roll call.
  att.rows = names.map((name, i): Row => ({
    Roll_No: roll(i),
    Student_Name: name,
    Parent_Phone: `90000${String(phoneBase + i + 1).padStart(5, '0')}`,
    Status: '',
    Last_Updated: '',
  }));
  const days = previousSchoolDays(now, 10).reverse();
  mdm.rows = days.map((d, i): Row => {
    const iso = toISODate(d);
    const present = names.filter((n) => demoStatus(label, iso, n, days.length - 1 - i) === 'Present').length;
    return { Date: iso, Class: label, Total_Present: present, MDM_Count: present - (noise(iso) > 0.5 ? 1 : 0), Status: 'Logged' };
  });
  marks.rows = names.map((name, i): Row => ({
    Roll_No: roll(i),
    Student_Name: name,
    Maths_UT2: null,
    Science_UT2: name === 'Lokesh Goud' ? 5 : 8 + Math.round(noise(`${name}sci`) * 12),
    English_UT2: name === 'Lokesh Goud' ? 6 : 8 + Math.round(noise(`${name}eng`) * 12),
    Max_Marks: 20,
  }));
  diary.rows = days.slice(-3).map((d, i): Row => ({
    Date: toISODate(d),
    Period: 2,
    Class: label,
    Topic_Covered: ['Fractions - introduction', 'Fractions - addition', 'Decimals - started'][i],
    Present_Count: names.length - 2,
    Teacher_Notes: '',
  }));
  return wb;
}

export function buildDemoHistory(label: string, names: string[], now: Date): AttendanceHistory {
  const history: AttendanceHistory = {};
  previousSchoolDays(now, 10).forEach((d, i) => {
    const iso = toISODate(d);
    history[iso] = Object.fromEntries(names.map((n) => [n, demoStatus(label, iso, n, i)]));
  });
  return history;
}

/** A few past reading checks so profiles and alerts have history. */
export function buildDemoReading(label: string, now: Date): ReadingCheck[] {
  if (label !== '6A') return [];
  const [d1, , d3, , d5] = previousSchoolDays(now, 5);
  const check = (student: string, at: Date, passageId: string, level: number, wpm: number, accuracy: number): ReadingCheck => ({
    id: `demo-${student}-${toISODate(at)}`,
    student,
    passageId,
    level,
    at: `${toISODate(at)}T10:30:00`,
    wpm,
    accuracy,
    wordsCorrect: 0,
    statuses: [],
  });
  return [
    check('Arjun Reddy', d5, 'l2-farm', 2, 48, 0.82),
    check('Arjun Reddy', d1, 'l2-rain', 2, 55, 0.88),
    check('Kavya Nair', d5, 'l2-farm', 2, 62, 0.9),
    check('Kavya Nair', d1, 'l2-rain', 2, 44, 0.8),
    check('Chandu Naik', d3, 'l1-cat', 1, 21, 0.52),
    check('Sita Devi', d3, 'l3-river', 3, 78, 0.95),
  ];
}

/** The same sample term and student identities on every device and demo reset. */
export function buildDemoRegister(label: string, names: string[]) {
  const term = new Date(2026, 10, 28);
  const workbook = buildDemoWorkbook(label, names, term);
  const attendance = workbook.sheets[0];
  attendance.columns.push('Student_ID');
  const ids = new Map<string, string>();
  for (const row of attendance.rows) {
    const id = `DEMO-${label}-${row.Roll_No}`;
    row.Student_ID = id;
    ids.set(String(row.Student_Name), id);
  }
  const history: AttendanceHistory = {};
  for (const [date, day] of Object.entries(buildDemoHistory(label, names, term))) {
    history[date] = Object.fromEntries(Object.entries(day).map(([name, status]) => [ids.get(name)!, status]));
  }
  return { workbook, history, reading: buildDemoReading(label, term) };
}
