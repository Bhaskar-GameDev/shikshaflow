/**
 * Spreadsheet formula injection guard (SF-31): a cell that starts with = + - @ tab or CR is run as a
 * formula by Excel, so it is prefixed with an apostrophe. Kept apart from xlsxIO so screens that
 * only need this do not pull in SheetJS.
 */
export function csvSafe<T>(v: T): T | string {
  if (typeof v !== 'string') return v;
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}
