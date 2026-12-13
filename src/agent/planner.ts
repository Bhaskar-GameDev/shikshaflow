import { cellKey, SMS_TAB, type CellValue, type SheetData, type SmsLangSetting, type Workbook } from '../types';
import { normalizeDateCell, toDisplayDate, toISODate, toTimestamp } from '../lib/dates';
import { matchName, normName, phoneticKey, rosterKey, type RosterEntry } from './fuzzy';
import { inspectWorkbook, normHeader, type SheetSchema } from './schema';
import { composeSms } from './sms';
import {
  SKIP,
  type Ambiguity,
  type Mutation,
  type Plan,
  type PlanFix,
  type PlanWarning,
  type SmsDraft,
  type StagedState,
  type StudentRemoval,
  type StructuralChange,
  type UnchangedCell,
} from './types';

/**
 * The planner turns a parsed intent into a staged, fully validated plan:
 * which tab, which row, which column, old value -> new value.
 *
 * It is a pure function of (intent + teacher decisions, workbook). Every time
 * the teacher taps a resolution chip or an auto-fix, the plan is rebuilt from
 * scratch, so totals, SMS drafts and warnings can never drift out of step.
 * Nothing in here writes to the workbook.
 */

export interface PlanOptions {
  /** The register date being filled in, at the current clock time (see atDate). Dated rows use its day. */
  now: Date;
  smsLang: SmsLangSetting;
  /**
   * The real moment of entry, for the "Last_Updated" stamp. A day filled in later used to be
   * stamped as if it had been entered on that day (SF-44). Defaults to `now`.
   */
  enteredAt?: Date;
}

type Presence = 'P' | 'A' | '?';

function presenceOf(v: CellValue | undefined): Presence {
  const t = String(v ?? '').trim().toLowerCase();
  if (/^(a|ab|absent|leave|l)$/.test(t)) return 'A';
  if (/^(p|present)$/.test(t)) return 'P';
  return '?';
}

/** Writes "P"/"A" into registers that already use single letters, "Present"/"Absent" otherwise. */
function statusVocabulary(sheet: SheetData, column: string): Record<'P' | 'A', string> {
  const values = sheet.rows.map((r) => String(r[column] ?? '').trim()).filter(Boolean);
  if (values.length > 0 && values.every((v) => /^[pa]$/i.test(v))) return { P: 'P', A: 'A' };
  return { P: 'Present', A: 'Absent' };
}

function sameValue(a: CellValue, b: CellValue): boolean {
  return String(a ?? '').trim() === String(b ?? '').trim();
}

function toNumber(v: CellValue | undefined): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
}

function normClass(v: CellValue | undefined): string {
  return String(v ?? '')
    .toLowerCase()
    .replace(/class|[^a-z0-9]/g, '');
}

