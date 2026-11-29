import { previousSchoolDays, toISODate } from '../lib/dates';
import type { AttendanceHistory, Row, Workbook } from '../types';
import { createDefaultWorkbook } from './defaultWorkbook';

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
  mdm.rows = days.map((d): Row => {
    const iso = toISODate(d);
    const present = names.filter((n) => noise(`${label}${iso}${n}`) > 0.08).length;
    return { Date: iso, Class: label, Total_Present: present, MDM_Count: present - (noise(iso) > 0.5 ? 1 : 0), Status: 'Logged' };
  });
  marks.rows = names.map((name, i): Row => ({
    Roll_No: roll(i),
    Student_Name: name,
    Maths_UT2: null,
    Science_UT2: 8 + Math.round(noise(`${name}sci`) * 12),
    English_UT2: 8 + Math.round(noise(`${name}eng`) * 12),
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
  for (const d of previousSchoolDays(now, 10)) {
    const iso = toISODate(d);
    history[iso] = Object.fromEntries(names.map((n) => [n, noise(`${label}${iso}${n}`) > 0.08 ? 'Present' : 'Absent']));
  }
  return history;
}
