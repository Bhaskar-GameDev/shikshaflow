import { DEMO_CLASSES } from '../data/demoClasses';
import type { Row, SheetData } from '../types';

/**
 * Wording for the "are you sure?" questions on one-tap bulk actions (SF-28). Each function returns
 * null when the action cannot lose anything, so the teacher is only asked when there is something to lose.
 */

/** "Ravi Kumar, Sita Devi and Arjun Reddy" */
function listOf(items: string[]): string {
  return items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

const NAMES_SHOWN = 6;

export interface BulkPresentImpact {
  /** Students whose saved status (Absent, or anything else that is not Present) would be overwritten. */
  overwritten: string[];
  unmarked: number;
  body: string;
}

/**
 * "Mark all Present" in the Excel view sets every row to Present. Filling in unmarked students is what
 * the button is for; wiping absences that were already recorded is the stray-tap risk, so only that asks.
 */
export function markAllPresentImpact(rows: Row[], dayText: string): BulkPresentImpact | null {
  const students = rows.filter((r) => String(r.Student_Name ?? '').trim());
  const status = (r: Row): string => String(r.Status ?? '').trim();
  const overwritten = students.filter((r) => status(r) !== '' && !/^(present|p)$/i.test(status(r)));
  if (overwritten.length === 0) return null;
  const unmarked = students.filter((r) => status(r) === '').length;
  const absent = overwritten.filter((r) => /^(absent|a)$/i.test(status(r))).length;
  const names = overwritten.map((r) => String(r.Student_Name).trim());
  const shown = names.length > NAMES_SHOWN ? `${names.slice(0, NAMES_SHOWN).join(', ')} and ${names.length - NAMES_SHOWN} more` : listOf(names);
  const n = overwritten.length;
  // "Absent" when every overwritten status is Absent; otherwise say it plainly without guessing the word.
  const what = absent === n ? `${n} student${n === 1 ? ' is' : 's are'} marked Absent` : `${n} student${n === 1 ? ' has' : 's have'} a status other than Present`;
  const body =
    `${what} for ${dayText}: ${shown}. Marking all Present changes ${n === 1 ? 'this student' : `all ${n}`} to Present.` +
    (unmarked > 0 ? ` ${unmarked} unmarked student${unmarked === 1 ? '' : 's'} will also be marked Present.` : '') +
    ' If the absences are right, cancel and change only the students who came.';
  return { overwritten: names, unmarked, body };
}

/**
 * "Load demo classes" writes sample data over any class with a demo class's name and leaves only the
 * demo classes in the class list. Returns null when there is no class yet.
 */
export function demoLoadWarning(existing: string[], demo: string[] = DEMO_CLASSES.map((c) => c.label)): string | null {
  if (existing.length === 0) return null;
  const replaced = existing.filter((l) => demo.includes(l));
  const dropped = existing.filter((l) => !demo.includes(l));
  const parts: string[] = [];
  if (replaced.length > 0) parts.push(`Class ${listOf(replaced)} will be replaced with made-up sample students: the students, attendance history, marks and reading checks saved there now are overwritten.`);
  if (dropped.length > 0) parts.push(`Class ${listOf(dropped)} will disappear from the class list.`);
  parts.push(`After this the phone shows only the demo classes (${demo.join(', ')}). This cannot be undone. If these are real registers, cancel and use "Download as Excel" for each class first.`);
  return parts.join(' ');
}

const filled = (v: unknown): boolean => v !== null && v !== undefined && String(v).trim() !== '';

export interface DeleteQuestion {
  title: string;
  body: string;
}

/** Deleting a row in the Excel view. An empty row (just added by "Add row") goes without a question. */
export function deleteRowWarning(sheetName: string, row: Row | undefined, rowIndex: number): DeleteQuestion | null {
  if (!row) return null;
  const cells = Object.entries(row).filter(([k, v]) => k !== 'Student_ID' && filled(v));
  if (cells.length === 0) return null;
  const who = String(row.Student_Name ?? '').trim();
  const shown = cells
    .filter(([k]) => k !== 'Student_Name')
    .slice(0, 4)
    .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${String(v)}`)
    .join(', ');
  return {
    title: who ? `Delete ${who}'s row?` : `Delete row ${rowIndex + 1}?`,
    body: `This removes row ${rowIndex + 1} from ${sheetName}${shown ? ` (${shown})` : ''}. It cannot be undone, and "Undo" for earlier saves is switched off afterwards.`,
  };
}

/** Removing a column. An empty column goes without a question. */
export function removeColumnWarning(sheet: SheetData, column: string): DeleteQuestion | null {
  const n = sheet.rows.filter((r) => filled(r[column])).length;
  if (n === 0) return null;
  return {
    title: `Remove column ${column}?`,
    body: `${n} row${n === 1 ? ' has' : 's have'} a value in "${column}" in ${sheet.name}. Removing the column deletes ${n === 1 ? 'it' : 'them all'}. It cannot be undone, and "Undo" for earlier saves is switched off afterwards.`,
  };
}

/** Deleting a whole tab. A tab with no rows goes without a question. */
export function deleteTabWarning(sheet: SheetData): DeleteQuestion | null {
  const n = sheet.rows.length;
  if (n === 0) return null;
  return {
    title: `Delete the ${sheet.name} tab?`,
    body: `${sheet.name} has ${n} row${n === 1 ? '' : 's'}. Deleting the tab deletes ${n === 1 ? 'it' : 'them all'}. It cannot be undone. Download the register as Excel first if you may need them.`,
  };
}