function titleCase(s: string): string {
  return s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

export function buildRoster(sheet: SheetData, schema: SheetSchema): RosterEntry[] {
  const nameCol = schema.cols.name;
  if (!nameCol) return [];
  const roster: RosterEntry[] = [];
  sheet.rows.forEach((row, rowIndex) => {
    const name = String(row[nameCol] ?? '').trim();
    if (!name) return;
    const roll = schema.cols.roll ? String(row[schema.cols.roll] ?? '').trim() : '';
    roster.push({ rowIndex, name, roll, key: rosterKey(name, roll) });
  });
  return roster;
}

function rowLabel(e: RosterEntry): string {
  return e.roll ? `Roll ${e.roll} · ${e.name}` : e.name;
}

function candidateLabel(e: RosterEntry): string {
  return e.roll ? `${e.name} (Roll ${e.roll})` : e.name;
}

const TEST_TAG = /(ut|fa|sa|test|term|unit)_?\d/;

/**
 * Routes a spoken subject + test to the right marks column, refusing to guess across tests.
 * Returns the candidate columns instead when the subject fits more than one and no test was said.
 */
function findSubjectColumn(
  columns: string[],
  subject: string | null,
  test: string | null,
): string | { choices: string[] } | null {
  if (columns.length === 0) return null;
  const testKey = test ? test.toLowerCase() : null;
  const squash = (c: string): string => normHeader(c).replace(/_/g, '');
  let pool = columns;
  if (subject) {
    const key = subject.toLowerCase().slice(0, 3);
    pool = columns.filter((c) => normHeader(c).includes(key));
    if (pool.length === 0) return null;
  } else if (columns.length > 1) {
    return null;
  }
  if (testKey) {
    const withTest = pool.filter((c) => squash(c).includes(testKey));
    if (withTest.length > 0) return withTest[0];
    if (pool.some((c) => TEST_TAG.test(normHeader(c)))) return null;
  }
  if (!testKey && pool.length > 1) return { choices: pool };
  return pool[0];
}

type Outcome =
  | { status: 'resolved'; entry: RosterEntry; note?: string }
  | { status: 'pending' }
  | { status: 'none' };

/**
 * A matched name is used without asking only when the teacher clearly said that student: the
 * first name was said, and every word said sounds the same as a word of the register name
 * ("Seeta" -> Sita Devi, "Laxmi Priya" -> Lakshmi Priya). A surname alone ("Kumar"), or a name
 * that is merely close ("Ramesh" -> Rakesh), is offered as "Did you mean…?" instead.
 */
function saidClearly(spoken: string, full: string): boolean {
  const said = normName(spoken).split(' ').filter(Boolean).map(phoneticKey);
  const reg = normName(full).split(' ').filter(Boolean).map(phoneticKey);
  if (said.length === 0 || reg.length === 0) return false;
  return said.includes(reg[0]) && said.every((w) => reg.includes(w));
}

export function buildPlan(
  staged: Pick<StagedState, 'intent' | 'resolutions' | 'smsEdits' | 'acknowledged'>,
  workbook: Workbook,
  opts: PlanOptions,
): Plan {
  const { intent, resolutions, smsEdits } = staged;
  // Tab roles follow today's real month everywhere (store, history, planner), so a back-filled
  // date never routes to a different tab than the one the register screen shows.
  const schema = inspectWorkbook(workbook);
  const today = toISODate(opts.now);
  const stamp = toTimestamp(opts.enteredAt ?? opts.now);
  const cls = workbook.classLabel;

  const mutations = new Map<string, Mutation>();
  const unchanged = new Map<string, UnchangedCell>();
  const ambiguities: Ambiguity[] = [];
  const warnings: PlanWarning[] = [];

  const recordUnchanged = (sheet: string, label: string, column: string, value: CellValue): void => {
    const key = `${sheet}|${label}|${column}`;
    if (!unchanged.has(key)) unchanged.set(key, { sheet, rowLabel: label, column, value });
  };

  const sheetByName = (name: string | undefined): SheetData | undefined =>
    name ? workbook.sheets.find((s) => s.name === name) : undefined;

  const warn = (w: PlanWarning): void => {
    if (!warnings.some((x) => x.id === w.id)) warnings.push(w);
  };
  const info = (id: string, title: string, message: string): void =>
    warn({ id, kind: 'info', tone: 'info', title, message, blocking: false, fixes: [] });
  const acknowledged = new Set(staged.acknowledged ?? []);
  /**
   * A warning that needs a deliberate yes: it blocks Confirm (so a bare spoken "ok" cannot save
   * it) until the teacher taps its "yes" button. Once accepted it stays visible, without blocking.
   */
  const needsYes = (w: Omit<PlanWarning, 'blocking'>, yesLabel: string): void => {
    const accepted = acknowledged.has(w.id);
    warn({
      ...w,
      blocking: !accepted,
      title: accepted ? `${w.title} (you said yes)` : w.title,
      fixes: accepted ? [] : [...w.fixes, { label: yesLabel, fix: { type: 'acknowledge', id: w.id } }],
    });
  };
  const missingTab = (id: string, what: string): void =>
    warn({
      id,
      kind: 'schema',
      tone: 'red',
      title: `No ${what} tab in this workbook`,
      message: `ShikshaFlow inspected ${workbook.sheets.length} tab(s) and none looks like a ${what} sheet, so that part of the command was not staged.`,
      blocking: false,
      fixes: [],
    });

  /** Stages one cell edit. Returns false when the cell already holds that value. */
  const stage = (
    sheet: SheetData,
    rowIndex: number,
    label: string,
    column: string,
    newValue: CellValue,
    extra: { derived?: boolean; note?: string; flag?: 'range' } = {},
  ): boolean => {
    const isNewRow = rowIndex >= sheet.rows.length;
    const oldValue: CellValue = isNewRow ? null : (sheet.rows[rowIndex][column] ?? null);
    if (isNewRow ? newValue === null || newValue === '' : sameValue(oldValue, newValue)) {
      if (!isNewRow && !extra.derived) recordUnchanged(sheet.name, label, column, oldValue);
      return false;
    }
    const id = cellKey(sheet.name, rowIndex, column);
    mutations.set(id, {
      id,
      sheet: sheet.name,
      rowIndex,
      isNewRow,
      rowLabel: label,
      column,
      oldValue,
      newValue,
      derived: extra.derived ?? false,
      note: extra.note,
      flag: extra.flag,
    });
    return true;
  };

  /** Fuzzy + phonetic name resolution with ambiguity detection. Never guesses between two students. */
  const resolve = (spoken: string, roster: RosterEntry[], context: string): Outcome => {
    const roll = /^roll#(\d+)$/.exec(spoken.trim());
    if (roll) {
      const n = Number(roll[1]);
      const byRoll = roster.filter((e) => e.roll !== '' && Number.parseInt(e.roll, 10) === n);
      if (byRoll.length === 1) return { status: 'resolved', entry: byRoll[0], note: `Roll ${byRoll[0].roll}` };
      warn({
        id: `unknown|roll${n}`,
        kind: 'unknown-name',
        tone: 'red',
        title: byRoll.length === 0 ? `No student has roll number ${n}` : `More than one student has roll number ${n}`,
        message: 'Nothing was changed for that roll number. Say the student\'s name instead.',
        blocking: true,
        fixes: [],
      });
      return { status: 'none' };
    }
    const key = normName(spoken);
    if (!key) return { status: 'none' };
    const shown = titleCase(key);
    const choice = resolutions[key];
    if (choice === SKIP) {
      info(`skip|${key}`, `Skipped “${shown}”`, `No change will be made for “${shown}”.`);
      return { status: 'none' };
    }
    if (choice) {
      const chosenName = choice.split('#')[0];
      const entry = roster.find((r) => r.key === choice) ?? roster.find((r) => normName(r.name) === chosenName);
      if (entry) return { status: 'resolved', entry, note: `You chose ${entry.name} for “${shown}”` };
    }
    const match = matchName(spoken, roster);
    if (match.kind === 'resolved' && !saidClearly(spoken, match.entry.name)) {
      // Close, but not clearly this student: ask instead of writing a guess.
      const existing = ambiguities.find((a) => a.key === key);
      if (existing) {
        if (!existing.contexts.includes(context)) existing.contexts.push(context);
      } else {
        ambiguities.push({
          key,
          spoken: shown,
          contexts: [context],
          reason: 'suggestion',
          candidates: [{ key: match.entry.key, label: candidateLabel(match.entry), score: match.score }],
        });
      }
      return { status: 'pending' };
    }
    if (match.kind === 'resolved') {
      return {
        status: 'resolved',
        entry: match.entry,
        note: match.exact
          ? undefined
          : `Heard “${shown}” → matched ${match.entry.name} (${match.score >= 0.995 ? 'sounds the same' : `${Math.round(match.score * 100)}% match`})`,
      };
    }
    if (match.kind === 'ambiguous') {
      const existing = ambiguities.find((a) => a.key === key);
      if (existing) {
        if (!existing.contexts.includes(context)) existing.contexts.push(context);
      } else {
        ambiguities.push({
          key,
          spoken: shown,
          contexts: [context],
          reason: match.reason,
          candidates: match.candidates.map((c) => ({
            key: c.entry.key,
            label: candidateLabel(c.entry),
            score: c.score,
          })),
        });
      }
      return { status: 'pending' };
    }
    warn({
      id: `unknown|${key}`,
      kind: 'unknown-name',
      tone: 'red',
      title: `No student matches “${shown}”`,
      message: `Nobody in this workbook sounds like “${shown}”, so nothing was staged for that name. Say the name as written in the register.`,
      blocking: !acknowledged.has(`unknown|${key}`),
      fixes: acknowledged.has(`unknown|${key}`) ? [] : [{ label: `Leave “${shown}” out and continue`, fix: { type: 'acknowledge', id: `unknown|${key}` } }],
    });
    return { status: 'none' };
  };

  const isDiary = intent.diary !== null;
  const isMarks = intent.marks !== null;
  const isAdmin = !isDiary && !isMarks;

  // ── 1. Attendance ────────────────────────────────────────────────────────
  const att = schema.attendance;
  const attSheet = sheetByName(att?.name);
  const statusCol = att?.cols.status;
  const attRoster = att && attSheet ? buildRoster(attSheet, att) : [];
  const rosterSize = attRoster.length;

  const presence = new Map<number, Presence>();
  if (attSheet && statusCol) {
    for (const e of attRoster) presence.set(e.rowIndex, presenceOf(attSheet.rows[e.rowIndex][statusCol]));
  }
  const before = new Map(presence);
  const rowNotes = new Map<number, string>();
  const namedAbsent: RosterEntry[] = [];
  const namedRows = new Set<number>();
  let pendingAbsent = 0;

  const wantsAttendance = intent.absentees.length > 0 || intent.presentNames.length > 0 || intent.allPresent;
  if (wantsAttendance && (!att || !attSheet || !statusCol)) missingTab('no-attendance', 'attendance');

  if (attSheet && statusCol) {
    if (intent.allPresent) for (const e of attRoster) presence.set(e.rowIndex, 'P');
    for (const spoken of intent.absentees) {
      const r = resolve(spoken, attRoster, 'Attendance → Absent');
      if (r.status === 'resolved') {
        presence.set(r.entry.rowIndex, 'A');
        namedRows.add(r.entry.rowIndex);
        if (!namedAbsent.some((e) => e.key === r.entry.key)) namedAbsent.push(r.entry);
        if (r.note) rowNotes.set(r.entry.rowIndex, r.note);
        if (before.get(r.entry.rowIndex) === 'A') {
          info(`already|${r.entry.key}`, `${r.entry.name} is already marked absent`, 'No change needed in the Attendance tab.');
        }
      } else if (r.status === 'pending') {
        pendingAbsent++;
      }
    }
    for (const spoken of intent.presentNames) {
      const r = resolve(spoken, attRoster, 'Attendance → Present');
      if (r.status === 'resolved') {
        presence.set(r.entry.rowIndex, 'P');
        namedRows.add(r.entry.rowIndex);
        if (r.note) rowNotes.set(r.entry.rowIndex, r.note);
      }
    }
    // First roll call of the day (nobody marked yet): naming the absentees means everyone else is
    // present. Students still waiting on a "Which Ravi?" answer are left alone until it is given.
    const named = namedAbsent.length + pendingAbsent;
    const freshDay = rosterSize > 0 && attRoster.every((e) => before.get(e.rowIndex) === '?');
    if (isAdmin && freshDay && !intent.allPresent && named > 0) {
      const waiting = new Set(
        ambiguities.filter((a) => a.contexts.includes('Attendance → Absent')).flatMap((a) => a.candidates.map((c) => c.key)),
      );
      let filled = 0;
      for (const e of attRoster) {
        if (presence.get(e.rowIndex) === '?' && !waiting.has(e.key)) {
          presence.set(e.rowIndex, 'P');
          filled++;
        }
      }
      if (filled > 0) {
        info('fresh-day', `First roll call today: ${filled} other student${filled === 1 ? '' : 's'} marked present`, 'Only the students you named are marked absent.');
      }
    }
    // A complete roll call ("2 absent + 10 present = 12") resets everyone else to Present.
    if (isAdmin && intent.presentCount !== null && rosterSize > 0 && intent.presentCount + named === rosterSize) {
      const absentRows = new Set(namedAbsent.map((e) => e.rowIndex));
      for (const e of attRoster) if (!absentRows.has(e.rowIndex)) presence.set(e.rowIndex, 'P');
    }
  }

  const absentNow = attRoster.filter((e) => presence.get(e.rowIndex) === 'A').length + pendingAbsent;
  const presentNow = rosterSize - absentNow;

  if (att && attSheet && statusCol) {
    const vocab = statusVocabulary(attSheet, statusCol);
    for (const e of attRoster) {
      const next = presence.get(e.rowIndex);
      if (!next || next === '?') continue;
      const label = rowLabel(e);
      if (next === before.get(e.rowIndex)) {
        if (namedRows.has(e.rowIndex) || intent.allPresent) {
          const current = attSheet.rows[e.rowIndex][statusCol];
          recordUnchanged(attSheet.name, label, statusCol, current === null || current === undefined || current === '' ? vocab[next] : current);
        }
        continue;
      }
      const changed = stage(attSheet, e.rowIndex, label, statusCol, vocab[next], { note: rowNotes.get(e.rowIndex) });
      if (changed && att.cols.updated) stage(attSheet, e.rowIndex, label, att.cols.updated, stamp, { derived: true });
    }
  }

  // Saved absences are only turned into Present when the teacher names that child. A head-count
  // or an "all present" that would quietly reverse them needs a deliberate yes.
  if (attSheet && statusCol) {
    const namedPresent = new Set<number>();
    for (const spoken of intent.presentNames) {
      const m = matchName(spoken, attRoster);
      if (m.kind === 'resolved') namedPresent.add(m.entry.rowIndex);
    }
    const reversed = attRoster.filter(
      (e) => before.get(e.rowIndex) === 'A' && presence.get(e.rowIndex) === 'P' && !namedPresent.has(e.rowIndex),
    );
    if (reversed.length > 0) {
      const names = reversed.map((e) => e.name);
      needsYes(
        {
          id: `reverse|${reversed.map((e) => e.key).join(',')}`,
          kind: 'math',
          tone: 'amber',
          title: `This changes ${reversed.length} saved absence${reversed.length === 1 ? '' : 's'} to Present`,
          message: `${names.join(', ')} ${reversed.length === 1 ? 'was' : 'were'} already marked absent today. Only say yes if ${reversed.length === 1 ? 'this child is' : 'they are'} now in class.`,
          fixes: [],
        },
        `Yes, mark ${reversed.length === 1 ? names[0] : `all ${reversed.length}`} present`,
      );
    }
  }

  // ── 2. Guardrail: head-count maths ───────────────────────────────────────
  if (isAdmin && rosterSize > 0) {
    if (intent.presentCount !== null && intent.presentCount !== presentNow) {
      warn({
        id: 'math',
        kind: 'math',
        tone: 'amber',
        title: 'Head-count does not add up',
        message: `You said ${intent.presentCount} present, but the roster has ${rosterSize} students and ${absentNow} ${absentNow === 1 ? 'is' : 'are'} absent, so ${presentNow} should be present.`,
        blocking: false,
        fixes: [{ label: `Auto-fix: use ${presentNow} present`, fix: { type: 'setPresentCount', value: presentNow } }],
      });
    }
    if (intent.absentCount !== null && intent.absentCount !== absentNow) {
      warn({
        id: 'math-absent',
        kind: 'math',
        tone: 'amber',
        title: 'Absent count does not match the register',
        message: `You said ${intent.absentCount} absent, but ${absentNow} ${absentNow === 1 ? 'student is' : 'students are'} marked absent. Name the absent students to update the Attendance tab.`,
        blocking: false,
        fixes: [],
      });
    }
  }

  // ── 3. Mid-Day Meal log ──────────────────────────────────────────────────
  if (isAdmin && (intent.presentCount !== null || intent.mdmCount !== null)) {
    const mdm = schema.mdm;
    const sheet = sheetByName(mdm?.name);
    if (!mdm || !sheet || !mdm.cols.mdm) {
      missingTab('no-mdm', 'Mid-Day Meal');
    } else {
      const { date, classCol, present, status } = mdm.cols;
      const totalPresent = intent.presentCount ?? (rosterSize > 0 ? presentNow : null);
      let rowIndex = date
        ? sheet.rows.findIndex(
            (r) =>
              normalizeDateCell(r[date] ?? null) === today &&
              (!classCol || !cls || normClass(r[classCol]) === normClass(cls)),
          )
        : -1;
      if (rowIndex < 0) rowIndex = sheet.rows.length;
      const isNew = rowIndex >= sheet.rows.length;
      const label = `${today}${cls ? ` · ${cls}` : ''}`;
      if (isNew) {
        if (date) stage(sheet, rowIndex, label, date, today, { derived: true });
        if (classCol && cls) stage(sheet, rowIndex, label, classCol, cls, { derived: true });
      }
      if (present && totalPresent !== null) {
        const computed = intent.presentCount === null;
        stage(sheet, rowIndex, label, present, totalPresent, {
          derived: computed,
          note: computed ? 'Computed from the Attendance tab' : undefined,
        });
      }
      if (intent.mdmCount !== null) stage(sheet, rowIndex, label, mdm.cols.mdm, intent.mdmCount);
      if (status) {
        if (intent.mdmCount !== null) stage(sheet, rowIndex, label, status, 'Logged', { derived: true });
        else if (isNew) stage(sheet, rowIndex, label, status, 'Pending', { derived: true });
      }
      if (intent.mdmCount !== null && rosterSize > 0 && intent.mdmCount > rosterSize) {
        needsYes(
          {
            id: 'mdm-roster',
            kind: 'mdm',
            tone: 'red',
            title: `${intent.mdmCount} meals, but only ${rosterSize} students are on the roll`,
            message: 'The meal count is reported to the government. Check the number before saving.',
            fixes: totalPresent !== null ? [{ label: `Use ${totalPresent} (present today)`, fix: { type: 'setMdmCount', value: totalPresent } }] : [],
          },
          `Yes, ${intent.mdmCount} is right`,
        );
      } else if (intent.mdmCount !== null && totalPresent !== null && intent.mdmCount > totalPresent) {
        warn({
          id: 'mdm',
          kind: 'mdm',
          tone: 'amber',
          title: 'More meals than students',
          message: `MDM count ${intent.mdmCount} is higher than the ${totalPresent} student${totalPresent === 1 ? '' : 's'} present today.`,
          blocking: false,
          fixes: [{ label: `Auto-fix: set MDM to ${totalPresent}`, fix: { type: 'setMdmCount', value: totalPresent } }],
        });
      }
    }
  }

  // ── 4. Marks ─────────────────────────────────────────────────────────────
  const marksByStudent = new Map<string, { label: string; score: number; max: number | null }>();
  if (intent.marks) {
    const ms = schema.marks;
    const sheet = sheetByName(ms?.name);
    if (!ms || !sheet) {
      missingTab('no-marks', 'marks');
    } else {
      const found = findSubjectColumn(ms.subjectColumns, intent.marks.subject, intent.marks.test);
      const column = typeof found === 'string' ? found : null;
      if (found && typeof found !== 'string') {
        warn({
          id: 'subject-test',
          kind: 'schema',
          tone: 'red',
          title: `Which ${intent.marks.subject ?? ''} test are these marks for?`.replace('  ', ' '),
          message: `${ms.name} has ${found.choices.length} columns for it: ${found.choices.join(', ')}. Say the test too, for example “${intent.marks.subject ?? 'Maths'} UT2 marks: Ravi Kumar 18”.`,
          blocking: true,
          fixes: [],
        });
      } else if (!column) {
        const asked = [intent.marks.subject, intent.marks.test].filter(Boolean).join(' ');
        warn({
          id: 'subject',
          kind: 'schema',
          tone: 'red',
          title: asked ? `No “${asked}” column in ${ms.name}` : 'Which subject are these marks for?',
          message: `Available mark columns: ${ms.subjectColumns.join(', ') || 'none'}. Say the subject and test, for example “Unit Test 2 Maths marks: Ravi Kumar 18”.`,
          blocking: false,
          fixes: [],
        });
      } else {
        const roster = buildRoster(sheet, ms);
        const columnLabel = column.replace(/_/g, ' ');
        intent.marks.entries.forEach((entry, entryIndex) => {
          const r = resolve(entry.name, roster, `${ms.name} → ${column}`);
          if (r.status !== 'resolved') return;
          const row = sheet.rows[r.entry.rowIndex];
          const max = ms.cols.max ? toNumber(row[ms.cols.max]) : null;
          const label = rowLabel(r.entry);
          if (entry.value === 'AB') {
            stage(sheet, r.entry.rowIndex, label, column, 'AB', { note: r.note ?? 'Absent for this test' });
            return;
          }
          if (entry.outOf != null && max !== null && entry.outOf !== max) {
            stage(sheet, r.entry.rowIndex, label, column, entry.value, { note: r.note, flag: 'range' });
            warn({
              id: `outof|${entryIndex}`,
              kind: 'range',
              tone: 'amber',
              title: `${r.entry.name}: you said ${entry.value} out of ${entry.outOf}, but ${columnLabel} is out of ${max}`,
              message: 'The register keeps every mark out of the same maximum. Say the mark out of that maximum, or skip it.',
              blocking: true,
              fixes: [{ label: 'Skip this mark', fix: { type: 'dropMark', entryIndex } }],
              customMark: { entryIndex, max },
            });
            return;
          }
          const tooHigh = max !== null && entry.value > max;
          if (tooHigh || entry.value < 0) {
            const changed = stage(sheet, r.entry.rowIndex, label, column, entry.value, { note: r.note, flag: 'range' });
            if (!changed) return;
            const fixes: { label: string; fix: PlanFix }[] = [];
            if (tooHigh && max !== null) {
              fixes.push({ label: `Use ${max} (max)`, fix: { type: 'setMark', entryIndex, value: max } });
            }
            fixes.push({ label: 'Skip this mark', fix: { type: 'dropMark', entryIndex } });
            warn({
              id: `range|${entryIndex}`,
              kind: 'range',
              tone: 'amber',
              title: tooHigh
                ? `${r.entry.name}: ${entry.value} is more than the maximum ${max}`
                : `${r.entry.name}: ${entry.value} is below zero`,
              message: `${columnLabel} is marked out of ${max ?? '?'}. This mark will not be saved until you correct or skip it.`,
              blocking: true,
              fixes,
              customMark: max !== null ? { entryIndex, max } : undefined,
            });
            return;
          }
          const changed = stage(sheet, r.entry.rowIndex, label, column, entry.value, { note: r.note });
          if (!changed) {
            info(`same|${entryIndex}`, `${r.entry.name} already has ${entry.value}`, `No change needed in ${column}.`);
          }
          marksByStudent.set(normName(r.entry.name), { label: columnLabel, score: entry.value, max });
        });
      }
    }
  }

  // ── 5. Teacher's daily diary ─────────────────────────────────────────────
  if (intent.diary) {
    const ds = schema.diary;
    const sheet = sheetByName(ds?.name);
    if (!ds || !sheet) {
      missingTab('no-diary', 'daily diary');
    } else {
      const d = intent.diary;
      const { date, period, classCol, topic, present, notes } = ds.cols;
      let rowIndex =
        d.period !== null && period && date
          ? sheet.rows.findIndex(
              (r) =>
                normalizeDateCell(r[date] ?? null) === today &&
                toNumber(r[period]) === d.period &&
                (!classCol || !cls || normClass(r[classCol]) === normClass(cls)),
            )
          : -1;
      if (rowIndex < 0) rowIndex = sheet.rows.length;
      const isNew = rowIndex >= sheet.rows.length;
      const label = `${today}${d.period !== null ? ` · Period ${d.period}` : ''}`;
      if (isNew) {
        if (date) stage(sheet, rowIndex, label, date, today, { derived: true });
        if (period && d.period !== null) stage(sheet, rowIndex, label, period, d.period);
        if (classCol && cls) stage(sheet, rowIndex, label, classCol, cls, { derived: true });
      }
      if (topic && d.topic) stage(sheet, rowIndex, label, topic, d.topic);
      const diaryPresent = d.presentCount ?? (rosterSize > 0 ? presentNow : null);
      if (present && diaryPresent !== null) {
        const computed = d.presentCount === null;
        stage(sheet, rowIndex, label, present, diaryPresent, {
          derived: computed,
          note: computed ? 'Computed from the Attendance tab' : undefined,
        });
      }
      if (notes && d.notes) stage(sheet, rowIndex, label, notes, d.notes);
      if (d.presentCount !== null && rosterSize > 0 && d.presentCount !== presentNow) {
        warn({
          id: 'math-diary',
          kind: 'math',
          tone: 'amber',
          title: 'Diary head-count differs from Attendance',
          message: `You said ${d.presentCount} present, but the Attendance tab shows ${presentNow} of ${rosterSize} present (${absentNow} absent).`,
          blocking: false,
          fixes: [{ label: `Auto-fix: use ${presentNow} present`, fix: { type: 'setDiaryPresent', value: presentNow } }],
        });
      }
    }
  }

  // ── 6. Parent SMS drafts ─────────────────────────────────────────────────
  const smsDrafts: SmsDraft[] = [];
  if (intent.smsTargets.length > 0 || intent.smsAllAbsent) {
    if (!att || !attSheet) {
      missingTab('no-sms-roster', 'attendance');
    } else {
      const targets: RosterEntry[] = [];
      const add = (e: RosterEntry): void => {
        if (!targets.some((t) => t.key === e.key)) targets.push(e);
      };
      for (const spoken of intent.smsTargets) {
        const r = resolve(spoken, attRoster, 'Parent SMS');
        if (r.status === 'resolved') add(r.entry);
      }
      if (intent.smsAllAbsent) {
        const pool = namedAbsent.length > 0 ? namedAbsent : attRoster.filter((e) => presence.get(e.rowIndex) === 'A');
        pool.forEach(add);
        if (pool.length === 0 && pendingAbsent === 0) {
          info('sms-none', 'No absent students to message', 'Nobody is marked absent, so no parent SMS was drafted.');
        }
      }
      for (const e of targets) {
        const key = `sms|${e.key}`;
        const edit = smsEdits[key] ?? {};
        if (edit.removed) continue;
        const phone = att.cols.phone ? String(attSheet.rows[e.rowIndex][att.cols.phone] ?? '').trim() : '';
        if (!phone) {
          warn({
            id: `phone|${e.key}`,
            kind: 'schema',
            tone: 'amber',
            title: `No parent phone number for ${e.name}`,
            message: 'Add the number in the register to message this parent. No SMS was drafted.',
            blocking: false,
            fixes: [],
          });
          continue;
        }
        const lang = edit.lang ?? (opts.smsLang === 'auto' ? intent.language : opts.smsLang);
        const marks = marksByStudent.get(normName(e.name));
        const kind: SmsDraft['kind'] = presence.get(e.rowIndex) === 'A' ? 'absence' : marks ? 'marks' : 'general';
        const text =
          edit.text ??
          composeSms({
            lang,
            kind,
            studentName: e.name,
            roll: e.roll,
            classLabel: cls,
            date: toDisplayDate(opts.now),
            marks,
          });
        smsDrafts.push({ key, studentName: e.name, roll: e.roll, phone, lang, text, kind });
      }
    }
  }

  // ── 7. Student Management (Add / Remove) ──────────────────────────────────
  const studentRemovals: StudentRemoval[] = [];
  if (intent.removeStudents && intent.removeStudents.length > 0) {
    if (!att || !attSheet) {
      missingTab('no-attendance', 'attendance');
    } else {
      for (const target of intent.removeStudents) {
        let entry: RosterEntry | null = null;
        if (target.roll) {
          const targetRoll = target.roll.trim();
          entry =
            attRoster.find(
              (e) =>
                parseInt(e.roll, 10) === parseInt(targetRoll, 10) ||
                e.roll.toLowerCase() === targetRoll.toLowerCase(),
            ) ?? null;
          if (!entry) {
            warn({
              id: `remove-roll-${targetRoll}`,
              kind: 'unknown-name',
              tone: 'red',
              title: `Roll ${targetRoll} not found`,
              message: `No student with roll ${targetRoll} was found in the register.`,
              blocking: false,
              fixes: [],
            });
          }
        } else if (target.name) {
          const r = resolve(target.name, attRoster, 'Student Removal');
          if (r.status === 'resolved') {
            entry = r.entry;
          }
        }

        if (entry) {
          const marks = schema.marks;
          const marksSheet = sheetByName(marks?.name);
          let marksRowIndex: number | undefined = undefined;
          if (marks && marksSheet) {
            const mIdx = marksSheet.rows.findIndex((r) => {
              if (marks.cols.roll && entry!.roll && String(r[marks.cols.roll]).trim() === entry!.roll) return true;
              if (marks.cols.name && normName(String(r[marks.cols.name])) === normName(entry!.name)) return true;
              return false;
            });
            if (mIdx >= 0) marksRowIndex = mIdx;
          }

          // Taking a child off the roll deletes their rows; a bare spoken "ok" must never do it.
          needsYes(
            {
              id: `remove|${entry.key}`,
              kind: 'schema',
              tone: 'red',
              title: `Remove ${candidateLabel(entry)} from the register?`,
              message: `This deletes ${entry.name}'s rows in ${[attSheet.name, marksSheet?.name].filter(Boolean).join(' and ')}. Undo can bring them back right after saving.`,
              fixes: [],
            },
            `Yes, remove ${entry.name}`,
          );
          studentRemovals.push({
            name: entry.name,
            roll: entry.roll,
            attendanceSheet: attSheet.name,
            attendanceRowIndex: entry.rowIndex,
            marksSheet: marksSheet?.name,
            marksRowIndex,
          });
        }
      }
    }
  }

  if (intent.addStudents && intent.addStudents.length > 0) {
    if (!att || !attSheet) {
      missingTab('no-attendance', 'attendance');
    } else {
      let maxRoll = 0;
      let hasPaddedRoll = false;
      attSheet.rows.forEach((r) => {
        const val = String(r[att.cols.roll ?? ''] ?? '').trim();
        const num = parseInt(val, 10);
        if (!isNaN(num)) {
          if (num > maxRoll) maxRoll = num;
          if (val.length >= 2 && val.startsWith('0')) hasPaddedRoll = true;
        }
      });

      const marks = schema.marks;
      const marksSheet = sheetByName(marks?.name);
      let defaultMaxMarks: CellValue = null;
      if (marks && marksSheet && marksSheet.rows.length > 0 && marks.cols.max) {
        defaultMaxMarks = marksSheet.rows[0][marks.cols.max] ?? null;
      }

      let addOffset = 0;
      const taken = new Set(attRoster.map((e) => e.name.trim().toLowerCase()));
      for (const s of intent.addStudents) {
        const cleanName = titleCase(s.name.trim());
        if (!cleanName) continue;
        // Names are a student's identity in the dated history: a second "Ravi Kumar" would share
        // the first one's attendance. Never add a name that is already in the class (SF-17).
        if (taken.has(cleanName.toLowerCase())) {
          warn({
            id: `add-duplicate-${cleanName}`,
            kind: 'unknown-name',
            tone: 'amber',
            title: `${cleanName} is already in the class`,
            message: `Not added again. If this is a different child, add them with a surname or initial (for example "${cleanName} B").`,
            blocking: false,
            fixes: [],
          });
          continue;
        }
        taken.add(cleanName.toLowerCase());

        let roll = s.roll ? s.roll.trim() : '';
        if (!roll) {
          const nextNum = maxRoll + 1 + addOffset;
          roll = hasPaddedRoll && nextNum < 10 ? `0${nextNum}` : String(nextNum);
        }

        const attRowIndex = attSheet.rows.length + addOffset;
        const label = `Roll ${roll} · ${cleanName}`;

        if (att.cols.roll) stage(attSheet, attRowIndex, label, att.cols.roll, roll);
        if (att.cols.name) stage(attSheet, attRowIndex, label, att.cols.name, cleanName);
        if (s.phone && att.cols.phone) stage(attSheet, attRowIndex, label, att.cols.phone, s.phone.trim());
        if (att.cols.status) stage(attSheet, attRowIndex, label, att.cols.status, '');
        if (att.cols.date) stage(attSheet, attRowIndex, label, att.cols.date, today, { derived: true });
        if (attSheet.columns.includes('Last_Updated')) {
          stage(attSheet, attRowIndex, label, 'Last_Updated', stamp, { derived: true });
        }

        if (marks && marksSheet) {
          const marksRowIndex = marksSheet.rows.length + addOffset;
          if (marks.cols.roll) stage(marksSheet, marksRowIndex, label, marks.cols.roll, roll);
          if (marks.cols.name) stage(marksSheet, marksRowIndex, label, marks.cols.name, cleanName);
          if (marks.cols.max && defaultMaxMarks !== null) {
            stage(marksSheet, marksRowIndex, label, marks.cols.max, defaultMaxMarks, { derived: true });
          }
        }

        addOffset++;
      }
    }
  }

  if (intent.updateStudents && intent.updateStudents.length > 0) {
    if (!att || !attSheet) {
      missingTab('no-attendance', 'attendance');
    } else {
      for (const target of intent.updateStudents) {
        let entry: RosterEntry | null = null;
        if (target.roll) {
          const targetRoll = target.roll.trim();
          entry =
            attRoster.find(
              (e) =>
                parseInt(e.roll, 10) === parseInt(targetRoll, 10) ||
                e.roll.toLowerCase() === targetRoll.toLowerCase(),
            ) ?? null;
          if (!entry) {
            warn({
              id: `update-roll-${targetRoll}`,
              kind: 'unknown-name',
              tone: 'red',
              title: `Roll ${targetRoll} not found`,
              message: `No student with roll ${targetRoll} was found in the register.`,
              blocking: false,
              fixes: [],
            });
          }
        } else if (target.name) {
          const r = resolve(target.name, attRoster, 'Student Details Update');
          if (r.status === 'resolved') {
            entry = r.entry;
          }
        }

        if (entry) {
          const label = rowLabel(entry);
          const phoneChanged = !!(target.phone && att.cols.phone && stage(attSheet, entry.rowIndex, label, att.cols.phone, target.phone));
          if (phoneChanged && attSheet.columns.includes('Last_Updated')) {
            stage(attSheet, entry.rowIndex, label, 'Last_Updated', stamp, { derived: true });
          }
        }
      }
    }
  }

  // ── 7b. General register edits from the AI brain (columns, tabs, any cell) ──
  const structural: StructuralChange[] = [];
  if (intent.edits && intent.edits.length > 0) {
    // Teachers name tabs by what they are for ("marks register", "attendance sheet", "MDM log"),
    // not by the header spelling. GENERIC words say "a tab", so they carry no meaning here.
    const GENERIC_TAB_WORDS = new Set(['register', 'sheet', 'sheets', 'tab', 'log', 'book', 'record', 'records', 'page', 'file', 'the', 'ka', 'ki', 'ke', 'wala', 'wali', 'mein', 'me']);
    const findSheetStrict = (spoken: string): SheetData | undefined => {
      const n = normHeader(spoken);
      return (
        workbook.sheets.find((x) => normHeader(x.name) === n) ??
        workbook.sheets.find((x) => n.length >= 3 && (normHeader(x.name).includes(n) || n.includes(normHeader(x.name))))
      );
    };
    const findSheet = (spoken: string): SheetData | undefined => {
      const direct = findSheetStrict(spoken);
      if (direct) return direct;
      // "Marks register" -> the Marks_PMR tab: generic words dropped, the rest matched against
      // the tab's own words; if that still points nowhere, the words name what the tab is FOR,
      // so the tab with that role is taken. Two tabs matching means the name is ambiguous.
      const words = normHeader(spoken).split('_').filter((w) => w.length >= 3 && !GENERIC_TAB_WORDS.has(w));
      if (words.length === 0) return undefined;
      const byWords = workbook.sheets.filter((x) => words.every((w) => normHeader(x.name).includes(w)));
      if (byWords.length === 1) return byWords[0];
      if (byWords.length > 1) return undefined;
      const has = (...ws: string[]): boolean => ws.some((w) => words.includes(w));
      const role = has('attendance', 'hajri', 'haazri', 'hazri', 'hajiri', 'upasthiti')
        ? 'attendance'
        : has('mdm', 'meal', 'meals', 'khana', 'bhojan', 'bhojanam')
          ? 'mdm'
          : has('marks', 'mark', 'ank', 'score', 'scores', 'exam', 'exams', 'test', 'tests', 'result', 'results')
            ? 'marks'
            : has('diary', 'dainandini', 'lesson', 'lessons')
              ? 'diary'
              : null;
      if (!role) return undefined;
      const roleSheet = schema.sheets.find((s) => s.role === role);
      return roleSheet ? workbook.sheets.find((x) => x.name === roleSheet.name) : undefined;
    };
    const GENERIC_COL_WORDS = new Set(['column', 'col', 'field', 'the', 'ka', 'ki', 'ke', 'wala', 'wali']);
    const findColumn = (sheet: SheetData, spoken: string, extra: string[] = []): string | undefined => {
      const n = normHeader(spoken);
      const cols = [...sheet.columns, ...extra];
      const direct = cols.find((c) => normHeader(c) === n) ?? cols.find((c) => n.length >= 3 && normHeader(c).includes(n));
      if (direct) return direct;
      // "Fees column" -> the Fees column: generic words dropped, then matched again.
      const stripped = n.split('_').filter((w) => !GENERIC_COL_WORDS.has(w)).join('_');
      if (!stripped || stripped === n) return undefined;
      return (
        cols.find((c) => normHeader(c) === stripped) ??
        cols.find((c) => stripped.length >= 3 && (normHeader(c).includes(stripped) || stripped.includes(normHeader(c))))
      );
    };
    const cleanName = (spoken: string): string => spoken.trim().replace(/\s+/g, '_').replace(/[^A-Za-z0-9_\u0900-\u0D7F-]/g, '');
    // Columns the app itself depends on: removing or renaming them would break the register.
    const protectedCols = new Map<string, Set<string>>();
    for (const sh of schema.sheets) {
      if (sh.role === 'unknown') continue;
      const keep = [sh.cols.name, sh.cols.roll, sh.cols.status, sh.cols.date, sh.cols.mdm].filter((c): c is string => !!c);
      protectedCols.set(sh.name, new Set(keep));
    }
    const added = new Map<string, string[]>();
    intent.edits.forEach((e, i) => {
      const id = `edit|${i}`;
      if (e.op === 'addSheet') {
        const name = cleanName(e.sheet);
        if (!name) return;
        // Strict: "add a Homework register" must not be swallowed because a marks tab exists.
        if (findSheetStrict(name)) {
          info(id, `Tab “${name}” already exists`, 'No new tab was added.');
          return;
        }
        const columns = (e.columns.length > 0 ? e.columns : ['Item', 'Notes']).map(cleanName).filter(Boolean);
        structural.push({ op: 'addSheet', sheet: name, columns, label: `Add tab “${name}” (${columns.join(', ')})` });
        return;
      }
      const sheet = findSheet(e.sheet);
      if (!sheet) {
        warn({ id, kind: 'schema', tone: 'red', title: `No tab called “${e.sheet}”`, message: `Tabs in this register: ${workbook.sheets.map((x) => x.name).join(', ')}. Nothing was changed for this part.`, blocking: false, fixes: [] });
        return;
      }
      const isProtected = (col: string): boolean => protectedCols.get(sheet.name)?.has(col) ?? false;
      if (e.op === 'addColumn') {
        const name = cleanName(e.column);
        if (!name) return;
        if (findColumn(sheet, name, added.get(sheet.name))) {
          info(id, `“${name}” is already a column in ${sheet.name}`, 'No new column was added.');
          return;
        }
        added.set(sheet.name, [...(added.get(sheet.name) ?? []), name]);
        structural.push({ op: 'addColumn', sheet: sheet.name, column: name, label: `Add column “${name}” to ${sheet.name}` });
      } else if (e.op === 'removeColumn' || e.op === 'renameColumn') {
        const col = findColumn(sheet, e.column);
        if (!col) {
          warn({ id, kind: 'schema', tone: 'red', title: `No column “${e.column}” in ${sheet.name}`, message: `Columns: ${sheet.columns.join(', ')}.`, blocking: false, fixes: [] });
          return;
        }
        if (isProtected(col)) {
          warn({ id, kind: 'schema', tone: 'red', title: `“${col}” can't be ${e.op === 'removeColumn' ? 'removed' : 'renamed'}`, message: `ShikshaFlow needs this column to read the ${sheet.name} tab, so it was left as it is.`, blocking: false, fixes: [] });
          return;
        }
        if (e.op === 'removeColumn') {
          const filled = sheet.rows.filter((r) => r[col] !== null && r[col] !== undefined && r[col] !== '').length;
          if (filled > 0) {
            needsYes(
              { id: `${id}|remove-col`, kind: 'schema', tone: 'red', title: `Delete the “${col}” column and its ${filled} filled cell${filled === 1 ? '' : 's'}?`, message: `This removes the column from ${sheet.name}. Undo can bring it back right after saving.`, fixes: [] },
              `Yes, delete “${col}”`,
            );
          }
          structural.push({ op: 'removeColumn', sheet: sheet.name, column: col, label: `Remove column “${col}” from ${sheet.name}${filled > 0 ? ` (${filled} filled cell${filled === 1 ? '' : 's'} will be deleted)` : ''}` });
        } else {
          const newName = cleanName(e.newName);
          if (!newName || findColumn(sheet, newName)) {
            warn({ id, kind: 'schema', tone: 'red', title: `Can't rename “${col}” to “${e.newName}”`, message: newName ? 'A column with that name already exists.' : 'The new name is empty.', blocking: false, fixes: [] });
            return;
          }
          structural.push({ op: 'renameColumn', sheet: sheet.name, column: col, newName, label: `Rename column “${col}” to “${newName}” in ${sheet.name}` });
        }
      } else if (e.op === 'setCell') {
        const col = findColumn(sheet, e.column, added.get(sheet.name));
        if (!col) {
          warn({ id, kind: 'schema', tone: 'red', title: `No column “${e.column}” in ${sheet.name}`, message: `Columns: ${sheet.columns.join(', ')}. Ask to add the column first.`, blocking: false, fixes: [] });
          return;
        }
        const sheetSchema = schema.sheets.find((x) => x.name === sheet.name);
        const roster = sheetSchema ? buildRoster(sheet, sheetSchema) : [];
        let rowIndex = -1;
        let label = '';
        const asNumber = /^\d+$/.test(e.row.trim()) ? Number(e.row.trim()) : NaN;
        if (roster.length > 0 && !Number.isFinite(asNumber)) {
          const r = resolve(e.row, roster, `${sheet.name} → ${col}`);
          if (r.status !== 'resolved') return;
          rowIndex = r.entry.rowIndex;
          label = rowLabel(r.entry);
        } else if (Number.isFinite(asNumber) && asNumber >= 1 && asNumber <= sheet.rows.length) {
          rowIndex = asNumber - 1;
          label = `Row ${asNumber}`;
        } else {
          warn({ id, kind: 'schema', tone: 'red', title: `Couldn't find row “${e.row}” in ${sheet.name}`, message: 'Say the student name as written in the register, or a row number.', blocking: false, fixes: [] });
          return;
        }
        const raw = e.value;
        const value: CellValue = typeof raw === 'string' && /^-?\d+(\.\d+)?$/.test(raw.trim()) ? Number(raw.trim()) : raw;
        // A general edit gets the same checks as the dedicated paths: marks stay within the
        // column's maximum, and a parent's phone number is never changed without a clear yes.
        if (typeof value === 'string' && /^[=+\-@]/.test(value.trim())) {
          warn({ id, kind: 'schema', tone: 'red', title: `“${value}” looks like a spreadsheet formula`, message: 'Formulas are not saved into the register.', blocking: true, fixes: [] });
          return;
        }
        if (sheetSchema?.role === 'marks' && sheetSchema.subjectColumns.includes(col) && typeof value === 'number') {
          const max = sheetSchema.cols.max ? toNumber(sheet.rows[rowIndex]?.[sheetSchema.cols.max]) : null;
          if (value < 0 || (max !== null && value > max)) {
            stage(sheet, rowIndex, label, col, value, { flag: 'range' });
            warn({ id, kind: 'range', tone: 'amber', title: `${label}: ${value} is outside 0-${max ?? '?'}`, message: `${col.replace(/_/g, ' ')} is marked out of ${max ?? '?'}. This mark will not be saved.`, blocking: true, fixes: [] });
            return;
          }
        }
        if (sheetSchema?.cols.phone === col) {
          needsYes(
            { id: `${id}|phone`, kind: 'schema', tone: 'red', title: `Change ${label}'s parent phone to ${String(value ?? '')}?`, message: 'Parent messages will go to the new number.', fixes: [] },
            'Yes, change the number',
          );
        }
        stage(sheet, rowIndex, label, col, value);
      }
    });
  }

  // ── 8. Cross-checks that apply to every command ──────────────────────────
  if (intent.classLabel && cls && normClass(intent.classLabel) !== normClass(cls)) {
    needsYes(
      {
        id: 'class',
        kind: 'class',
        tone: 'amber',
        title: `You said Class ${intent.classLabel}, but this register is Class ${cls}`,
        message: `The changes below would be written to Class ${cls}. Discard and open Class ${intent.classLabel} if that is what you meant.`,
        fixes: [],
      },
      `Yes, save to Class ${cls}`,
    );
  }
  if (intent.day) {
    const said = { yesterday: 'yesterday', 'day-before-yesterday': 'the day before yesterday', tomorrow: 'tomorrow', kal: '“kal”' }[intent.day];
    needsYes(
      {
        id: 'day',
        kind: 'class',
        tone: 'amber',
        title: `You said ${said}, but the register is open on ${toDisplayDate(opts.now)}`,
        message: `These changes would be saved to ${toDisplayDate(opts.now)}. To record another day, discard this and pick the date above the mic first.`,
        fixes: [],
      },
      `Yes, save to ${toDisplayDate(opts.now)}`,
    );
  }
  if ((intent.unverified?.length ?? 0) > 0) {
    const parts = intent.unverified as string[];
    needsYes(
      {
        id: `unverified|${parts.join('|')}`,
        kind: 'unknown-name',
        tone: 'red',
        title: 'The AI added something you did not say',
        message: `Not found in your words: ${parts.join('; ')}. Check the changes below carefully. If this is not what you meant, discard and say it again.`,
        fixes: [],
      },
      'Yes, this is what I meant',
    );
  }
  if (intent.unparsed.length > 0) {
    // A word that sounds like a student but was not used ("all present except Ravi" before this
    // was understood) must never be dropped silently: the teacher decides.
    const nameLike = intent.unparsed.filter((u) => {
      if (/^\d/.test(u.trim()) || u.startsWith('roll#')) return false;
      const m = matchName(u, attRoster);
      return m.kind === 'resolved' || (m.kind === 'ambiguous' && m.reason === 'multiple');
    });
    if (nameLike.length > 0) {
      needsYes(
        {
          id: `unparsed|${nameLike.join(',')}`,
          kind: 'unknown-name',
          tone: 'red',
          title: `“${nameLike.map(titleCase).join(', ')}” was heard but not used`,
          message: 'It sounds like a student, but ShikshaFlow could not tell what to do for them. Discard and say it again, or continue without them.',
          fixes: [],
        },
        'Continue without them',
      );
    } else {
      info('unparsed', 'Some words were ignored', `Not understood: “${intent.unparsed.join(', ')}”.`);
    }
  }

  const sheetOrder = new Map(workbook.sheets.map((s, i) => [s.name, i] as const));
  const columnOrder = (m: Mutation): number => sheetByName(m.sheet)?.columns.indexOf(m.column) ?? 0;
  const list = [...mutations.values()].sort(
    (a, b) =>
      (sheetOrder.get(a.sheet) ?? 0) - (sheetOrder.get(b.sheet) ?? 0) ||
      a.rowIndex - b.rowIndex ||
      columnOrder(a) - columnOrder(b),
  );

  const tabs = [...new Set(list.map((m) => m.sheet))];
  const routedTabs = smsDrafts.length > 0 ? [...tabs, SMS_TAB] : tabs;
  const blockers = ambiguities.length + warnings.filter((w) => w.blocking).length;

  const studentAddedCount = intent.addStudents?.length ?? 0;
  const studentRemovedCount = studentRemovals.length;
  const studentUpdateCount = intent.updateStudents?.length ?? 0;

  const cellText = `${list.length} cell${list.length === 1 ? '' : 's'}`;
  let headline = 'No changes';
  if (structural.length > 0) {
    headline = structural.length === 1 ? structural[0].label : `${structural.length} register changes`;
    if (list.length > 0) headline += ` + ${cellText}`;
  } else if (studentRemovedCount > 0) {
    const names = studentRemovals.map((r) => r.name).join(', ');
    headline = `Remove ${studentRemovedCount} student${studentRemovedCount === 1 ? '' : 's'} (${names})`;
  } else if (studentAddedCount > 0 && list.length > 0) {
    const names = (intent.addStudents ?? []).map((s) => s.name).join(', ');
    headline = `Add ${studentAddedCount} student${studentAddedCount === 1 ? '' : 's'} (${names})`;
  } else if (studentUpdateCount > 0 && list.length > 0) {
    headline = `Update student phone in ${tabs.join(', ')}`;
  } else if (list.length > 0) {
    headline = `${cellText} in ${tabs.join(', ')}${smsDrafts.length > 0 ? ` + ${smsDrafts.length} SMS` : ''}`;
  } else if (smsDrafts.length > 0) {
    headline = `${smsDrafts.length} parent SMS`;
  }

  const stats = {
    attendance: wantsAttendance && rosterSize > 0,
    roster: rosterSize,
    present: presentNow,
    absent: absentNow,
    absentNames: attRoster.filter((e) => presence.get(e.rowIndex) === 'A').map((e) => e.name),
    mdm: isAdmin ? intent.mdmCount : null,
  };

  return {
    stats,
    mutations: list,
    unchanged: unchanged.size > 0 ? [...unchanged.values()] : undefined,
    structural: structural.length > 0 ? structural : undefined,
    studentRemovals: studentRemovals.length > 0 ? studentRemovals : undefined,
    ambiguities,
    warnings,
    smsDrafts,
    routedTabs,
    blockers,
    headline,
    spokenSummary: structural.length > 0 && ambiguities.length === 0 ? `${headline}. Confirm?` : speakable(
      list.length,
      tabs,
      smsDrafts.length,
      ambiguities,
      warnings,
      studentRemovals,
      studentAddedCount,
      studentUpdateCount,
    ),
  };
}

function speakable(
  cells: number,
  tabs: string[],
  sms: number,
  ambiguities: Ambiguity[],
  warnings: PlanWarning[],
  studentRemovals: StudentRemoval[] = [],
  studentAddedCount = 0,
  studentUpdateCount = 0,
): string {
  if (ambiguities.length > 0) {
    const a = ambiguities[0];
    const names = a.candidates.map((c) => c.label.replace(/\s*\(.*\)$/, '')).join(' or ');
    return a.reason === 'multiple'
      ? `Which ${a.spoken}? ${names}? Please choose.`
      : `I could not find ${a.spoken}. Did you mean ${names}?`;
  }
  const blocking = warnings.filter((w) => w.blocking);
  const yesOf = (w: PlanWarning): string | null => w.fixes.find((f) => f.fix.type === 'acknowledge')?.label ?? null;
  if (studentRemovals.length > 0 && blocking.every((w) => w.id.startsWith('remove|'))) {
    const names = studentRemovals.map((r) => r.name).join(', ');
    const yes = blocking.length > 0 ? yesOf(blocking[0]) : null;
    return yes
      ? `Ready to remove ${names} from the class register. Tap “${yes}” on the screen, then say confirm.`
      : `Ready to remove ${names} from the class register. Say confirm to update the sheet.`;
  }
  if (blocking.length > 0) {
    const w = blocking[0];
    const title = /[?.!]$/.test(w.title) ? w.title : `${w.title}.`;
    const yes = yesOf(w);
    return yes ? `${title} Tap “${yes}” on the screen if that is right.` : `${title} Please fix it before saving.`;
  }
  if (studentAddedCount > 0) {
    return `Ready to add new student to the class register. Say confirm to update the sheet.`;
  }
  if (studentUpdateCount > 0 && cells > 0) {
    return `Ready to update student phone number. Say confirm to update the sheet.`;
  }
  if (cells === 0 && sms === 0) return 'Nothing to update.';
  const parts: string[] = [];
  if (cells > 0) {
    parts.push(`${cells} change${cells === 1 ? '' : 's'} ready in ${tabs.map((t) => t.replace(/_/g, ' ')).join(' and ')}.`);
  }
  if (sms > 0) parts.push(`${sms} parent S M S drafted.`);
  const amber = warnings.filter((w) => w.tone === 'amber').length;
  if (amber > 0) parts.push(`${amber} warning${amber === 1 ? '' : 's'} to check.`);
  parts.push('Say confirm to update the sheet.');
  return parts.join(' ');
}

/** Applies a teacher decision (resolution chip, auto-fix, corrected mark) to the staged command. */
export function applyFix(staged: StagedState, fix: PlanFix): StagedState {
  const { intent } = staged;
  switch (fix.type) {
    case 'setPresentCount':
      return { ...staged, intent: { ...intent, presentCount: fix.value } };
    case 'setMdmCount':
      return { ...staged, intent: { ...intent, mdmCount: fix.value } };
    case 'setDiaryPresent':
      return intent.diary
        ? { ...staged, intent: { ...intent, diary: { ...intent.diary, presentCount: fix.value } } }
        : staged;
    case 'setMark':
      return intent.marks
        ? {
            ...staged,
            intent: {
              ...intent,
              marks: {
                ...intent.marks,
                entries: intent.marks.entries.map((e, i) => (i === fix.entryIndex ? { ...e, value: fix.value, outOf: null } : e)),
              },
            },
          }
        : staged;
    case 'dropMark':
      return intent.marks
        ? {
            ...staged,
            intent: {
              ...intent,
              marks: { ...intent.marks, entries: intent.marks.entries.filter((_, i) => i !== fix.entryIndex) },
            },
          }
        : staged;
    case 'resolveName':
      return { ...staged, resolutions: { ...staged.resolutions, [fix.key]: fix.choice } };
    case 'acknowledge':
      return { ...staged, acknowledged: [...new Set([...(staged.acknowledged ?? []), fix.id])] };
  }
}
