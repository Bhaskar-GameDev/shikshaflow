# ShikshaFlow — Function-by-Function Audit

**Date:** 10 December 2026 · **Branch:** `claude/sharp-knuth-2mfnd5` (after the four optimization commits of PR #28)

**Scope:** every function in the production code — `src/` (app, agent, lib, store, voice, auth, data, hooks, components), `server/`, `api/`, `build/` — in the order it appears in each file. Test files (`*.test.ts`, `src/test/` helpers) are excluded. Constants, type declarations and re-exports with no logic are noted but not given verdicts.

**How to read each entry:**
1. **Name and location** (file:line)
2. **What** it does, in plain language
3. **How** — the approach, step by step
4. **Cost** — time/space complexity (Big-O) plus anything expensive (network, disk, big allocations)
5. **Verdict** — exactly one of **KEEP** / **REPLACE** / **MINOR**
6. For MINOR: the better approach, the complete rewritten function, complexity before/after, and risks

**Scale assumptions used throughout** (this is what makes most verdicts KEEP): a class is ≤ ~60 students; a register workbook is ≤ ~6 tabs and a few hundred rows (~100–300 KB as JSON); attendance history is ≤ ~250 school days; the activity log is capped at 3,000 events; almost every function runs once per user action (a tap, a voice command, a save), not in a loop. At that scale an O(n²) over 60 names is ~3,600 cheap operations — microseconds even on a budget phone — so "could be O(n)" is not by itself a reason to change working, tested code.

**Status: all 17 MINOR items have been applied** (commits `fe21bdf`..`793ca46` on `claude/sharp-knuth-2mfnd5`). Each was committed on its own with the full test suite run after it; the suite went from 411 to 412 tests, the extra one being a regression test for the export hang that loops forever without the fix. The findings below are kept in the past tense of "what the code did", so this document still explains why each change was made.

**Headline result: 0 REPLACE, 17 MINOR, ~650 KEEP (≈670 functions reviewed).** Nothing in the codebase has a wrong algorithm for its job. The 17 MINOR items split into three kinds: (a) 7 real-but-small performance wins (one of them — audio resampling — is genuinely worth doing), (b) 7 correctness nits found along the way (6 audit-log misattribution bugs in the store, 1 rare export hang), and (c) 3 cleanliness items with unmeasurable gains. Every MINOR claim below was re-verified against the code at the lines cited. Prioritized list at the end of this document.

---

## src/agent/planner.ts · src/agent/commit.ts

### `presenceOf` — src/agent/planner.ts:42
- **What:** Classifies a raw attendance cell value as Present, Absent, or unknown.
- **How:** Stringifies, trims, lowercases, tests two anchored regexes for absent/present token sets.
- **Cost:** O(len) per call; two small regexes, called once per roster row per plan build (≤60).
- **Verdict:** KEEP

### `statusVocabulary` — src/agent/planner.ts:50
- **What:** Decides whether to write "P"/"A" or "Present"/"Absent" based on the register's existing style.
- **How:** Maps all rows' status values to trimmed strings, filters blanks, checks every value matches `/^[pa]$/i`.
- **Cost:** O(rows) one pass + one array alloc, called once per plan; ≤60 rows.
- **Verdict:** KEEP

### `sameValue` — src/agent/planner.ts:56
- **What:** Equality of two cell values after string coercion and trim.
- **How:** `String(a ?? '').trim()` comparison.
- **Cost:** O(len); trivial.
- **Verdict:** KEEP

### `toNumber` — src/agent/planner.ts:60
- **What:** Parses a cell value to a finite number or null.
- **How:** Null/empty guard, `Number()` on trimmed string, `Number.isFinite` check.
- **Cost:** O(len); trivial.
- **Verdict:** KEEP

### `normClass` — src/agent/planner.ts:66
- **What:** Normalizes a class label ("Class 5-A" → "5a") for comparison.
- **How:** Lowercase then one regex replace stripping "class" and non-alphanumerics.
- **Cost:** O(len) per call; called a handful of times per plan (and once per MDM/diary row scanned).
- **Verdict:** KEEP

### `titleCase` — src/agent/planner.ts:72
- **What:** Capitalizes the first letter of each word.
- **How:** Regex replace `/\b[a-z]/g` with uppercase callback.
- **Cost:** O(len); trivial.
- **Verdict:** KEEP

### `buildRoster` — src/agent/planner.ts:76
- **What:** Builds the fuzzy-match roster (rowIndex, name, roll, key) from a sheet and its schema.
- **How:** One `forEach` over rows, trims name/roll, computes `rosterKey` per row.
- **Cost:** O(rows); called once for attendance, once for marks, and once per `setCell` edit. ≤60 rows each; fine.
- **Verdict:** KEEP

### `rowLabel` — src/agent/planner.ts:89
- **What:** Display label "Roll N · Name" for a roster entry.
- **How:** Ternary on roll, template string.
- **Cost:** O(1).
- **Verdict:** KEEP

### `candidateLabel` — src/agent/planner.ts:93
- **What:** Display label "Name (Roll N)" for ambiguity chips.
- **How:** Ternary on roll, template string.
- **Cost:** O(1).
- **Verdict:** KEEP

### `findSubjectColumn` — src/agent/planner.ts:103
- **What:** Routes a spoken subject + test to one marks column, or returns candidate columns / null when it cannot decide safely.
- **How:** Filters columns by a 3-letter subject key via `normHeader`, then by squashed test key; `TEST_TAG` regex over the pool; returns string, `{choices}`, or null.
- **Cost:** O(columns × header length), columns ≈ a dozen; regex per column; once per plan with marks.
- **Verdict:** KEEP

### `saidClearly` — src/agent/planner.ts:139
- **What:** Checks the teacher clearly named this student: first name present phonetically and every spoken word phonetically present in the register name.
- **How:** `normName` + split + `phoneticKey` on both strings, `includes`/`every` over word arrays.
- **Cost:** O(s × r) word comparisons, s,r ≤ ~4; called once per resolved name.
- **Verdict:** KEEP

### `buildPlan` — src/agent/planner.ts:146
- **What:** The core planner: turns a parsed intent plus teacher decisions into a fully validated plan (mutations, ambiguities, warnings, SMS drafts, structural changes, removals, headline, spoken summary). Pure over the workbook.
- **How:** Inspects the workbook schema (cached WeakMap), then runs eight sequential sections: attendance (presence map keyed by rowIndex, fresh-day fill, complete-roll-call fill, reversal guard), head-count math, MDM row find-or-append, marks with range/out-of checks, diary row find-or-append, SMS drafts via `composeSms`, student add/remove/update, general edits (addSheet/addColumn/removeColumn/renameColumn/setCell with protected-column and formula guards), and cross-checks. Inner closures: `sheetByName` (linear find over ≤6 sheets), `warn` (dedupe via `warnings.some`), `info`, `needsYes` (acknowledged Set), `missingTab`, `stage` (writes into a `Map<string, Mutation>` keyed by cellKey, skipping no-op edits), `resolve` (roll regex, resolutions lookup, `matchName` fuzzy/phonetic match, ambiguity accumulation), and in 7b `findSheet`/`findColumn`/`cleanName`. Ends by sorting mutations by sheet order / rowIndex / column order and composing headline + `speakable`.
- **Cost:** Dominated by name resolution: each spoken name runs `matchName` over the roster, so O(names × roster) ≈ 60 × 60 worst case, plus one extra `matchName` pass per presentName in the reversal guard and per unparsed token. Mutation sort is O(m log m) with a comparator that does a linear `sheetByName` find + `columns.indexOf` per comparison (m ≤ ~150 for an all-present day: ~150 · log 150 · ~16 ops). `warn` dedupe is O(W²) total, W small. No storage reads, no JSON parse/stringify. All of this is well under a millisecond per tap at the stated scale.
- **Verdict:** KEEP — nothing here is a measurable win at ≤60 students / ≤6 tabs once per user action; the rebuild-from-scratch design is the point (plan never drifts), and micro-caching the sort comparator or the duplicate `matchName` in the reversal guard would not be observable.

### `speakable` — src/agent/planner.ts:1167
- **What:** Builds the one-sentence TTS summary of the plan (ambiguity question, blocking warning, or change count).
- **How:** Early returns on ambiguities/blocking warnings/removals, then joins count fragments; a few `filter`/`map` passes over small arrays.
- **Cost:** O(warnings + ambiguities + tabs); trivial, once per plan.
- **Verdict:** KEEP

### `applyFix` — src/agent/planner.ts:1218
- **What:** Applies one teacher decision (chip tap, auto-fix, corrected mark) to the staged state immutably.
- **How:** Switch on fix type; spread-copies the relevant slice (intent, marks entries map/filter, resolutions, acknowledged Set dedupe).
- **Cost:** O(entries) or O(acknowledged) per tap; trivial.
- **Verdict:** KEEP

### `cloneSheets` — src/agent/commit.ts:19
- **What:** Shallow-clones only the sheets a commit touches (rows copied object-by-object), leaving the rest shared.
- **How:** `map` over sheets; for affected names, new sheet object with `rows.map((r) => ({...r}))`.
- **Cost:** O(affected rows × columns); ≤ a few hundred rows once per Confirm/Undo. The sharing of untouched sheets is the right immutability trade.
- **Verdict:** KEEP

### `blankRow` — src/agent/commit.ts:25
- **What:** Builds an all-null row for a column list.
- **How:** Loop over columns filling an object.
- **Cost:** O(columns); trivial.
- **Verdict:** KEEP

### `applyStructural` — src/agent/commit.ts:38
- **What:** Applies addSheet/addColumn/removeColumn/renameColumn to already-cloned sheets in place.
- **How:** Loop over structural changes; linear `find` per change; column ops rewrite `sheet.columns` and touch every row once.
- **Cost:** O(changes × rows); changes are 1–3 per command, rows ≤ few hundred. One pass per change.
- **Verdict:** KEEP

### `applyPlan` — src/agent/commit.ts:62
- **What:** The single commit path: applies a plan to a workbook, returning the new workbook, an undo record (old values, appended-row counts, removed rows, sheet snapshots), and changed cell keys.
- **How:** Collects affected sheet names; deep-snapshots each structurally changed sheet for undo; `cloneSheets`; `applyStructural`; per mutation a linear `sheets.find`, pads with `blankRow` to reach new-row indices, writes the value, records a `CellChange`; for removals groups indices per sheet (Map of arrays) and splices in descending index order so earlier indices stay valid; assembles the `UndoRecord`.
- **Cost:** O(mutations × S + snapshot rows + removal rows), S ≤ 6 sheets so the per-mutation `find` is ~6 comparisons; structural sheets are cloned twice (snapshot + `cloneSheets`), bounded by a few hundred rows; descending-sort of removal indices is O(k log k), k tiny. No storage reads or JSON work. Once per Confirm.
- **Verdict:** KEEP — the double clone of structural sheets is deliberate (one copy becomes the undo snapshot, one becomes the live sheet) and costs well under a millisecond at this scale.

### `applyUndo` — src/agent/commit.ts:142
- **What:** Reverts exactly one commit: reinserts removed rows, restores old cell values, drops appended rows, and swaps back structural sheet snapshots.
- **How:** Builds the affected-sheet set, `cloneSheets`; reinserts removed rows via `splice` in ascending index order (so each lands at its original index); replays `record.cells` in reverse writing `oldValue` with a per-cell linear sheet `find`; trims appended rows from each sheet's tail; replaces/removes snapshotted sheets with deep copies via `map`/`filter` per snapshot; recomputes `changedKeys` filtering out cells whose row no longer exists.
- **Cost:** O(cells × S + removedRows × rows (splice shifts) + snapshots × sheets + snapshot rows). Cells ≤ ~150, S ≤ 6; splice shifting on ≤60-row sheets is negligible; snapshot loop rebuilds the sheets array per snapshot (≤ ~6 × 6). Once per Undo tap.
- **Verdict:** KEEP

| Function | Current approach | Verdict | Suggested approach | Expected gain |
|---|---|---|---|---|
| `presenceOf` | Regex classify of one cell | KEEP | — | — |
| `statusVocabulary` | One pass over rows + regex | KEEP | — | — |
| `sameValue` | Trimmed string compare | KEEP | — | — |
| `toNumber` | Guarded Number() parse | KEEP | — | — |
| `normClass` | Lowercase + one regex replace | KEEP | — | — |
| `titleCase` | Global regex replace | KEEP | — | — |
| `buildRoster` | Single forEach over rows | KEEP | — | — |
| `rowLabel` | Ternary template | KEEP | — | — |
| `candidateLabel` | Ternary template | KEEP | — | — |
| `findSubjectColumn` | Two filter passes + regex over ~12 columns | KEEP | — | — |
| `saidClearly` | Phonetic word-set containment | KEEP | — | — |
| `buildPlan` | Sequential staged sections; Map-keyed mutations; matchName per spoken name; final O(m log m) sort | KEEP | — | — |
| `speakable` | Early-return sentence builder over small arrays | KEEP | — | — |
| `applyFix` | Immutable switch on fix type | KEEP | — | — |
| `cloneSheets` | Clone only affected sheets, share the rest | KEEP | — | — |
| `blankRow` | Loop fill nulls | KEEP | — | — |
| `applyStructural` | One pass per structural change | KEEP | — | — |
| `applyPlan` | Clone + structural + per-mutation write + descending-index row removal; undo record built inline | KEEP | — | — |
| `applyUndo` | Ascending reinsert, reverse cell replay, tail trim, snapshot swap | KEEP | — | — |
## src/agent: localParser · normalize · translit · fuzzy · noise

### `detectLanguage` — src/agent/localParser.ts:125
- **What:** Guesses teacher language (hi/te/en) to pick the parent-SMS language.
- **How:** `nativeScript` short-circuit; else split lowercased text on non-letters and count hits in HINDI_MARKERS/TELUGU_MARKERS sets; tie goes to Telugu.
- **Cost:** O(n) time/space over ≤200 chars; Set lookups O(1).
- **Verdict:** KEEP

### `detectCommand` — src/agent/localParser.ts:146
- **What:** Recognises short control utterances ("confirm", "undo karo", "cancel").
- **How:** Romanize, lowercase, strip non-letters, cap at 6 words, test three module-level anchored regexes.
- **Cost:** O(n); regexes compiled once at module load.
- **Verdict:** KEEP

### `detectSubject` — src/agent/localParser.ts:159
- **What:** Finds the subject (Maths, Science, …) named in a canonical transcript, falling back to workbook column hints.
- **How:** Splits text into a word Set, scans 7 hardcoded SUBJECTS, then the hints list.
- **Cost:** O(n + S + H); trivial at this scale.
- **Verdict:** KEEP

### `NameBuffer` (class) — src/agent/localParser.ts:173
- **What:** Accumulates runs of name words; separators/conjunctions split groups; `take()` segments each group into student names.
- **How:** Array of string arrays; `take` filters empties and flatMaps through `segmentNames` with the roster.
- **Cost:** O(words) buffering; real cost is in `segmentNames` (see fuzzy.ts), which is expected per-command work.
- **Verdict:** KEEP

### `nextSignificant` — src/agent/localParser.ts:192
- **What:** Returns the next token after `from` that is not a separator or stop word.
- **How:** Linear scan with Set lookups.
- **Cost:** O(T) worst case, called rarely (on "mdm"); negligible.
- **Verdict:** KEEP

### `pushUnique` — src/agent/localParser.ts:202
- **What:** Appends names not already in the target list.
- **How:** `Array.includes` per candidate.
- **Cost:** O(a·b) on lists of a handful of names; fine.
- **Verdict:** KEEP

### `parseAdmin` — src/agent/localParser.ts:207
- **What:** State machine for attendance / MDM / SMS commands; fills absentees, counts, SMS targets.
- **How:** Single `forEach` over tokens; local state (pendingNum, awaitingNum/Names, allFlag, rollNext); keyword branches assign via NameBuffer/pushUnique; `closeAwaiting` flushes open name lists.
- **Cost:** O(T) over ≤~50 tokens plus fuzzy segmentation in `take()`; one pass, no nesting.
- **Verdict:** KEEP

### `parseMarks` — src/agent/localParser.ts:351
- **What:** Parses "subject marks: name value, name value, name absent" with optional "/outOf" and leading-value order.
- **How:** Single pass over tokens; NameBuffer for names; `record`/`flushLeading` closures handle value-before-name and name-before-value shapes.
- **Cost:** O(T) plus segmentation; one pass.
- **Verdict:** KEEP

### `tidy` — src/agent/localParser.ts:421
- **What:** Collapses whitespace, trims edge punctuation, capitalises first letter.
- **How:** Two regex replaces + slice.
- **Cost:** O(n); static-literal regexes.
- **Verdict:** KEEP

### `parseDiary` — src/agent/localParser.ts:433
- **What:** Extracts period, topic, notes and an optional present-count from a daily-diary utterance, preserving the teacher's wording.
- **How:** Strips class/period; builds two present-count regexes from `NUMBER_WORD_PATTERN` (~230-word alternation) via `new RegExp` on every call; splits into segments; classifies the first segment with COMPLETION/STARTED/TAUGHT regexes; tidies topic and notes.
- **Cost:** O(n) matching, but two large-alternation regexes are recompiled per call even though every part of the pattern is a module constant.
- **Verdict:** MINOR
- **Better approach:** Hoist the two present-count regexes to module scope (they are fully static; `i` flag only, no `g`, so no lastIndex state). Avoids recompiling ~2 KB alternations on every diary command.

```ts
const DIARY_NUM = `(\\d{1,3}|${NUMBER_WORD_PATTERN})`;
const DIARY_PRESENT = '(?:present|upasthit|haazir|hazir|vacharu)';
const DIARY_COUNT_NOUN = '(?:students?|bacche|bachche|pillalu|mandi|log)';
const PRESENT_BEFORE_RE = new RegExp(
  `\\b${DIARY_NUM}\\s*${DIARY_COUNT_NOUN}?\\s*${DIARY_PRESENT}\\b(?:\\s+(?:hain|the|thi|unnaru))?`,
  'i',
);
const PRESENT_AFTER_RE = new RegExp(`\\b${DIARY_PRESENT}\\s*(?:count\\s*)?${DIARY_NUM}\\b`, 'i');

function parseDiary(original: string): DiaryIntent {
  let text = extractClass(original).rest;
  const period = extractPeriod(text);
  // "fractions in period 3" / "period 2 mein": the little word that hung on the period goes with it.
  text = period.rest.replace(/\b(?:in|during|for|mein|me|lo)\s+,/gi, ' ,').replace(/,\s+(?:mein|me|lo|ka|ke|ki)\b/gi, ', ');

  let presentCount: number | null = null;
  const m = PRESENT_BEFORE_RE.exec(text) ?? PRESENT_AFTER_RE.exec(text);
  if (m) {
    presentCount = wordToNumber(m[1]);
    text = `${text.slice(0, m.index)} , ${text.slice(m.index + m[0].length)}`;
  }

  const segments = text
    .split(/[,;:\n|]+|\.(?=\s|$)/)
    .map((s) => s.replace(LEAD_FILLER_RE, '').trim())
    .filter((s) => s.replace(/[^a-z0-9]/gi, '').length > 0);

  let topic = '';
  const noteParts: string[] = [];
  if (segments.length > 0) {
    let first = segments[0];
    let suffix = '';
    const done = COMPLETION_RE.exec(first);
    const started = done ? null : STARTED_RE.exec(first);
    const taught = done || started ? null : TAUGHT_RE.exec(first);
    const hit = done ?? started ?? taught;
    if (hit) {
      const tail = first.slice(hit.index + hit[0].length);
      const head = first.slice(0, hit.index);
      const hasWords = (s: string): boolean => s.replace(HEAD_FILLER_RE, ' ').replace(/[^a-z0-9]/gi, '').length > 0;
      if (!hasWords(head) && hasWords(tail)) {
        // English word order puts the topic after the verb: "I taught fractions", "Completed
        // chapter 4". The topic used to be lost here and "I" was written instead (SF-44).
        first = tail.replace(LEAD_FILLER_RE, '');
      } else {
        if (tail.replace(/[^a-z0-9]/gi, '').length > 0) noteParts.push(tail);
        first = head;
      }
      suffix = done ? ' - completed' : started ? ' - started' : '';
    }
    topic = tidy(first.replace(/\s+(?:today|aaj|ivala|ivvala|eeroju)\s*$/i, ''));
    if (topic && suffix) topic += suffix;
    noteParts.push(...segments.slice(1));
  }

  return {
    period: period.value,
    topic,
    notes: noteParts.map(tidy).filter(Boolean).join('; '),
    presentCount,
  };
}
```
- **Complexity:** O(compile(P) + n) per call → O(n) per call (compile once at load). Gain is microseconds per command — real but small.
- **Risks:** None; identical patterns and flags, both stateless (`i` only).

### `escapeRegExp` — src/agent/localParser.ts:492
- **What:** Escapes regex metacharacters.
- **How:** One standard replace.
- **Cost:** O(n).
- **Verdict:** KEEP

### `addCommandNameTokens` — src/agent/localParser.ts:501
- **What:** For add-student commands, protects every transcript word (except numbers after roll/number/no) from number-word conversion.
- **How:** Copies nameTokens Set, splits transcript, adds words whose predecessor is not roll/number/no.
- **Cost:** O(n) time/space.
- **Verdict:** KEEP

### `titleCaseWord` — src/agent/localParser.ts:511
- **What:** Capitalises one word.
- **How:** Slice + case methods.
- **Cost:** O(w).
- **Verdict:** KEEP

### `titleCaseText` — src/agent/localParser.ts:515
- **What:** Title-cases a phrase.
- **How:** Split on whitespace, map `titleCaseWord`, join.
- **Cost:** O(n).
- **Verdict:** KEEP

### `extractAddStudent` — src/agent/localParser.ts:519
- **What:** Pulls name, roll and phone from one add-student segment.
- **How:** Phone regex (Indian 10-digit with spaces), roll regex, strip trigger/filler words, title-case remainder; fallbacks for roll-only.
- **Cost:** O(n); regex literals, compiled once per site by the engine.
- **Verdict:** KEEP

### `extractUpdateStudent` — src/agent/localParser.ts:556
- **What:** Pulls name/roll/phone from a phone-update segment.
- **How:** Same shape as `extractAddStudent` with update-specific filler list.
- **Cost:** O(n).
- **Verdict:** KEEP

### `extractRemoveStudent` — src/agent/localParser.ts:594
- **What:** Pulls the student (roster name or roll) to remove from a segment.
- **How:** Roll regex; then loops the roster building one `new RegExp('\\b'+escaped+'\\b','i')` per name until a hit (roster-order precedence); else strips filler and title-cases the remainder.
- **Cost:** O(R·n) with a regex compiled per roster name in a loop — the flagged pattern, but ≤60 compiles once per (rare) remove command; negligible at this scale, and a combined alternation would change roster-order precedence to text-order. Not worth it.
- **Verdict:** KEEP

### `applySelfCorrection` — src/agent/localParser.ts:651
- **What:** Rewrites "… 18 — sorry, 16" so only the corrected number remains.
- **How:** Single exec of module-level SELF_CORRECTION_RE, slice-and-splice.
- **Cost:** O(n) typical; pattern compiled once.
- **Verdict:** KEEP

### `parseLocal` — src/agent/localParser.ts:659
- **What:** Entry point: one transcript in, one ParsedIntent out (add/remove/update student, marks, diary, or admin).
- **How:** Romanize + self-correct; detect language/day; canonicalize; extract class/period/test/subject; mode flags via regexes (incl. a per-roster-name regex loop for `namesRosterStudent`, gated behind a remove verb); dispatches to the sub-parsers.
- **Cost:** O(n) overall plus sub-parser costs; the roster regex loop is ≤60 compiles and only runs when a remove verb is present. Fine once per command.
- **Verdict:** KEEP

### `wordToNumber` — src/agent/normalize.ts:55
- **What:** Digits string or number word (3 languages) → number.
- **How:** Digit regex test, then NUMBER_WORDS dictionary lookup.
- **Cost:** O(w).
- **Verdict:** KEEP

### `phraseRegex` — src/agent/normalize.ts:61
- **What:** Builds a word-boundary alternation regex from phrase lists (longest first).
- **How:** Sort by length, escape, `\s+` for gaps, join with `|`.
- **Cost:** O(P log P) — runs only at module load for four constant regexes.
- **Verdict:** KEEP

### `canonicalize` — src/agent/normalize.ts:91
- **What:** Lowercases, maps regional phrases to canonical keywords (absent/present/mdm/sms), converts number words to digits while protecting name words.
- **How:** ~15 chained regex replaces (all module-level or literal), then a split-on-words loop over the parts array that resolves "do", composes tens+units, and substitutes NUMBER_WORDS.
- **Cost:** O(n · passes) over ≤200 chars; single linear loop for number conversion. Fine.
- **Verdict:** KEEP

### `detectSpokenDay` — src/agent/normalize.ts:150
- **What:** Detects "yesterday / parso / kal / repu" style day references.
- **How:** Romanize, then test 4 module-level regexes in priority order.
- **Cost:** O(n); romanize is a no-op pass-through for Roman text.
- **Verdict:** KEEP

### `tokenize` — src/agent/normalize.ts:163
- **What:** Canonical text → tokens (num with optional outOf, word, sep).
- **How:** One `matchAll` over module-level TOKEN_RE with alternation groups.
- **Cost:** O(n) single pass.
- **Verdict:** KEEP

### `extractClass` — src/agent/normalize.ts:188
- **What:** Pulls "Class 6A" / "6A" out of text, returning label and remainder.
- **How:** Three literal regexes tried in order; splices " , " where the match was.
- **Cost:** O(n) per pattern; literals cached by the engine.
- **Verdict:** KEEP

### `extractPeriod` — src/agent/normalize.ts:205
- **What:** Pulls "period 3" / "3rd period" / "teesra period" out of text.
- **How:** Builds two regexes per call with `new RegExp` embedding `NUMBER_WORD_PATTERN` (~230-word alternation) and `ORDINAL_PATTERN`, then execs; splices remainder.
- **Cost:** O(n) matching, but two large-alternation regexes recompiled on every call — and it is called at least twice per command (`parseLocal` and again inside `parseDiary`).
- **Verdict:** MINOR
- **Better approach:** Both patterns are fully static; hoist to module scope (declare after `ORDINAL_PATTERN`). Same behavior: `i` flag only, no `g`, so the objects are stateless.

```ts
const PERIOD_AFTER_RE = new RegExp(`\\bperiod\\s*(?:number|no\\.?)?\\s*(\\d{1,2}|${NUMBER_WORD_PATTERN})\\b`, 'i');
const PERIOD_BEFORE_RE = new RegExp(`\\b(?:(\\d)(?:st|nd|rd|th)?|(${ORDINAL_PATTERN}))\\s+period\\b`, 'i');

/** Pulls "Period 3" / "3rd period" / "teesra period" out of the text (any case). */
export function extractPeriod(text: string): Extraction<number> {
  const a = PERIOD_AFTER_RE.exec(text);
  if (a) {
    const n = wordToNumber(a[1]);
    if (n !== null && n >= 1 && n <= 12) {
      return { value: n, rest: `${text.slice(0, a.index)} , ${text.slice(a.index + a[0].length)}` };
    }
  }
  const b = PERIOD_BEFORE_RE.exec(text);
  if (b) {
    const n = b[1] !== undefined ? Number(b[1]) : ORDINALS[b[2].toLowerCase()];
    return { value: n, rest: `${text.slice(0, b.index)} , ${text.slice(b.index + b[0].length)}` };
  }
  return { value: null, rest: text };
}
```
- **Complexity:** O(compile(P) + n) per call → O(n) per call; compile once at load. Small absolute gain (tens of µs per command).
- **Risks:** None; identical patterns and flags.

### `extractTest` — src/agent/normalize.ts:224
- **What:** Pulls "Unit Test 2" / "UT2" / "FA1" / "SA 2".
- **How:** Three [regex, builder] pairs tried in order; splices remainder. The pattern array is rebuilt per call but holds only regex literals (engine-cached) — trivial.
- **Cost:** O(n).
- **Verdict:** KEEP

### `nativeScript` — src/agent/translit.ts:18
- **What:** Says whether text contains Devanagari or Telugu script.
- **How:** Two character-class regex tests.
- **Cost:** O(n).
- **Verdict:** KEEP

### `romanizeWord` — src/agent/translit.ts:81
- **What:** Converts one native-script word to a romanised spelling (syllable model, Hindi schwa deletion, aa/nasal rules).
- **How:** Spread to NFC chars; one pass building Syllable records from consonant/matra/virama/mark tables; right-to-left inherent-a deletion pass; final assembly pass with vowel-length and nasal adjustments.
- **Cost:** O(n) time/space per word (three linear passes).
- **Verdict:** KEEP

### `romanize` — src/agent/translit.ts:195
- **What:** Converts all Devanagari/Telugu runs in a text to Roman letters; pure pass-through when no native script.
- **How:** `nativeScript` early-out; NFC; native-digit and danda replaces; two replace passes over script-run character classes calling `convert` (number tables → ALIASES → `romanizeWord`); whitespace tidy.
- **Cost:** O(n) with a handful of linear passes; the early-out makes repeat calls on Roman text (parseLocal, then detectCommand/detectSpokenDay) effectively free.
- **Verdict:** KEEP

### `levenshtein` — src/agent/fuzzy.ts:7
- **What:** Edit distance between two strings.
- **How:** Classic two-row DP with equality/empty short-circuits.
- **Cost:** O(m·n) time, O(n) space — on name-length strings (≤ ~15 chars), ~200 cells. Standard and right.
- **Verdict:** KEEP

### `normName` — src/agent/fuzzy.ts:23
- **What:** Lowercase, strip non-letters, collapse spaces.
- **How:** Three chained replaces.
- **Cost:** O(n).
- **Verdict:** KEEP

### `phoneticKey` — src/agent/fuzzy.ts:32
- **What:** Light Indian-English phonetic key so "Seeta" ≈ "Sita", "Laxmi" ≈ "Lakshmi".
- **How:** `normName` then 11 chained regex replaces, each allocating an intermediate string.
- **Cost:** O(n) per call, but recomputed for the same strings constantly: `similarity` calls it twice, and `segmentNames` calls `similarity` up to positions × 3 lengths × roster × roster-token times per command — the same ≤60 roster names get re-keyed dozens of times per command (thousands of redundant regex passes; worst case low-ms on a budget phone).
- **Verdict:** MINOR
- **Better approach:** Memoize in a module-level Map. Inputs are a small closed set (roster names + one sentence's words), the function is pure, and a size cap bounds memory. Output is bit-identical.

```ts
const PHONETIC_CACHE = new Map<string, string>();

/** Collapses the spelling variations that speech-to-text produces for Indian names. */
export function phoneticKey(s: string): string {
  const hit = PHONETIC_CACHE.get(s);
  if (hit !== undefined) return hit;
  const key = normName(s)
    .replace(/x/g, 'ks')
    .replace(/ph/g, 'f')
    .replace(/([bdgjkt])h/g, '$1')
    .replace(/sh/g, 's')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/ee|ii|ea|ie/g, 'i')
    .replace(/oo|uu|ou/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/y\b/g, 'i')
    .replace(/([a-z])\1+/g, '$1');
  if (PHONETIC_CACHE.size >= 4096) PHONETIC_CACHE.clear();
  PHONETIC_CACHE.set(s, key);
  return key;
}
```
- **Complexity:** O(n) with ~12 regex passes per call → O(1) amortized for repeated strings (roster names, which dominate). Constant-factor win only; cuts most of the fuzzy path's regex work.
- **Risks:** Minimal — pure function, identical output; cache growth bounded by the 4096-entry reset.

### `ratio` — src/agent/fuzzy.ts:47
- **What:** Normalized similarity 1 − dist/maxLen.
- **How:** One levenshtein call.
- **Cost:** O(m·n).
- **Verdict:** KEEP

### `similarity` — src/agent/fuzzy.ts:54
- **What:** 0..1 similarity, best of raw and phonetic spellings.
- **How:** normName both, equality short-circuit, max of two `ratio`s (raw and phonetic keys).
- **Cost:** 2 Levenshteins + 2 phonetic keys per call; fine per call, volume handled by the phoneticKey memo above.
- **Verdict:** KEEP

### `scoreName` — src/agent/fuzzy.ts:62
- **What:** Scores a spoken name (1+ words) against one full roster name.
- **How:** Single word: best similarity vs each roster token (surnames ×0.97). Multi-word: weakest best-per-word match ×0.98 vs whole-string similarity.
- **Cost:** O(st·ft) similarity calls, st/ft ≤ ~3 each. Fine.
- **Verdict:** KEEP

### `rosterKey` — src/agent/fuzzy.ts:95
- **What:** Stable "name#roll" identity key.
- **How:** normName + template string.
- **Cost:** O(n).
- **Verdict:** KEEP

### `matchName` — src/agent/fuzzy.ts:115
- **What:** Resolves one spoken name against the roster: resolved / ambiguous / suggestion / unknown.
- **How:** Score all entries, sort desc (rowIndex tiebreak), threshold at ACCEPT=0.72, tie window 0.06, SUGGEST=0.5 top-3; exactness via token containment.
- **Cost:** O(R) scoreName calls + O(R log R) sort over ≤60 entries. Expected per-command fuzzy work.
- **Verdict:** KEEP

### `bestScore` — src/agent/fuzzy.ts:133
- **What:** Best scoreName of a candidate over all roster names.
- **How:** Linear max loop.
- **Cost:** O(R) scoreName calls.
- **Verdict:** KEEP

### `bestFirstNameScore` — src/agent/fuzzy.ts:145
- **What:** Best similarity of a word against roster first names only.
- **How:** Linear loop; recomputes `normName(name).split(' ')[0]` per entry per call — tiny strings, fine at ≤60 names.
- **Cost:** O(R) similarity calls plus O(R·n) renormalisation; negligible.
- **Verdict:** KEEP

### `segmentNames` — src/agent/fuzzy.ts:154
- **What:** Splits a run of spoken name words into individual student names using the roster; unknown pieces collapse the run into one unmatched name.
- **How:** Greedy longest-match (window ≤3, duplicate words forced to length 1): per position tries the longest candidate first with `bestScore` ≥0.8 (multi-word) or `bestFirstNameScore` ≥0.72 (single word); unmatched words buffer into an "unknown" group; any unknown alongside >1 matched name makes the whole run one name.
- **Cost:** O(T × 3 × R) scoreName/similarity calls — ~1–2k similarity calls worst case per long run; this is the expected roster fuzzy matching at this scale (low-ms), no quadratic blowup. The phoneticKey memo above absorbs most of its constant factor.
- **Verdict:** KEEP

### `assessSignal` — src/agent/noise.ts:33
- **What:** Noise gate: rejects a mic transcript for low SNR, garble markers, or low engine confidence.
- **How:** SNR threshold check, `match` against module-level GARBLE_MARKERS (reject at ≥2 hits), confidence threshold; builds a detail string.
- **Cost:** O(n) single regex scan; `String.match` with a `g` regex has no lastIndex pitfalls.
- **Verdict:** KEEP

---

| Function | Current approach | Verdict | Suggested approach | Expected gain |
|---|---|---|---|---|
| `detectLanguage` | Marker-word counting over split text | KEEP | — | — |
| `detectCommand` | Normalize + 3 precompiled anchored regexes | KEEP | — | — |
| `detectSubject` | Word-set lookup vs subject lists | KEEP | — | — |
| `NameBuffer` | Grouped word buffer, flatMap segmentNames | KEEP | — | — |
| `nextSignificant` | Linear scan skipping sep/stop | KEEP | — | — |
| `pushUnique` | includes-based dedupe | KEEP | — | — |
| `parseAdmin` | One-pass keyword state machine | KEEP | — | — |
| `parseMarks` | One-pass name/value pairing | KEEP | — | — |
| `tidy` | Two regex trims + capitalise | KEEP | — | — |
| `parseDiary` | Segments + verb classification; 2 large regexes built per call | MINOR | Hoist the two present-count regexes to module scope | Removes per-call compile of ~2 KB alternations (µs/command) |
| `escapeRegExp` | Standard escape replace | KEEP | — | — |
| `addCommandNameTokens` | Set of transcript words minus roll-adjacent | KEEP | — | — |
| `titleCaseWord` | Slice + case | KEEP | — | — |
| `titleCaseText` | Split/map/join | KEEP | — | — |
| `extractAddStudent` | Phone/roll regexes + filler strip | KEEP | — | — |
| `extractUpdateStudent` | Phone/roll regexes + filler strip | KEEP | — | — |
| `extractRemoveStudent` | Per-roster-name regex loop (roster-order precedence) | KEEP | — | — |
| `applySelfCorrection` | One precompiled regex exec + splice | KEEP | — | — |
| `parseLocal` | Orchestrator: normalize, mode detection, dispatch | KEEP | — | — |
| `wordToNumber` | Digit test + dictionary | KEEP | — | — |
| `phraseRegex` | Alternation builder at module load | KEEP | — | — |
| `canonicalize` | Chained precompiled replaces + one parts loop | KEEP | — | — |
| `detectSpokenDay` | 4 precompiled regex tests | KEEP | — | — |
| `tokenize` | Single matchAll pass | KEEP | — | — |
| `extractClass` | 3 literal regexes in priority order | KEEP | — | — |
| `extractPeriod` | 2 large-alternation regexes built per call | MINOR | Hoist both regexes to module scope | No per-call compile; called ≥2× per command (tens of µs) |
| `extractTest` | 3 literal regexes + builders | KEEP | — | — |
| `nativeScript` | 2 char-class regex tests | KEEP | — | — |
| `romanizeWord` | Linear syllable build + 2 adjustment passes | KEEP | — | — |
| `romanize` | Early-out + linear script-run replaces | KEEP | — | — |
| `levenshtein` | Two-row DP | KEEP | — | — |
| `normName` | 3 chained replaces | KEEP | — | — |
| `phoneticKey` | 12 chained regex replaces, recomputed per call | MINOR | Memoize results in a capped module-level Map | O(1) amortized for repeated roster names; cuts most fuzzy-path regex work (~ms worst case per command) |
| `ratio` | 1 − dist/maxLen | KEEP | — | — |
| `similarity` | Max of raw and phonetic ratios | KEEP | — | — |
| `scoreName` | Token-pair best/weakest scoring | KEEP | — | — |
| `rosterKey` | normName + concat | KEEP | — | — |
| `matchName` | Score roster, sort, threshold/tie logic | KEEP | — | — |
| `bestScore` | Linear max over roster | KEEP | — | — |
| `bestFirstNameScore` | Linear max over roster first names | KEEP | — | — |
| `segmentNames` | Greedy longest-match (≤3-word window) vs roster | KEEP | — | — |
| `assessSignal` | SNR + garble regex + confidence checks | KEEP | — | — |
## src/agent: pipeline · turn · followUp · multiClass · query · verify · voiceReply · sms · geminiParser · groqParser · schema · index · types

### `buildParserContext` — src/agent/pipeline.ts:61
- **What:** Builds the local-parser context (roster names, name tokens, subject hints) from the workbook and schema.
- **How:** For attendance+marks tabs, finds the sheet, calls `buildRoster`, collects names in a `Set`; tokenizes names via `normName`; derives subject hints from `subjectColumns` via `normHeader`.
- **Cost:** O(students + columns) time/space; two linear `find`s over ≤6 sheets; runs once per command.
- **Verdict:** KEEP

### `runPipeline` — src/agent/pipeline.ts:82
- **What:** The full parse pipeline for one transcript: noise gate, control words, local query, schema inspection, Gemini → Groq → on-device parse, transcript verification, staging decision.
- **How:** Sequential short-circuits (`assessSignal`, `detectCommand`, `detectRegisterQuery`); cached `inspectWorkbook`; `parseWithdrawal` fast-path; a shared deadline (`within` closure using `Promise.race` + timer) wraps each provider call; on AI failure falls back to `parseLocalTurn`; AI answers checked with `checkAgainstTranscript`; trace steps pushed throughout.
- **Cost:** Local work is O(students + transcript); dominated by at most one Gemini chain and one Groq call, tried sequentially only on failure (fallback by design, not redundant). `parseWithdrawal` can run a second time inside `parseLocalTurn` on the local-fallback path, but that is regex work on one sentence — negligible.
- **Verdict:** KEEP

### `describeTurn` — src/agent/pipeline.ts:240
- **What:** One-line trace description of a parsed turn.
- **How:** Ternaries over intent fields; delegates to `describeIntent`.
- **Cost:** O(intent size); trivial.
- **Verdict:** KEEP

### `describeIntent` — src/agent/pipeline.ts:246
- **What:** Human-readable summary of an intent's parts for the trace.
- **How:** Pushes strings per populated field; one `Set` over edit ops.
- **Cost:** O(fields); trivial.
- **Verdict:** KEEP

### `describePlan` — src/agent/pipeline.ts:266
- **What:** Derives trace steps 4–5 (route/validate/stage) from a plan.
- **How:** Counts warnings/ambiguities, formats three `TraceStep` objects.
- **Cost:** O(warnings); trivial.
- **Verdict:** KEEP

### `hasChanges` — src/agent/turn.ts:63
- **What:** Whether a plan contains anything worth showing.
- **How:** Boolean OR over plan list lengths.
- **Cost:** O(1).
- **Verdict:** KEEP

### `pendingInScope` — src/agent/turn.ts:75
- **What:** Returns the pending edit only if it matches the on-screen class and date.
- **How:** Two field comparisons.
- **Cost:** O(1).
- **Verdict:** KEEP

### `answerOpenQuestion` — src/agent/turn.ts:84
- **What:** Applies a short spoken reply to the preview's open question.
- **How:** Tries `answerValueQuestion` + `applyRevision` for value questions, else `resolveSpokenReply` + `applyFix`.
- **Cost:** O(options × name scoring); tiny.
- **Verdict:** KEEP

### `buildTurnContext` — src/agent/turn.ts:93
- **What:** Builds the compact conversation context sent to the AI parsers.
- **How:** `toISODate`, `summarizePending`, `openQuestionText` on the pending plan.
- **Cost:** O(summary lines, capped at 14).
- **Verdict:** KEEP

### `runTurn` — src/agent/turn.ts:102
- **What:** One conversational turn: answers open questions locally, runs the pipeline, and merges/corrects/stages the result.
- **How:** Builds pending plan once (`buildPlan`); `stage` closure rebuilds the plan for the updated staged state; routes pipeline outcomes to `TurnOutcome` variants; `mergeIntent`/`applyRevision`/`reviseTargets` for follow-ups; fresh staged state otherwise.
- **Cost:** At most two `buildPlan` calls (pending + staged), each O(rows) over a few-hundred-row workbook; one network-bound `runPipeline`. Both plans are needed (before/after states), so no redundancy.
- **Verdict:** KEEP

### `nextStaged` — src/agent/turn.ts:226
- **What:** The pending preview after a turn.
- **How:** Switch on outcome kind.
- **Cost:** O(1).
- **Verdict:** KEEP

### `listNames` — src/agent/followUp.ts:19
- **What:** Joins up to 8 names with an "and N more" tail.
- **How:** `slice`/`join`.
- **Cost:** O(n), n ≤ 60.
- **Verdict:** KEEP

### `summarizePending` — src/agent/followUp.ts:24
- **What:** The pending edit as ≤14 plain lines for parser context.
- **How:** Appends a line per populated intent/plan field; caps with `slice`.
- **Cost:** O(intent size), capped.
- **Verdict:** KEEP

### `openQuestionText` — src/agent/followUp.ts:50
- **What:** The open question plus options, or null.
- **How:** Formats `staged.question` or the first plan ambiguity.
- **Cost:** O(options); trivial.
- **Verdict:** KEEP

### `sameSpokenStudent` — src/agent/followUp.ts:61
- **What:** Whether two spoken names refer to the same child (one may add a surname).
- **How:** Token-subset check after `normName`.
- **Cost:** O(w²) on ≤4-word names; trivial.
- **Verdict:** KEEP

### `kindOf` — src/agent/followUp.ts:70
- **What:** Classifies an intent as marks/diary/admin/roster/none.
- **How:** Field checks in priority order.
- **Cost:** O(1).
- **Verdict:** KEEP

### `mergeIntent` — src/agent/followUp.ts:85
- **What:** Folds an add/correct follow-up into the pending intent without dropping anything unspoken.
- **How:** Kind-compatibility gate; `without`/`union` closures dedupe via `sameSpokenStudent`; withdrawals removed first; marks merged entry-by-entry (`findIndex` per delta entry); diary/SMS/roster lists concatenated; unverified lines unioned.
- **Cost:** O(n·m) pairwise name comparisons with n,m ≤ ~60; copies lists (O(n) space). Runs once per follow-up. Fine at scale.
- **Verdict:** KEEP

### `reviseTargets` — src/agent/followUp.ts:178
- **What:** Lists every pending number "make that 16" could replace.
- **How:** Collects mark entries, counts, diary count, numeric setCell edits into labelled targets.
- **Cost:** O(entries + edits).
- **Verdict:** KEEP

### `applyRevision` — src/agent/followUp.ts:192
- **What:** Applies a chosen revision target to the intent immutably.
- **How:** Splits the target id, maps the matching entry/field.
- **Cost:** O(entries).
- **Verdict:** KEEP

### `valueQuestion` — src/agent/followUp.ts:204
- **What:** Builds the "Change which one to N?" question.
- **How:** Maps targets to options.
- **Cost:** O(targets).
- **Verdict:** KEEP

### `answerValueQuestion` — src/agent/followUp.ts:227
- **What:** Matches a short reply to one option of a value question.
- **How:** Hint regexes per option id; fuzzy `scoreName` ranking for mark/cell options with a 0.8/0.12 margin; ordinal words last.
- **Cost:** O(options × scoreName); options ≤ handful.
- **Verdict:** KEEP

### `pendingNames` — src/agent/followUp.ts:250
- **What:** Every student named in the pending preview.
- **How:** Concatenates four lists.
- **Cost:** O(n).
- **Verdict:** KEEP

### `findPending` — src/agent/followUp.ts:255
- **What:** Maps spoken words to the pending name they stand for.
- **How:** For each pending name, checks every spoken word matches some token (exact or `scoreName` ≥ 0.85).
- **Cost:** O(names × spokenWords × tokens × Levenshtein) on ≤4-word inputs; trivial.
- **Verdict:** KEEP

### `parseWithdrawal` — src/agent/followUp.ts:287
- **What:** Reads "Sita nahi, Pooja" against the pending preview: withdraws Sita, puts Pooja in her place.
- **How:** Romanize + strip; up to 2 lead variants × 4 swap regexes; `findPending` validates the withdrawn name; `parseLocal` on the remainder; bare-name path copies the withdrawn student's role (absent/present/SMS/mark).
- **Cost:** ≤8 regex matches; `parseLocal` only on a confirmed match; one-sentence input. O(patterns × names).
- **Verdict:** KEEP

### `parseLocalTurn` — src/agent/followUp.ts:322
- **What:** On-device reading of a follow-up when no AI answered.
- **How:** `parseWithdrawal` first; correction-lead + bare-number regexes for `reviseValue`; correction/add cue words route to `parseLocal` on the stripped text; falls through to a plain `parseLocal`.
- **Cost:** Up to 3 `parseLocal` calls on one sentence (correction path, add path, fallback) — all local regex work, microseconds. O(transcript).
- **Verdict:** KEEP

### `labelPattern` — src/agent/multiClass.ts:14
- **What:** Regex for one class label ("6A", "class 6-A").
- **How:** Parses the label, builds a `RegExp`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `splitByClass` — src/agent/multiClass.ts:24
- **What:** Splits a two-class command into one segment per class.
- **How:** `matchAll` per label over the romanized transcript; sorts hits; slices segments; merges repeats via a `Map`; empty-bodied segments borrow text from a donor segment (with a duplicated `findIndex` on a ≤6-element array).
- **Cost:** O(labels × transcript) regex scans plus O(segments²)-ish donor lookup — all on one sentence and ≤ a few classes. The double `findIndex` is redundant but immeasurable at this size.
- **Verdict:** KEEP

### `pad` — src/agent/query.ts:26
- **What:** Zero-pads a number to two digits.
- **How:** `String.padStart`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `detectRegisterQuery` — src/agent/query.ts:29
- **What:** Recognises "Who was absent yesterday?" (English/Hinglish/Tenglish) as a read-only query.
- **How:** Romanize + lowercase; one combined question regex; ISO/DMY date regexes; relative-day regexes; empty day when none said.
- **Cost:** O(transcript) regex passes; trivial.
- **Verdict:** KEEP

### `resolveQueryDate` — src/agent/query.ts:44
- **What:** Turns "yesterday" or an ISO day into a calendar date.
- **How:** `Date` arithmetic via `shift` closure; validates explicit dates by round-tripping `toISODate`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `answerRegisterQuery` — src/agent/query.ts:66
- **What:** Answers an absentee query from local attendance history.
- **How:** Resolves the day, indexes `history[iso]`, filters `Object.values`/`entries` for Present/Absent counts and names, formats title/text.
- **Cost:** Three O(students) scans over one day's record (≤60 entries); no network.
- **Verdict:** KEEP

### `plain` — src/agent/verify.ts:24
- **What:** Normalizes text for comparison (number words → digits, native → Roman, lowercase).
- **How:** `canonicalize(romanize(text))`.
- **Cost:** O(text).
- **Verdict:** KEEP

### `checkAgainstTranscript` — src/agent/verify.ts:37
- **What:** Lists every part of an AI answer not traceable to the transcript (or pending-preview context), so the planner demands a deliberate yes.
- **How:** Normalizes said/context words; `Set` of spoken numbers; digit run for phones; `heardIn` closure does exact or `similarity ≥ 0.75` fuzzy match per token; checks names, counts, marks, removals/adds (cue-word regexes), updates and each register edit.
- **Cost:** O(answerNames × nameTokens × saidWords × Levenshtein) — worst case ~60 names × 2 tokens × ~15 words of short-string edit distance, well under a millisecond. Runs once per AI answer.
- **Verdict:** KEEP

### `clean` — src/agent/voiceReply.ts:24
- **What:** Strips filler words from a spoken reply.
- **How:** `normName`, split, `Set` filter, join.
- **Cost:** O(words).
- **Verdict:** KEEP

### `resolveSpokenReply` — src/agent/voiceReply.ts:32
- **What:** Turns a short reply into a fix for the first open name ambiguity.
- **How:** Skip regex; fuzzy `scoreName` over candidates with 0.8/0.12 margin; ordinal regexes with helper-verb stripping.
- **Cost:** O(candidates × scoreName); candidates ≤ handful.
- **Verdict:** KEEP

### `composeSms` — src/agent/sms.ts:19
- **What:** Drafts the parent SMS in Hindi, Telugu or English for absence/marks/general.
- **How:** Nested switch over kind and language returning template literals.
- **Cost:** O(1).
- **Verdict:** KEEP

### `GEMINI.url` — src/agent/geminiParser.ts:14
- **What:** Builds the Gemini endpoint URL for a model.
- **How:** Template literal with `encodeURIComponent`.
- **Cost:** O(1). (Rest of `GEMINI`, `GeminiHttpError`, `GeminiTimeout` are constant data / bare constructors — no logic.)
- **Verdict:** KEEP

### `sleep` — src/agent/geminiParser.ts:61
- **What:** Promise-based delay.
- **How:** `setTimeout` in a Promise.
- **Cost:** O(1).
- **Verdict:** KEEP

### `parseWithGemini` — src/agent/geminiParser.ts:79
- **What:** Asks Gemini with model fallback: retries one 5xx, hands 429/404/5xx/timeout to the next model, fails fast on key/schema errors.
- **How:** Loop over [preferred, 3 fallbacks] × ≤2 attempts under an 18 s shared budget; `noThinkingConfig` module `Set` remembers models that reject the thinking setting; collects per-model failure strings for the final error.
- **Cost:** Up to ~8 network attempts worst case, but only on failures and strictly inside the budget — each extra call is the point of the fallback, not redundant. Success path is exactly one request. Local work O(1).
- **Verdict:** KEEP

### `callGemini` — src/agent/geminiParser.ts:118
- **What:** One Gemini `generateContent` request, validated into a `ParsedIntent`.
- **How:** `AbortController` timeout; `fetch` with system prompt from `buildSystemPrompt`; status-specific error mapping (reads error JSON body); joins candidate parts; strips an optional ```json fence; `JSON.parse` then `coerceIntent`.
- **Cost:** One network call; `buildSystemPrompt` re-stringifies the schema (~few KB) per attempt — microseconds, dwarfed by the request. O(response size).
- **Verdict:** KEEP

### `userMessage` — src/agent/groqParser.ts:165
- **What:** Wraps the transcript as the user message.
- **How:** Template literal.
- **Cost:** O(1).
- **Verdict:** KEEP

### `contextLines` — src/agent/groqParser.ts:169
- **What:** Context + follow-up rules for the system prompt.
- **How:** Static string array with pending/question interpolation.
- **Cost:** O(pending lines, capped at 14).
- **Verdict:** KEEP

### `buildSystemPrompt` — src/agent/groqParser.ts:189
- **What:** Builds the full system prompt: workbook tabs, rules, context, JSON schema.
- **How:** Maps sheets to compact tab descriptors; `JSON.stringify` of tabs and of `INTENT_JSON_SCHEMA`; joins string array.
- **Cost:** O(schema size) stringify (~few KB), recomputed per provider attempt — negligible beside the network call it precedes.
- **Verdict:** KEEP

### `fail` / `asObject` / `asStringArray` / `asCount` / `asBool` / `asText` / `asNullableText` — src/agent/groqParser.ts:233–262
- **What:** Validation primitives that throw `IntentSchemaError` on contract deviations.
- **How:** Type/range checks; `asStringArray` trims and drops empties.
- **Cost:** O(1) or O(array); trivial.
- **Verdict:** KEEP

### `coerceIntent` — src/agent/groqParser.ts:265
- **What:** Strictly validates the model's JSON into a `ParsedIntent`; throws on any deviation.
- **How:** Field-by-field validation via the helpers; marks values coerced to number/"AB"; roster arrays filtered; turn/query enums checked; edits validated per-op with incomplete ones skipped into `missing` and turned into a clarify question or `unparsed` notes.
- **Cost:** Single O(answer size) pass; no network, no re-stringify.
- **Verdict:** KEEP

### `parseWithGroq` — src/agent/groqParser.ts:432
- **What:** One Groq chat-completions request in JSON Object Mode, validated by `coerceIntent`.
- **How:** `AbortController` 12 s timeout; `fetch`; status-mapped errors; `JSON.parse` of `choices[0].message.content`; error normalization (schema/timeout/network).
- **Cost:** Exactly one network call per invocation; local work O(response).
- **Verdict:** KEEP

### `normHeader` — src/agent/schema.ts:66
- **What:** Normalizes a column header, translating Hindi/Telugu header words to English first.
- **How:** Native-script guard regex, then 13 replace passes, lowercase, non-alnum → `_`.
- **Cost:** O(header length × patterns) only when native script present; called repeatedly from `find` (≤13 patterns × ≤columns per sheet) but the enclosing `inspectWorkbook` result is cached per workbook, so total work is a few hundred short regex ops once per workbook object. Not worth restructuring.
- **Verdict:** KEEP

### `find` — src/agent/schema.ts:75
- **What:** First column whose normalized header matches a pattern (optionally excluding another).
- **How:** `Array.find` + `normHeader` per candidate.
- **Cost:** O(columns) per call; see `normHeader` note.
- **Verdict:** KEEP

### `inspectSheet` — src/agent/schema.ts:85
- **What:** Classifies one tab's role and semantic columns.
- **How:** 13 `find` calls; role decision ladder (mdm → diary → marks → attendance by columns, then by tab name); `subjectColumns` filter for marks tabs.
- **Cost:** O(columns × patterns) ≈ 130 normHeader calls per sheet; cached via `inspectWorkbook` for the hot path.
- **Verdict:** KEEP

### `monthInTabName` — src/agent/schema.ts:120
- **What:** The month a tab name mentions, or null.
- **How:** Tokenizes `normHeader(name)`, matches against 12 month names with 3-letter prefixes and a "sept" special case.
- **Cost:** O(tokens × 12); trivial.
- **Verdict:** KEEP

### `inspectWorkbook` — src/agent/schema.ts:145
- **What:** Full workbook schema with per-role tab choice (current month's tab wins).
- **How:** WeakMap cache keyed on the workbook object + month (already done); maps sheets through `inspectSheet`; `first` closure picks the best tab per role via stable sort on a 3-level rank.
- **Cost:** O(sheets × columns) on cache miss, O(1) on hit; sort over ≤6 sheets.
- **Verdict:** KEEP

### `coreColumns` — src/agent/schema.ts:174
- **What:** Columns a tab's role depends on, which the store refuses to delete/rename.
- **How:** Fresh `inspectSheet` (uncached — fine: called only when validating a structural edit), collects the mapped columns plus `Student_ID`.
- **Cost:** O(columns × patterns) per call, once per structural edit.
- **Verdict:** KEEP

### `detectClassLabel` — src/agent/schema.ts:193
- **What:** Best-effort class label for an uploaded workbook (Class column value, else file name).
- **How:** Scans sheets for a class-like column, returns the first non-empty row value; falls back to a filename regex.
- **Cost:** Worst case O(sheets × rows) ≈ a few hundred cells, with early return; runs once per upload.
- **Verdict:** KEEP

### src/agent/index.ts
- No functions — re-exports only.

### `emptyIntent` — src/agent/types.ts:148
- **What:** A fresh all-empty `ParsedIntent`.
- **How:** Object literal.
- **Cost:** O(1).
- **Verdict:** KEEP

### `isEmptyIntent` — src/agent/types.ts:170
- **What:** Whether an intent carries no change at all.
- **How:** Conjunction of emptiness checks over every change field.
- **Cost:** O(1).
- **Verdict:** KEEP

(Everything else in these files — `AI_BUDGET_MS`, `GEMINI` data fields, `INTENT_JSON_SCHEMA`, regex constants, `ORDINALS`, `FILLER`, `NATIVE_HEADER_WORDS`, `NON_SUBJECT`, `MONTHS`, `ROLE_LABEL`, `SKIP`, type declarations, `IntentSchemaError` — is constant data or pure types with no logic.)

| Function | Current approach | Verdict | Suggested approach | Expected gain |
|---|---|---|---|---|
| `buildParserContext` | Roster + token sets from schema | KEEP | — | — |
| `runPipeline` | Gated sequential parse w/ shared AI budget | KEEP | — | — |
| `describeTurn` | Ternary formatting | KEEP | — | — |
| `describeIntent` | Per-field summary strings | KEEP | — | — |
| `describePlan` | Three derived trace steps | KEEP | — | — |
| `hasChanges` | Boolean OR of plan lists | KEEP | — | — |
| `pendingInScope` | Scope field compare | KEEP | — | — |
| `answerOpenQuestion` | Value answer, else spoken-reply fix | KEEP | — | — |
| `buildTurnContext` | Summarize pending + question | KEEP | — | — |
| `runTurn` | Pending plan, pipeline, merge/stage | KEEP | — | — |
| `nextStaged` | Switch on outcome | KEEP | — | — |
| `listNames` | Slice + join | KEEP | — | — |
| `summarizePending` | Capped summary lines | KEEP | — | — |
| `openQuestionText` | Question or first ambiguity | KEEP | — | — |
| `sameSpokenStudent` | Token-subset test | KEEP | — | — |
| `kindOf` | Priority field checks | KEEP | — | — |
| `mergeIntent` | Pairwise dedupe merge | KEEP | — | — |
| `reviseTargets` | Collect pending numbers | KEEP | — | — |
| `applyRevision` | Immutable targeted update | KEEP | — | — |
| `valueQuestion` | Map targets to options | KEEP | — | — |
| `answerValueQuestion` | Hints, fuzzy rank, ordinals | KEEP | — | — |
| `pendingNames` | List concat | KEEP | — | — |
| `findPending` | Fuzzy token match vs pending | KEEP | — | — |
| `parseWithdrawal` | Swap regexes + local parse | KEEP | — | — |
| `parseLocalTurn` | Cue-word routing to parseLocal | KEEP | — | — |
| `labelPattern` | Label → RegExp | KEEP | — | — |
| `splitByClass` | matchAll, slice, merge, donor share | KEEP | — | — |
| `pad` | padStart | KEEP | — | — |
| `detectRegisterQuery` | Combined question regex + day regexes | KEEP | — | — |
| `resolveQueryDate` | Date arithmetic + round-trip check | KEEP | — | — |
| `answerRegisterQuery` | Scan one day's record | KEEP | — | — |
| `plain` (verify) | canonicalize∘romanize | KEEP | — | — |
| `checkAgainstTranscript` | Fuzzy token tracing of AI answer | KEEP | — | — |
| `clean` (voiceReply) | Filler-word filter | KEEP | — | — |
| `resolveSpokenReply` | Skip / fuzzy name / ordinal | KEEP | — | — |
| `composeSms` | Template switch per lang/kind | KEEP | — | — |
| `GEMINI.url` | Template literal | KEEP | — | — |
| `sleep` | setTimeout Promise | KEEP | — | — |
| `parseWithGemini` | Budgeted model-fallback loop | KEEP | — | — |
| `callGemini` | One fetch + strict validation | KEEP | — | — |
| `userMessage` | Template literal | KEEP | — | — |
| `contextLines` | Static rules + pending lines | KEEP | — | — |
| `buildSystemPrompt` | Stringify tabs + schema + rules | KEEP | — | — |
| `fail`/`as*` helpers | Throwing type checks | KEEP | — | — |
| `coerceIntent` | Single-pass strict validation | KEEP | — | — |
| `parseWithGroq` | One fetch + strict validation | KEEP | — | — |
| `normHeader` | Native-word map + normalize | KEEP | — | — |
| `find` (schema) | Linear column match | KEEP | — | — |
| `inspectSheet` | 13 finds + role ladder | KEEP | — | — |
| `monthInTabName` | Token vs month names | KEEP | — | — |
| `inspectWorkbook` | WeakMap-cached role ranking | KEEP | — | — |
| `coreColumns` | inspectSheet + collect | KEEP | — | — |
| `detectClassLabel` | Column scan, filename fallback | KEEP | — | — |
| `emptyIntent` | Object literal | KEEP | — | — |
| `isEmptyIntent` | Emptiness conjunction | KEEP | — | — |

No REPLACE or MINOR findings in these files.
## src/lib: xlsxIO · xlsxLoader · csv · importMapping · students · studentHistory · school · schoolServer

### `toCell` — src/lib/xlsxIO.ts:16
- **What:** Normalizes one raw cell value into the app's CellValue (null / number / string), keeping codes like "01" and phone numbers as text.
- **How:** Type checks (null, Date→ISO, number, boolean), String+trim, regex tests to decide number vs text.
- **Cost:** O(len) per cell; called once per imported cell. Trivial.
- **Verdict:** KEEP

### `serialToISO` — src/lib/xlsxIO.ts:30
- **What:** Converts an Excel date serial to YYYY-MM-DD via normalizeDateCell.
- **How:** Floors the serial (epsilon-adjusted), delegates.
- **Cost:** O(1).
- **Verdict:** KEEP

### `normaliseCells` — src/lib/xlsxIO.ts:38
- **What:** Mutates a SheetJS worksheet in place so date-formatted numbers become ISO text and leading-zero numbers keep their displayed text.
- **How:** Iterates Object.keys of the sheet, skips `!`-meta keys, per numeric cell checks number format with XLSX.SSF.is_date or a leading-zero regex on `c.w`, rewrites cell type/value.
- **Cost:** O(cells) time, O(cells) for the keys array. Import-only, few hundred rows. Fine.
- **Verdict:** KEEP

### `pickHeaderRow` — src/lib/xlsxIO.ts:64
- **What:** Picks which of the first ten non-empty rows is the header, by counting header-like words.
- **How:** Scans rows, filters non-empty cells, scores string cells against HEADER_HINT regex via normHeader, keeps the best; falls back to first non-empty row.
- **Cost:** O(10 × cols) regex tests. Trivial.
- **Verdict:** KEEP

### `uniqueHeaders` — src/lib/xlsxIO.ts:86
- **What:** Makes header names unique, filling blanks with Column_N.
- **How:** Map of seen counts; suffixes `_N` on repeats.
- **Cost:** O(cols). Trivial.
- **Verdict:** KEEP

### `readSheet` — src/lib/xlsxIO.ts:96
- **What:** Turns one worksheet into SheetData (columns + row objects), detecting the header row and dropping empty rows.
- **How:** normaliseCells, XLSX sheet_to_json (header:1 grid), header-row pick (fixed first row for the app's own tabs), trailing-blank header trim, uniqueHeaders, then one object per data row via toCell.
- **Cost:** O(rows × cols) time/space plus SheetJS's own grid materialization. Import-only. Fine.
- **Verdict:** KEEP

### `readHistory` — src/lib/xlsxIO.ts:138
- **What:** Reads the Attendance_History tab back into date→(id-or-name)→status plus id→{name,roll}.
- **How:** Finds Date/Name/Status (+ optional Student_ID/Roll) columns by regex over normHeader, single pass over rows building two plain objects.
- **Cost:** O(rows) after O(regexes × cols) column lookup. Fine (≤250 days × ≤60 students, once per import).
- **Verdict:** KEEP

### `readInfo` — src/lib/xlsxIO.ts:162
- **What:** Reads the ShikshaFlow_Info key/value tab into a Record.
- **How:** Takes the first two columns, one pass over rows.
- **Cost:** O(rows), rows ≈ 8. Trivial.
- **Verdict:** KEEP

### `parseWorkbookFile` — src/lib/xlsxIO.ts:171
- **What:** Parses an uploaded .xlsx/.xls/.csv into a Workbook plus any embedded history/info tabs.
- **How:** file.arrayBuffer → XLSX.read (text path for CSV to avoid US-date/leading-zero mangling), readSheet per tab, splits out HISTORY_TAB/INFO_TAB/SMS tab, readInfo/readHistory, detectClassLabel fallback.
- **Cost:** Dominated by XLSX.read, O(file size); per-tab O(rows × cols). Once per explicit import. Fine.
- **Verdict:** KEEP

### `inDateOrder` — src/lib/xlsxIO.ts:207
- **What:** Returns a dated-log sheet with rows sorted by date (stable, undated rows last), or the same object if already ordered.
- **How:** Finds the date column by regex, decorates rows with normalized date + index, sorts a copy, compares indices to detect no-op.
- **Cost:** O(n log n) + one normalizeDateCell per row; export-only, few hundred rows. Fine.
- **Verdict:** KEEP

### `toWorksheet` — src/lib/xlsxIO.ts:215
- **What:** Converts SheetData to a SheetJS worksheet with auto column widths.
- **How:** Builds array-of-arrays, aoa_to_sheet, then per column reduces over all rows (String().length) for `!cols` widths.
- **Cost:** O(rows × cols) twice (aoa + widths), with String() per cell. Export-only, small. Fine.
- **Verdict:** KEEP

### `smsSheet` — src/lib/xlsxIO.ts:225
- **What:** Renders the SMS queue as a SheetData tab.
- **How:** One map over queue items to fixed columns.
- **Cost:** O(n). Trivial.
- **Verdict:** KEEP

### `stamp` — src/lib/xlsxIO.ts:241
- **What:** Today's date as ISO for file names.
- **How:** toISODate(new Date()).
- **Cost:** O(1).
- **Verdict:** KEEP

### `historySheet` — src/lib/xlsxIO.ts:246
- **What:** Flattens StoredHistory into one row per (date, student) for the Attendance_History export tab.
- **How:** Sorted date keys, inner loop over each day's entries, people Map lookup for name/roll, pushes rows.
- **Cost:** O(D·S + D log D) ≈ 250×60 rows. Export-only. Fine.
- **Verdict:** KEEP

### `infoSheet` — src/lib/xlsxIO.ts:259
- **What:** Builds the ShikshaFlow_Info metadata tab (format version, class, date range, note).
- **How:** Sorts history keys for first/last day, fixed key/value pairs mapped to rows.
- **Cost:** O(D log D), D ≤ 250. Trivial.
- **Verdict:** KEEP

### `exportWorkbookXlsx` — src/lib/xlsxIO.ts:279
- **What:** Writes the whole workbook (plus SMS queue and history/info tabs) to a downloaded .xlsx, deduplicating/sanitizing tab names to Excel's 31-char rules.
- **How:** book_new, optional extra tabs, per sheet: sanitize name, `while (used.has(name)) name = `${name.slice(0,28)}_${used.size}`` dedup, append toWorksheet; XLSX.writeFile with compression.
- **Cost:** O(total cells) dominated by SheetJS write; dedup loop is O(1) normally. However `used.size` is constant inside the `while`, so once the candidate reaches the 28-char truncation fixed point the candidate stops changing — crafted tab names (e.g. a tab literally named `<28-char prefix>_2` plus two long tabs sharing that 28-char prefix) make the loop never terminate and hang the UI.
- **Verdict:** MINOR
- Better approach: use an incrementing counter in the dedup loop so every iteration tries a new suffix; termination is then guaranteed (finite `used`, strictly growing `n`). First iteration still uses `used.size`, so all non-pathological outputs are unchanged.

```ts
export function exportWorkbookXlsx(workbook: Workbook, smsQueue: SmsItem[], opts: { history?: StoredHistory; fileName?: string } = {}): string {
  const book = XLSX.utils.book_new();
  const used = new Set<string>();
  const extra: SheetData[] = [];
  if (opts.history) {
    extra.push(historySheet(opts.history, historyPeople(workbook)), infoSheet(workbook, opts.history));
  }
  for (const sheet of [...workbook.sheets.map(inDateOrder), ...(smsQueue.length > 0 ? [smsSheet(smsQueue)] : []), ...extra]) {
    let name = sheet.name.replace(/[\\/?*[\]:]/g, '_').slice(0, 31) || 'Sheet';
    for (let n = used.size; used.has(name); n++) name = `${name.slice(0, 28)}_${n}`;
    used.add(name);
    XLSX.utils.book_append_sheet(book, toWorksheet(sheet), name);
  }
  const base = workbook.fileName.replace(/\.[^.]+$/, '') || 'ShikshaFlow';
  const fileName = opts.fileName ?? `${base}_${stamp()}.xlsx`;
  XLSX.writeFile(book, fileName, { bookType: 'xlsx', compression: true });
  return fileName;
}
```

- Complexity: O(total cells) → O(total cells); dedup worst case unbounded (hang) → bounded O(k²) for k tabs.
- Risks/behavior changes: only in multi-collision cases the numeric suffix sequence differs (`_2, _3, …` instead of a frozen `_2`); common exports byte-identical. Tests covering pathological names (if any) would need updating.

### `download` — src/lib/xlsxIO.ts:298
- **What:** Triggers a browser download of a string as a file.
- **How:** Blob → object URL → temp `<a download>` click → revoke after 1 s.
- **Cost:** O(content size). Standard pattern.
- **Verdict:** KEEP

### `exportSheetCsv` — src/lib/xlsxIO.ts:317
- **What:** Downloads one tab as a formula-injection-safe, BOM-prefixed UTF-8 CSV.
- **How:** inDateOrder, csvSafe per cell (Object.entries/fromEntries per row), toWorksheet, XLSX sheet_to_csv, download. The `!cols` width work in toWorksheet is wasted for CSV, but tiny.
- **Cost:** O(rows × cols) with per-row object rebuilds. One-shot, few hundred rows. Fine.
- **Verdict:** KEEP

### `exportSmsCsv` — src/lib/xlsxIO.ts:327
- **What:** Exports the SMS queue as CSV.
- **How:** smsSheet → exportSheetCsv.
- **Cost:** O(queue). Trivial.
- **Verdict:** KEEP

### `loadXlsx` — src/lib/xlsxLoader.ts:11
- **What:** Lazily imports the xlsxIO module once, caching the promise; resets on failure so it can retry.
- **How:** `pending ??= import(...)` memoization, caches resolved module in `mod`.
- **Cost:** O(1) after first call.
- **Verdict:** KEEP

### `xlsxIfLoaded` — src/lib/xlsxLoader.ts:20
- **What:** Returns the module if already loaded, else null.
- **How:** Reads the cached `mod`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `preloadXlsx` — src/lib/xlsxLoader.ts:24
- **What:** Kicks off the lazy load in idle time, swallowing errors.
- **How:** Feature-detects requestIdleCallback (4 s timeout) with a 1.5 s setTimeout fallback.
- **Cost:** O(1) scheduling.
- **Verdict:** KEEP

### `csvSafe` — src/lib/csv.ts:6
- **What:** Prefixes an apostrophe to strings starting with `= + - @ \t \r` to block spreadsheet formula injection; non-strings pass through.
- **How:** typeof check + one regex test.
- **Cost:** O(1) per cell.
- **Verdict:** KEEP

### `guessFor` — src/lib/importMapping.ts:30
- **What:** Guesses name/roll/phone/status columns for one sheet.
- **How:** Wraps the sheet in a throwaway one-sheet Workbook, calls inspectWorkbook, reads its cols.
- **Cost:** One inspectWorkbook (header scan, O(cols)) per call; import-dialog only. Fine.
- **Verdict:** KEEP

### `suggestMapping` — src/lib/importMapping.ts:36
- **What:** Picks the tab most likely to be the student list and its guessed field mapping.
- **How:** inspectWorkbook once; prefers the recognised attendance tab, then an unknown-role tab with a name column (guessFor inside a find — re-inspects per candidate), then the longest tab by rows.
- **Cost:** O(sheets) inspectWorkbook calls worst case, ≤6 tabs, once per import. Fine.
- **Verdict:** KEEP

### `mappingForSheet` — src/lib/importMapping.ts:48
- **What:** Mapping for a teacher-chosen tab.
- **How:** find by name + guessFor.
- **Cost:** O(sheets) + one inspect. Trivial.
- **Verdict:** KEEP

### `mappingProblem` — src/lib/importMapping.ts:54
- **What:** Validates a mapping: name required, no column used twice.
- **How:** Object.values filter, quadratic indexOf duplicate check over ≤4 entries.
- **Cost:** O(16) worst case. Trivial.
- **Verdict:** KEEP

### `mappingNeedsReview` — src/lib/importMapping.ts:62
- **What:** Decides whether the import dialog should surface the mapping to the teacher.
- **How:** inspectWorkbook, compares chosen sheet with the detected attendance tab, then checks each field against the standard column name.
- **Cost:** One inspect + O(4). Fine.
- **Verdict:** KEEP

### `renameColumn` — src/lib/importMapping.ts:68
- **What:** Immutably renames one column in a sheet (header + every row key).
- **How:** Map over columns; rebuild each row object via Object.entries.
- **Cost:** O(rows × cols) per rename. Import-only, small. Fine.
- **Verdict:** KEEP

### `freeName` — src/lib/importMapping.ts:81
- **What:** Finds a column name not yet in the sheet by suffixing `_n`.
- **How:** Loop with `columns.includes` per candidate.
- **Cost:** O(cols × collisions); collisions ≈ 0–1. Trivial.
- **Verdict:** KEEP

### `standardise` — src/lib/importMapping.ts:87
- **What:** Renames the mapped source columns to the standard names, evicting any column that already squats on a standard name.
- **How:** For each of the 4 fields: includes checks, optional evict rename, then the real rename (each rename rebuilds all rows).
- **Cost:** Up to 8 × O(rows × cols) row rebuilds. One-shot import, few hundred rows. Fine.
- **Verdict:** KEEP

### `applyMapping` — src/lib/importMapping.ts:104
- **What:** Applies the mapping: standardises the student tab (adding Roll_No/Parent_Phone/Status/Last_Updated if missing), aligns marks tabs' name/roll columns, keeps everything else untouched.
- **How:** inspectWorkbook once, map over sheets; on the chosen tab: standardise, evict standard-named columns for fields marked "not in this file", padded roll generation, `add()` closure appending blank columns (each add rebuilds all rows).
- **Cost:** O(sheets × rows × cols) with several immutable row rebuilds. One-shot per import. Fine at scale.
- **Verdict:** KEEP

### `newStudentId` — src/lib/students.ts:22
- **What:** Generates a short, mostly-unique student ID from time + randomness.
- **How:** Date.now base36 tail + 4 random base36 chars, uppercased; callers dedupe against a used-set.
- **Cost:** O(1).
- **Verdict:** KEEP

### `ensureStudentIds` — src/lib/students.ts:27
- **What:** Gives every named attendance row a unique Student_ID, returning the same object when nothing changed.
- **How:** inspectWorkbook to find the attendance tab/name column, map over rows with a used-Set (keeps first holder of a duplicate ID, reassigns later ones), appends the ID column, immutable rebuild only when changed.
- **Cost:** O(rows); collision retry loop effectively O(1). Fine.
- **Verdict:** KEEP

### `same` — src/lib/students.ts:63
- **What:** Case/whitespace-insensitive equality between a cell and a name.
- **How:** String + trim + toLowerCase compare.
- **Cost:** O(len). Trivial.
- **Verdict:** KEEP

### `renameInWorkbook` — src/lib/students.ts:66
- **What:** Applies renames to the name column of every tab that has one, immutably, returning untouched sheets unchanged.
- **How:** Filters no-op renames, inspectWorkbook once, per sheet maps rows with `real.find(same(...))` per row.
- **Cost:** O(sheets × rows × renames); renames typically 1–2, rows ≤ few hundred. Fine.
- **Verdict:** KEEP

### `renameInReadingChecks` — src/lib/students.ts:87
- **What:** Carries renames into reading-check records.
- **How:** Map with find per check (exact trimmed match).
- **Cost:** O(checks × renames). Fine.
- **Verdict:** KEEP

### `duplicateNames` — src/lib/students.ts:97
- **What:** Lists names that appear more than once (case-insensitive) in the attendance tab, first-occurrence casing, roster order.
- **How:** One counting pass into a Map, then a second pass that uses `all.findIndex` inside a filter to keep only first occurrences — an O(n²) dedupe.
- **Cost:** O(n²) string lowering/compares on the roster (n ≤ 60, ≈ 3.6k comparisons), plus one inspectWorkbook. Harmless at scale but runs on a UI path (manage screen).
- **Verdict:** MINOR
- Better approach: replace the findIndex dedupe with a Set of already-emitted lowercase names — O(n²) → O(n), identical output order and casing.

```ts
/** Names that appear more than once (case-insensitive) in a register's attendance tab. */
export function duplicateNames(wb: Workbook): string[] {
  const att = inspectWorkbook(wb).attendance;
  const sheet = att ? wb.sheets.find((s) => s.name === att.name) : undefined;
  if (!att?.cols.name || !sheet) return [];
  const seen = new Map<string, number>();
  for (const r of sheet.rows) {
    const n = String(r[att.cols.name] ?? '').trim();
    if (n) seen.set(n.toLowerCase(), (seen.get(n.toLowerCase()) ?? 0) + 1);
  }
  const out: string[] = [];
  const emitted = new Set<string>();
  for (const r of sheet.rows) {
    const n = String(r[att.cols.name] ?? '').trim();
    if (!n) continue;
    const lower = n.toLowerCase();
    if ((seen.get(lower) ?? 0) > 1 && !emitted.has(lower)) {
      emitted.add(lower);
      out.push(n);
    }
  }
  return out;
}
```

- Complexity: O(n²) → O(n) time, O(n) space (unchanged).
- Risks/behavior changes: none intended — same order, same first-occurrence casing; gain is unmeasurable at n ≤ 60, purely a safety-margin cleanup.

### `asStored` — src/lib/studentHistory.ts:28
- **What:** Type-brands a plain history object as StoredHistory.
- **How:** Cast.
- **Cost:** O(1).
- **Verdict:** KEEP

### `rosterOf` — src/lib/studentHistory.ts:32
- **What:** The attendance tab's students as {key (ID or name), name, roll}.
- **How:** inspectWorkbook, find sheet, one pass over rows.
- **Cost:** O(rows) + one inspect per call; some callers call it 2–3 times per operation, but n ≤ 60. Fine.
- **Verdict:** KEEP

### `historyByName` — src/lib/studentHistory.ts:48
- **What:** Re-keys the ID-keyed stored history by current students' names for reports/agent.
- **How:** rosterOf once, then per date per roster student an object lookup.
- **Cost:** O(days × roster) ≈ 250 × 60 = 15k lookups, O(same) space. Fine.
- **Verdict:** KEEP

### `formerStudentId` — src/lib/studentHistory.ts:63
- **What:** Deterministic FNV-1a-style ID for a name found only in an old name-keyed history.
- **How:** 32-bit FNV over code points, base36 + length suffix, `X` prefix.
- **Cost:** O(name length).
- **Verdict:** KEEP

### `historyToIds` — src/lib/studentHistory.ts:76
- **What:** Migrates a name-or-ID-keyed history onto Student_IDs, inventing IDs (and `workbook.left` entries) for departed students; idempotent.
- **How:** rosterOf → Set of IDs + lowercase-name Map; per date splits keys into known/unknown, resolves unknowns by name or formerStudentId, ID-stored marks win over name-stored ones; returns originals when unchanged.
- **Cost:** O(days × students) with O(1) Map/Set lookups; runs on import/sync. Fine.
- **Verdict:** KEEP

### `trackLeft` — src/lib/studentHistory.ts:117
- **What:** Keeps `workbook.left` in sync after roster edits: records departures (with days), forgets returns; same object when unchanged.
- **How:** rosterOf now, Set of current keys, prune left entries that returned, add `before` students now absent (skipping name-keyed rows and those without days), drops the `left` key entirely when empty.
- **Cost:** O(roster + left). Fine.
- **Verdict:** KEEP

### `historyPeople` — src/lib/studentHistory.ts:149
- **What:** Map of every key a history can mention → {name, roll, left}.
- **How:** Entries of wb.left, then rosterOf overrides.
- **Cost:** O(roster + left). Fine.
- **Verdict:** KEEP

### `withLeft` — src/lib/studentHistory.ts:157
- **What:** Merges former-student records (from a backup/previous register) into `workbook.left` without overwriting.
- **How:** Set of current keys, one pass over extra entries, immutable merge only when changed.
- **Cost:** O(roster + extra). Fine.
- **Verdict:** KEEP

### `adoptStudentIds` — src/lib/studentHistory.ts:174
- **What:** When a plain Excel register replaces an existing class, same-named students inherit their old IDs (and history).
- **How:** lowercase-name→ID Map from the existing register (real IDs only), used-ID Set from the new sheet, map over rows filling missing IDs, immutable rebuild when changed.
- **Cost:** O(rows) with O(1) lookups + two inspects (direct + via rosterOf). Fine.
- **Verdict:** KEEP

### `rekeyHistory` — src/lib/studentHistory.ts:202
- **What:** Moves a history written against one phone's copy of a register onto another copy's IDs by matching names.
- **How:** historyPeople(to) + name maps from both rosters; per date per entry, unknown keys are translated source-key→name→target-key, keeping an existing target mark; returns the original when nothing moved.
- **Cost:** O(days × students) with O(1) Map lookups; three rosterOf/inspect calls up front. Sync-path, fine.
- **Verdict:** KEEP

### `summarizeClass` — src/lib/school.ts:21
- **What:** One class's dashboard summary for the headteacher view: roster, today's marks, meals, risks, reading checks this week.
- **How:** Finds Attendance/MDM_Log/Marks_PMR tabs by fixed name, maps names, reads today's statuses from the name-keyed history, finds today's MDM row via normalizeDateCell per row, date arithmetic for "a week ago", delegates to computeRisks, filters reading checks by ISO string compare.
- **Cost:** O(roster + mdmRows + readingChecks) plus computeRisks; a couple of redundant passes over ≤60 names. Per class per render of one view. Fine.
- **Verdict:** KEEP

### `schoolTotals` — src/lib/school.ts:69
- **What:** Aggregates class summaries into school-wide totals.
- **How:** Six reduce/filter passes over the summaries array.
- **Cost:** O(classes × 6). Trivial.
- **Verdict:** KEEP

### `serverMode` — src/lib/schoolServer.ts:44
- **What:** Whether a school server is active.
- **How:** Truthiness of module-level `info`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `serverInfo` — src/lib/schoolServer.ts:48
- **What:** Returns the cached ServerInfo.
- **How:** Returns module variable.
- **Cost:** O(1).
- **Verdict:** KEEP

### `setServerInfoForTests` — src/lib/schoolServer.ts:53
- **What:** Test seam for `info`.
- **How:** Assignment.
- **Cost:** O(1).
- **Verdict:** KEEP

### `serverNotSetUp` — src/lib/schoolServer.ts:62
- **What:** Whether the server exists but is unconfigured.
- **How:** Returns module flag.
- **Cost:** O(1).
- **Verdict:** KEEP

### `fromCache` — src/lib/schoolServer.ts:67
- **What:** Restores last-known ServerInfo from localStorage so a known school-server phone stays in that mode offline.
- **How:** JSON.parse of INFO_KEY, marks offlineAtStart, try/catch swallow.
- **Cost:** O(1) (tiny JSON), once at startup.
- **Verdict:** KEEP

### `detectServer` — src/lib/schoolServer.ts:78
- **What:** Startup probe of /api/health deciding phone-only vs school-server mode, with offline fallback to the cached info.
- **How:** fetch with AbortSignal.timeout(2500), rejects non-JSON/static-host replies (and forgets the cache), distinguishes "server up but DB down" (use cache) from "no server" (forget), persists fresh info to localStorage.
- **Cost:** One network call at startup; O(1) otherwise.
- **Verdict:** KEEP

### `loadServerSession` — src/lib/schoolServer.ts:124
- **What:** Reads and validates the per-tab session from sessionStorage (shape + expiry).
- **How:** JSON.parse + field checks, null on anything off.
- **Cost:** O(1) small parse; called per api() call via sessionToken. Fine.
- **Verdict:** KEEP

### `saveServerSession` — src/lib/schoolServer.ts:135
- **What:** Writes or clears the session in sessionStorage.
- **How:** setItem/removeItem in try/catch.
- **Cost:** O(1).
- **Verdict:** KEEP

### `sessionToken` — src/lib/schoolServer.ts:144
- **What:** The current session token or null.
- **How:** loadServerSession()?.token.
- **Cost:** O(1); re-parses the tiny session blob each call — negligible at per-sync frequency.
- **Verdict:** KEEP

### `hex` — src/lib/schoolServer.ts:167
- **What:** Bytes to lowercase hex.
- **How:** Spread + map + padStart + join.
- **Cost:** O(bytes), 16–32 bytes. Trivial.
- **Verdict:** KEEP

### `derive` — src/lib/schoolServer.ts:169
- **What:** PBKDF2-SHA256 (150k iterations) of a PIN with a hex salt, as hex.
- **How:** Parses salt hex, WebCrypto importKey + deriveBits.
- **Cost:** Deliberately expensive (150k iterations) — that is the security property; login-path only.
- **Verdict:** KEEP

### `loadVerifiers` — src/lib/schoolServer.ts:175
- **What:** Reads the offline-PIN verifier map from localStorage.
- **How:** JSON.parse with object check, {} on failure.
- **Cost:** O(staff) tiny parse, login-path only.
- **Verdict:** KEEP

### `saveVerifiers` — src/lib/schoolServer.ts:184
- **What:** Persists the verifier map.
- **How:** JSON.stringify + setItem in try/catch.
- **Cost:** O(staff). Trivial.
- **Verdict:** KEEP

### `rememberOfflineLogin` — src/lib/schoolServer.ts:193
- **What:** After an online login, stores a salted PBKDF2 verifier valid 14 days.
- **How:** Random 16-byte salt, derive, read-modify-write of the verifier map; silently skips when WebCrypto is unavailable.
- **Cost:** One PBKDF2 per login. Intentional.
- **Verdict:** KEEP

### `forgetOfflineLogin` — src/lib/schoolServer.ts:204
- **What:** Removes one user's verifier.
- **How:** load → delete → save.
- **Cost:** O(staff). Trivial.
- **Verdict:** KEEP

### `checkOfflineLogin` — src/lib/schoolServer.ts:213
- **What:** Verifies a PIN offline with expiry, 5-strike lockout (15 min), and attempt counting.
- **How:** Load verifier, expiry/lock checks, derive-and-compare, persists failed/locked state either way.
- **Cost:** One PBKDF2 per attempt (intentional) + tiny storage RMW.
- **Verdict:** KEEP

### `cacheStaffList` — src/lib/schoolServer.ts:232
- **What:** Caches staff names for the offline login screen.
- **How:** JSON.stringify + setItem.
- **Cost:** O(staff). Trivial.
- **Verdict:** KEEP

### `cachedStaffList` — src/lib/schoolServer.ts:240
- **What:** Reads the cached staff list.
- **How:** JSON.parse with Array check.
- **Cost:** O(staff). Trivial.
- **Verdict:** KEEP

### `onSessionExpired` — src/lib/schoolServer.ts:251
- **What:** Registers a session-expiry listener; returns an unsubscribe.
- **How:** Set add/delete.
- **Cost:** O(1).
- **Verdict:** KEEP

### `api` — src/lib/schoolServer.ts:267
- **What:** JSON fetch wrapper for the school server: bearer auth, ApiError(0) on network failure, clears session and notifies listeners on 401.
- **How:** Builds headers (sessionToken), fetch `/api/${path}`, best-effort res.json(), 401 handling, typed error with server message.
- **Cost:** O(payload); sessionToken parses sessionStorage up to twice per call — negligible per sync call.
- **Verdict:** KEEP

### `aiRoute` — src/lib/schoolServer.ts:301
- **What:** Chooses direct-to-provider vs server-proxy URL/headers for AI/speech calls.
- **How:** SERVER_KEY sentinel check, per-provider path, bearer token header.
- **Cost:** O(1).
- **Verdict:** KEEP

(Note: `export { csvSafe }` at xlsxIO.ts:314 is a re-export, not a function; audited in csv.ts.)

---

| Function | Current approach | Verdict | Suggested approach | Expected gain |
|---|---|---|---|---|
| `toCell` | Type checks + regexes per cell | KEEP | — | — |
| `serialToISO` | Floor + delegate | KEEP | — | — |
| `normaliseCells` | In-place scan of sheet cells | KEEP | — | — |
| `pickHeaderRow` | Score first 10 rows vs hint regex | KEEP | — | — |
| `uniqueHeaders` | Count-map suffixing | KEEP | — | — |
| `readSheet` | sheet_to_json grid → row objects | KEEP | — | — |
| `readHistory` | Regex column find + single row pass | KEEP | — | — |
| `readInfo` | Key/value pass | KEEP | — | — |
| `parseWorkbookFile` | XLSX.read + per-tab readSheet | KEEP | — | — |
| `inDateOrder` | Decorate-sort-compare, no-op detection | KEEP | — | — |
| `toWorksheet` | aoa_to_sheet + width reduce | KEEP | — | — |
| `smsSheet` | Map queue to rows | KEEP | — | — |
| `stamp` | toISODate(now) | KEEP | — | — |
| `historySheet` | Sorted dates × day entries | KEEP | — | — |
| `infoSheet` | Fixed key/value pairs | KEEP | — | — |
| `exportWorkbookXlsx` | Tab-name dedup via `while` with frozen `used.size` | MINOR | Incrementing-counter dedup loop | Removes a rare infinite-loop hang on crafted tab names; same output otherwise |
| `download` | Blob + anchor click | KEEP | — | — |
| `exportSheetCsv` | csvSafe rows → worksheet → sheet_to_csv | KEEP | — | — |
| `exportSmsCsv` | smsSheet → exportSheetCsv | KEEP | — | — |
| `loadXlsx` | Memoized dynamic import, retry on fail | KEEP | — | — |
| `xlsxIfLoaded` | Cached module read | KEEP | — | — |
| `preloadXlsx` | Idle-callback kick | KEEP | — | — |
| `csvSafe` | Regex prefix guard | KEEP | — | — |
| `guessFor` | One-sheet inspectWorkbook | KEEP | — | — |
| `suggestMapping` | Inspect + prioritized tab pick | KEEP | — | — |
| `mappingForSheet` | find + guessFor | KEEP | — | — |
| `mappingProblem` | Required check + duplicate indexOf | KEEP | — | — |
| `mappingNeedsReview` | Inspect + field compare | KEEP | — | — |
| `renameColumn` | Immutable rebuild of rows | KEEP | — | — |
| `freeName` | includes-loop suffixing | KEEP | — | — |
| `standardise` | Per-field evict+rename | KEEP | — | — |
| `applyMapping` | Inspect once, rebuild student tab | KEEP | — | — |
| `newStudentId` | time36 + random36 | KEEP | — | — |
| `ensureStudentIds` | Single pass with used-Set | KEEP | — | — |
| `same` | trim/lower compare | KEEP | — | — |
| `renameInWorkbook` | Per-row find over renames | KEEP | — | — |
| `renameInReadingChecks` | Map + find | KEEP | — | — |
| `duplicateNames` | Count map + O(n²) findIndex dedupe | MINOR | Second pass with emitted-Set | O(n²)→O(n); unmeasurable at n≤60, cleanliness only |
| `asStored` | Cast | KEEP | — | — |
| `rosterOf` | Inspect + row pass | KEEP | — | — |
| `historyByName` | days × roster lookups | KEEP | — | — |
| `formerStudentId` | FNV-1a hash | KEEP | — | — |
| `historyToIds` | Set/Map keyed migration per day | KEEP | — | — |
| `trackLeft` | Diff rosters vs left map | KEEP | — | — |
| `historyPeople` | left + roster into Map | KEEP | — | — |
| `withLeft` | Guarded merge | KEEP | — | — |
| `adoptStudentIds` | Name→old-ID map fill | KEEP | — | — |
| `rekeyHistory` | Key→name→key translation per entry | KEEP | — | — |
| `summarizeClass` | Per-tab finds + roster passes | KEEP | — | — |
| `schoolTotals` | Six reduces over classes | KEEP | — | — |
| `serverMode` | Flag read | KEEP | — | — |
| `serverInfo` | Var read | KEEP | — | — |
| `setServerInfoForTests` | Assignment | KEEP | — | — |
| `serverNotSetUp` | Flag read | KEEP | — | — |
| `fromCache` | localStorage JSON read | KEEP | — | — |
| `detectServer` | Timed health fetch + cache logic | KEEP | — | — |
| `loadServerSession` | Parse + validate sessionStorage | KEEP | — | — |
| `saveServerSession` | set/remove item | KEEP | — | — |
| `sessionToken` | loadServerSession()?.token | KEEP | — | — |
| `hex` | map/padStart/join | KEEP | — | — |
| `derive` | WebCrypto PBKDF2 150k | KEEP | — | — |
| `loadVerifiers` | localStorage JSON read | KEEP | — | — |
| `saveVerifiers` | localStorage JSON write | KEEP | — | — |
| `rememberOfflineLogin` | Salt + derive + RMW store | KEEP | — | — |
| `forgetOfflineLogin` | load/delete/save | KEEP | — | — |
| `checkOfflineLogin` | Derive-compare + lockout state | KEEP | — | — |
| `cacheStaffList` | JSON write | KEEP | — | — |
| `cachedStaffList` | JSON read | KEEP | — | — |
| `onSessionExpired` | Set of listeners | KEEP | — | — |
| `api` | fetch wrapper + 401 handling | KEEP | — | — |
| `aiRoute` | Sentinel-key routing | KEEP | — | — |
## src/lib: attendanceDraft · dayAttendance · insights · reports · smsQueue · smsLink · timeSaved · validation · confirmText · dates · phrases · reading · speech · sarvamTranscribe · serverSync · audit · persist

### `emptyDraft` — src/lib/attendanceDraft.ts:23
- **What:** Creates an empty draft bound to a class and date.
- **How:** Returns an object literal.
- **Cost:** O(1).
- **Verdict:** KEEP

### `draftInScope` — src/lib/attendanceDraft.ts:28
- **What:** Returns the draft only if it matches the class and date on screen.
- **How:** Two string equality checks.
- **Cost:** O(1).
- **Verdict:** KEEP

### `attendanceCols` — src/lib/attendanceDraft.ts:55
- **What:** Extracts the attendance tab's column names from the workbook inspection.
- **How:** Calls `inspectWorkbook` (WeakMap-cached), picks fields.
- **Cost:** O(1) after cache.
- **Verdict:** KEEP

### `draftRows` — src/lib/attendanceDraft.ts:62
- **What:** Builds the per-student roster with saved mark, drafted mark and changed flag.
- **How:** Finds the sheet, maps rows to {name, roll, phone, saved}, filters blanks, counts duplicate names in a Map, maps again to final rows.
- **Cost:** O(n), ~4 passes over ≤60 rows; microseconds.
- **Verdict:** KEEP

### `setDraftMark` — src/lib/attendanceDraft.ts:88
- **What:** Sets one student's drafted mark; re-choosing the saved mark removes the entry.
- **How:** Rebuilds `draftRows(wb, null)`, finds the row, copies `marks`.
- **Cost:** O(n) per tap (n ≤ 60); negligible.
- **Verdict:** KEEP

### `markRestPresent` — src/lib/attendanceDraft.ts:98
- **What:** Drafts Present for every unmarked student.
- **How:** Iterates `draftRows(wb, draft)`, fills gaps into a copied marks object.
- **Cost:** O(n).
- **Verdict:** KEEP

### `draftChangeCount` — src/lib/attendanceDraft.ts:104
- **What:** Number of students the draft changes.
- **How:** `draftRows().filter().length`.
- **Cost:** O(n).
- **Verdict:** KEEP

### `reviewDraft` — src/lib/attendanceDraft.ts:123
- **What:** Summarises the draft (absent, newly present, corrected, unmarked, changes).
- **How:** One `draftRows` call plus five filters over it.
- **Cost:** O(n), ~6 passes over ≤60 rows.
- **Verdict:** KEEP

### `statusWord` — src/lib/attendanceDraft.ts:139
- **What:** Chooses "P"/"A" vs "Present"/"Absent" to match the register's vocabulary.
- **How:** Scans the whole status column, regex-tests each value.
- **Cost:** O(rows) per call; `draftPlan` calls it once per changed student → O(changes × rows) ≤ 3600 cheap ops. Redundant repeated scan but immeasurable at this scale.
- **Verdict:** KEEP

### `mealsPlan` — src/lib/attendanceDraft.ts:146
- **What:** Builds a plan that records only a meal count.
- **How:** Delegates to `buildPlan` with an MDM-only intent.
- **Cost:** Cost of `buildPlan`, once per save.
- **Verdict:** KEEP

### `draftPlan` — src/lib/attendanceDraft.ts:158
- **What:** Turns a draft (plus optional meal count) into one commit plan.
- **How:** `reviewDraft`, per-change cell mutations via closure `cell`, optional "after" workbook rebuild (`changes.some`/`changes.find` per row) fed to `mealsPlan`, assembles Plan.
- **Cost:** O(rows × changes) ≤ 3600 for the "after" rebuild plus `statusWord` scans; runs once per save. Trivial at ≤60 students.
- **Verdict:** KEEP

### `attendanceState` — src/lib/attendanceDraft.ts:215
- **What:** Home-screen attendance summary (counts + state).
- **How:** `draftRows(wb, null)` + two filters.
- **Cost:** O(n).
- **Verdict:** KEEP

### `mealsRecorded` — src/lib/attendanceDraft.ts:225
- **What:** The meal count stored for a date, or null (0 is real).
- **How:** Inspect MDM tab, linear `find` by `normalizeDateCell` per row, Number coercion.
- **Cost:** O(rows), few hundred max.
- **Verdict:** KEEP

### `hasMealsTab` — src/lib/attendanceDraft.ts:237
- **What:** Whether the register has an MDM tab.
- **How:** Cached `inspectWorkbook` field check.
- **Cost:** O(1).
- **Verdict:** KEEP

### `studentKey` — src/lib/dayAttendance.ts:21
- **What:** A row's stable key: Student_ID or name.
- **How:** String coercion + fallback.
- **Cost:** O(1).
- **Verdict:** KEEP

### `classifyStatus` — src/lib/dayAttendance.ts:25
- **What:** Normalises a status cell to Present/Absent/''.
- **How:** Lowercase + two regexes.
- **Cost:** O(1).
- **Verdict:** KEEP

### `attendanceColumns` — src/lib/dayAttendance.ts:32
- **What:** Attendance sheet/name/status column names.
- **How:** Cached `inspectWorkbook`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `snapshotDay` — src/lib/dayAttendance.ts:39
- **What:** Current status column as a day snapshot keyed by student, or null when unmarked.
- **How:** One pass over rows building a record.
- **Cost:** O(n).
- **Verdict:** KEEP

### `recordDay` — src/lib/dayAttendance.ts:60
- **What:** Stores the day's marks in history, keeping marks of students who left.
- **How:** `snapshotDay`, filter old day's entries by `wb.left`, shallow-copy history.
- **Cost:** O(n + days); the history spread copies ≤250 references.
- **Verdict:** KEEP

### `hydrateDay` — src/lib/dayAttendance.ts:73
- **What:** Loads one date from history into the status column.
- **How:** Immutable rebuild of the attendance sheet: one pass to detect P/A vocabulary, one pass to rewrite rows.
- **Cost:** O(n), two passes, per open/class-switch/date-change. Trivial.
- **Verdict:** KEEP

### `todayISO` — src/lib/dayAttendance.ts:96
- **What:** Today as YYYY-MM-DD.
- **How:** Delegates to `toISODate`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `atDate` — src/lib/dayAttendance.ts:101
- **What:** A given ISO date at the current wall-clock time.
- **How:** Split + `new Date(y, m-1, d, h, min, s)`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `pctText` — src/lib/insights.ts:14
- **What:** Percentage label that never rounds across a cut-off (SF-43).
- **How:** Round, check cutoffs, truncate to one decimal when needed (1e-9 epsilon).
- **Cost:** O(cutoffs).
- **Verdict:** KEEP

### `attendanceFor` — src/lib/insights.ts:35
- **What:** One student's attendance stats (counts, pct, streak, month absences, recent 14 days).
- **How:** Sort history dates (≤250), one pass for counts, reversed pass for streak, filter for month, slice for recent.
- **Cost:** O(D log D + D) per student; `computeRisks` calls it per student → ~60 sorts + 15k lookups once per render. ~1–2 ms worst case.
- **Verdict:** KEEP

### `marksFor` — src/lib/insights.ts:67
- **What:** One student's per-subject marks.
- **How:** Linear `find` of the row, map over subject columns.
- **Cost:** O(rows + cols).
- **Verdict:** KEEP

### `computeRisks` — src/lib/insights.ts:93
- **What:** Flags students needing attention, most urgent first.
- **How:** Per student: `attendanceFor`, filter+sort reading checks, `marksFor`; collect reasons/score; final sort.
- **Cost:** O(S·(D log D + C log C + R)) ≈ tens of thousands of ops once per render of the insights screen. Fine at scale.
- **Verdict:** KEEP

### `parentMessage` — src/lib/insights.ts:143
- **What:** Parent SMS/WhatsApp text built from the flag reasons, in en/hi/te.
- **How:** Regex-parses reason strings, maps to per-language phrase tables, joins.
- **Cost:** O(reasons).
- **Verdict:** KEEP

### `reportDates` — src/lib/reports.ts:16
- **What:** Recorded dates up to today, sorted.
- **How:** `Object.keys().filter().sort()`.
- **Cost:** O(D log D), D ≤ 250.
- **Verdict:** KEEP

### `attendanceRegister` — src/lib/reports.ts:35
- **What:** Cumulative per-student attendance rows with band and label.
- **How:** One `reportDates`, then per student a pass over all dates with hash lookups.
- **Cost:** O(S × D) ≈ 15k lookups once per Reports render.
- **Verdict:** KEEP

### `rowMaxMarks` — src/lib/reports.ts:53
- **What:** A row's Max_Marks with fallback 20.
- **How:** `Number` + validity check.
- **Cost:** O(1).
- **Verdict:** KEEP

### `subjectStats` — src/lib/reports.ts:74
- **What:** Per-subject average, high/low, AB count, pass rate (per-row max).
- **How:** Per subject column, one pass over rows parsing scores; reduce / spread Math.max/min.
- **Cost:** O(subjects × rows); tiny. Spread safe at ≤60.
- **Verdict:** KEEP

### `maxMarksRange` — src/lib/reports.ts:103
- **What:** Min and max Max_Marks in the sheet.
- **How:** Map + spread into Math.min/max.
- **Cost:** O(rows).
- **Verdict:** KEEP

### `smsOpened` — src/lib/smsQueue.ts:11
- **What:** Moves Queued → Opened (one id or all).
- **How:** Single `map`.
- **Cost:** O(queue).
- **Verdict:** KEEP

### `smsSent` — src/lib/smsQueue.ts:16
- **What:** Marks message(s) Sent.
- **How:** Single `map`.
- **Cost:** O(queue).
- **Verdict:** KEEP

### `smsNotSent` — src/lib/smsQueue.ts:21
- **What:** Moves Opened back to Queued.
- **How:** Single `map`.
- **Cost:** O(queue).
- **Verdict:** KEEP

### `smsWaiting` — src/lib/smsQueue.ts:26
- **What:** Count of messages not yet Sent.
- **How:** `filter().length`.
- **Cost:** O(queue).
- **Verdict:** KEEP

### `detectSmsPlatform` — src/lib/smsLink.ts:19
- **What:** iOS vs other, for the sms: link shape.
- **How:** UA regex + MacIntel/touch heuristic.
- **Cost:** O(1).
- **Verdict:** KEEP

### `smsPhone` — src/lib/smsLink.ts:28
- **What:** Normalises a phone to +91 form when 10 digits.
- **How:** Regex strip + length check.
- **Cost:** O(len).
- **Verdict:** KEEP

### `smsLink` — src/lib/smsLink.ts:34
- **What:** Builds the platform-correct `sms:` URL.
- **How:** Dedup via Set, `encodeURIComponent`, branch per platform.
- **Cost:** O(recipients).
- **Verdict:** KEEP

### `estimateSavedSeconds` — src/lib/timeSaved.ts:19
- **What:** Estimates paperwork seconds a commit replaced.
- **How:** A few filters/somes over `plan.mutations`, Set for new rows, weighted sum.
- **Cost:** O(mutations), ~6 passes; once per commit.
- **Verdict:** KEEP

### `formatSaved` — src/lib/timeSaved.ts:33
- **What:** Seconds → "N min" / "H h M min".
- **How:** Arithmetic.
- **Cost:** O(1).
- **Verdict:** KEEP

### `sanitizePhoneInput` — src/lib/validation.ts:4
- **What:** Digits-only, max 10.
- **How:** Regex replace + slice.
- **Cost:** O(len).
- **Verdict:** KEEP

### `validatePhone` — src/lib/validation.ts:9
- **What:** Validates an Indian 10-digit mobile.
- **How:** Regex.
- **Cost:** O(len).
- **Verdict:** KEEP

### `validateStudentName` — src/lib/validation.ts:19
- **What:** Validates a student name (length, allowed scripts).
- **How:** Trim + regex with Devanagari/Telugu ranges.
- **Cost:** O(len).
- **Verdict:** KEEP

### `validateClassLabel` — src/lib/validation.ts:32
- **What:** Validates a class label and uniqueness.
- **How:** Regex + case-insensitive `some` over existing labels.
- **Cost:** O(labels × len).
- **Verdict:** KEEP

### `validateSubjectName` — src/lib/validation.ts:46
- **What:** Validates a subject column name (reserved + unique).
- **How:** Normalise spaces to `_`, regex, two `some`s.
- **Cost:** O(subjects × len).
- **Verdict:** KEEP

### `validateMaxMarks` — src/lib/validation.ts:63
- **What:** Integer 1–1000.
- **How:** `Number` + `Number.isInteger`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `validateCellEdit` — src/lib/validation.ts:72
- **What:** Routes an inline cell edit to the right rule by sheet/column.
- **How:** If/else chain over column names with per-type checks.
- **Cost:** O(len) per edit.
- **Verdict:** KEEP

### `listOf` — src/lib/confirmText.ts:10
- **What:** "A, B and C" list text.
- **How:** Slice + join.
- **Cost:** O(items).
- **Verdict:** KEEP

### `markAllPresentImpact` — src/lib/confirmText.ts:27
- **What:** Confirmation body for "Mark all Present", or null when nothing is lost.
- **How:** Several filters over rows (overwritten/unmarked/absent), builds the sentence.
- **Cost:** O(rows), ~5 passes over ≤60 rows, once per button tap.
- **Verdict:** KEEP

### `demoLoadWarning` — src/lib/confirmText.ts:50
- **What:** Warning when demo classes would overwrite real ones.
- **How:** Two filters + sentence assembly.
- **Cost:** O(classes²) via `includes` over ≤6 items; trivial.
- **Verdict:** KEEP

### `filled` — src/lib/confirmText.ts:62
- **What:** Whether a cell has a non-blank value.
- **How:** Null/trim checks.
- **Cost:** O(1).
- **Verdict:** KEEP

### `deleteRowWarning` — src/lib/confirmText.ts:70
- **What:** Confirmation for deleting a non-empty row.
- **How:** `Object.entries` filter, slice 4, join.
- **Cost:** O(columns).
- **Verdict:** KEEP

### `removeColumnWarning` — src/lib/confirmText.ts:87
- **What:** Confirmation for removing a non-empty column.
- **How:** One filter counting filled cells.
- **Cost:** O(rows).
- **Verdict:** KEEP

### `deleteTabWarning` — src/lib/confirmText.ts:97
- **What:** Confirmation for deleting a non-empty tab.
- **How:** Row count check.
- **Cost:** O(1).
- **Verdict:** KEEP

### `pad` — src/lib/dates.ts:3
- **What:** Zero-pads to 2 digits.
- **How:** `padStart`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `toISODate` — src/lib/dates.ts:6
- **What:** Local-time YYYY-MM-DD.
- **How:** Date getters + template.
- **Cost:** O(1).
- **Verdict:** KEEP

### `toTimestamp` — src/lib/dates.ts:11
- **What:** "YYYY-MM-DD HH:MM".
- **How:** Composes `toISODate` + pads.
- **Cost:** O(1).
- **Verdict:** KEEP

### `toDisplayDate` — src/lib/dates.ts:16
- **What:** DD-MM-YYYY display date.
- **How:** Date getters.
- **Cost:** O(1).
- **Verdict:** KEEP

### `previousSchoolDays` — src/lib/dates.ts:21
- **What:** The `count` most recent non-Sunday days before `from`, newest first.
- **How:** Mutating cursor walked backwards, skipping Sundays.
- **Cost:** O(count).
- **Verdict:** KEEP

### `normalizeDateCell` — src/lib/dates.ts:35
- **What:** Parses ISO / DMY / Excel-serial date cells to YYYY-MM-DD.
- **How:** Numeric serial branch (UTC math) or two regexes + `validDate`.
- **Cost:** O(1) per cell.
- **Verdict:** KEEP

### `validDate` — src/lib/dates.ts:54
- **What:** Rejects dates that roll over (31-02) (SF-35).
- **How:** `Date.UTC` round-trip comparison.
- **Cost:** O(1).
- **Verdict:** KEEP

### `uid` — src/lib/dates.ts:61
- **What:** Prefix + time + random id.
- **How:** Base-36 strings.
- **Cost:** O(1).
- **Verdict:** KEEP

### `shortTime` — src/lib/dates.ts:65
- **What:** "DD-MM HH:MM" from an ISO-like string.
- **How:** `new Date` + pads, falls back to input.
- **Cost:** O(1).
- **Verdict:** KEEP

### `phrase` — src/lib/phrases.ts:45
- **What:** A canned spoken phrase with English fallback.
- **How:** Table lookup.
- **Cost:** O(1).
- **Verdict:** KEEP

### `listOr` — src/lib/phrases.ts:49
- **What:** Joins names with the language's "or".
- **How:** `join`.
- **Cost:** O(names).
- **Verdict:** KEEP

### `strip` — src/lib/phrases.ts:50
- **What:** Removes a trailing "(…)" from a label.
- **How:** Regex replace.
- **Cost:** O(len).
- **Verdict:** KEEP

### `spokenPlan` — src/lib/phrases.ts:53
- **What:** The hi/te read-back of a staged plan.
- **How:** Branches on ambiguity → blocking warning → stats; assembles parts.
- **Cost:** O(parts), tiny.
- **Verdict:** KEEP

### `encouragement` — src/lib/phrases.ts:95
- **What:** Spoken praise after a reading check.
- **How:** Accuracy threshold + per-language template.
- **Cost:** O(1).
- **Verdict:** KEEP

### `spokenSchool` — src/lib/phrases.ts:113
- **What:** Headteacher's spoken school summary.
- **How:** Builds English text (also the fallback), then hi/te text per class.
- **Cost:** O(classes), ≤6.
- **Verdict:** KEEP

### `passageWords` — src/lib/reading.ts:58
- **What:** Splits a passage into words.
- **How:** `split(/\s+/)` + filter.
- **Cost:** O(len).
- **Verdict:** KEEP

### `numberWord` — src/lib/reading.ts:62
- **What:** 0–99 as English words (SF-27).
- **How:** Lookup tables.
- **Cost:** O(1).
- **Verdict:** KEEP

### `norm` — src/lib/reading.ts:67
- **What:** Lowercase, strip punctuation, digits → words.
- **How:** Regex + `numberWord`.
- **Cost:** O(len).
- **Verdict:** KEEP

### `wordScore` — src/lib/reading.ts:73
- **What:** 0..1 similarity of a heard word to a passage word.
- **How:** Normalise both, exact-match fast path, else `similarity` (edit distance).
- **Cost:** O(l²) on word lengths (~36 char ops).
- **Verdict:** KEEP

### `alignReading` — src/lib/reading.ts:85
- **What:** Edit-distance alignment of heard words to passage words, scoring each.
- **How:** (n+1)×(m+1) DP matrix with weighted sub/del/ins, then traceback re-computing `wordScore`.
- **Cost:** O(n·m·l²) ≈ 70k char ops for a ~45-word passage; sub-millisecond. `wordScore` recomputed in traceback is micro.
- **Verdict:** KEEP

### `scoreReading` — src/lib/reading.ts:118
- **What:** Accuracy and WPM from an alignment.
- **How:** `alignReading` + two filters + arithmetic.
- **Cost:** O(alignment).
- **Verdict:** KEEP

### `liveStatuses` — src/lib/reading.ts:128
- **What:** Live word highlighting with pending tail.
- **How:** Full `alignReading` per partial, finds last heard index, maps.
- **Cost:** O(n·m·l²) per partial (a few per second); fine at passage sizes.
- **Verdict:** KEEP

### `demoReadingOf` — src/lib/reading.ts:138
- **What:** A fake reading with one skip and one garble.
- **How:** Map over words with index rules.
- **Cost:** O(words).
- **Verdict:** KEEP

### `canSpeak` — src/lib/speech.ts:8
- **What:** Whether speechSynthesis exists.
- **How:** Feature checks.
- **Cost:** O(1).
- **Verdict:** KEEP

### `stopSpeaking` — src/lib/speech.ts:12
- **What:** Cancels speech and invalidates pending replies.
- **How:** Bumps `speakTurn`, `cancel()`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `pickVoice` — src/lib/speech.ts:17
- **What:** Best installed voice for a language (local preferred).
- **How:** `getVoices()` filter + preference order.
- **Cost:** O(voices) per call (tens); trivial.
- **Verdict:** KEEP

### `hasVoiceFor` — src/lib/speech.ts:27
- **What:** Whether the device has a voice for the language.
- **How:** `canSpeak` + `pickVoice`.
- **Cost:** O(voices).
- **Verdict:** KEEP

### `whenVoicesLoaded` — src/lib/speech.ts:41
- **What:** Runs a callback once the voice list is available (or after 700 ms) (SF-44).
- **How:** One-shot `voiceschanged` listener + timeout race, latched by `voicesLoaded`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `speak` — src/lib/speech.ts:61
- **What:** Speaks a phrase in the teacher's language, dropping stale replies.
- **How:** Turn counter, cancel, `whenVoicesLoaded` → `speakNow`, errors swallowed.
- **Cost:** O(1) plus voice scan.
- **Verdict:** KEEP

### `speakNow` — src/lib/speech.ts:75
- **What:** Builds and speaks the utterance, with English fallback.
- **How:** `pickVoice`, fallback swap, `SpeechSynthesisUtterance`, `synth.speak`.
- **Cost:** O(voices).
- **Verdict:** KEEP

### `sarvamLanguage` — src/lib/sarvamTranscribe.ts:38
- **What:** Mic setting → Sarvam language code (en left to auto-detect).
- **How:** Prefix match.
- **Cost:** O(1).
- **Verdict:** KEEP

### `cleanKeyterms` — src/lib/sarvamTranscribe.ts:46
- **What:** Dedups and trims key terms within Sarvam's limits (50 × 64 chars).
- **How:** Set of lowercase seen, ordered output, cap at 50.
- **Cost:** O(terms).
- **Verdict:** KEEP

### `transcribeWithSarvam` — src/lib/sarvamTranscribe.ts:59
- **What:** POSTs audio to Sarvam STT and returns transcript + detected language.
- **How:** FormData, AbortController timeout (20 s), `aiRoute` proxy, fetch, error-body parse, typed error mapping; timer cleared in `finally`.
- **Cost:** One network call; O(1) locally.
- **Verdict:** KEEP

### `set` — src/lib/serverSync.ts:61
- **What:** Patches sync state and notifies subscribers.
- **How:** Object spread + listener loop.
- **Cost:** O(listeners).
- **Verdict:** KEEP

### `getSyncState` — src/lib/serverSync.ts:66
- **What:** Returns current state.
- **How:** Direct return.
- **Cost:** O(1).
- **Verdict:** KEEP

### `useServerSync` — src/lib/serverSync.ts:70
- **What:** React subscription to sync state.
- **How:** `useSyncExternalStore`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `onPushed` — src/lib/serverSync.ts:82
- **What:** Subscribe to "class pushed".
- **How:** Set add/remove.
- **Cost:** O(1).
- **Verdict:** KEEP

### `onRemoteChange` — src/lib/serverSync.ts:87
- **What:** Subscribe to "classes replaced from server".
- **How:** Set add/remove.
- **Cost:** O(1).
- **Verdict:** KEEP

### `onSyncNotice` — src/lib/serverSync.ts:92
- **What:** Subscribe to teacher-facing notices.
- **How:** Set add/remove.
- **Cost:** O(1).
- **Verdict:** KEEP

### `notice` — src/lib/serverSync.ts:96
- **What:** Broadcasts a notice to listeners.
- **How:** Listener loop.
- **Cost:** O(listeners).
- **Verdict:** KEEP

### `loadQueue` — src/lib/serverSync.ts:100
- **What:** Reads the persisted op queue.
- **How:** `readJson` + shape filter.
- **Cost:** O(queue) incl. JSON parse; queue is small.
- **Verdict:** KEEP

### `saveQueue` — src/lib/serverSync.ts:104
- **What:** Persists the queue and refreshes `pending`.
- **How:** `writeJson` + Set of labels.
- **Cost:** O(queue).
- **Verdict:** KEEP

### `loadRevs` — src/lib/serverSync.ts:108
- **What:** Reads per-class server revisions.
- **How:** `readJson` + shape check.
- **Cost:** O(classes).
- **Verdict:** KEEP

### `saveRevs` — src/lib/serverSync.ts:112
- **What:** Persists revisions.
- **How:** `writeJson`.
- **Cost:** O(classes).
- **Verdict:** KEEP

### `enqueue` — src/lib/serverSync.ts:116
- **What:** Adds an op, deduping pushes, and schedules a flush.
- **How:** `loadQueue` + `some` + `saveQueue`.
- **Cost:** O(queue).
- **Verdict:** KEEP

### `hookWrites` — src/lib/serverSync.ts:131
- **What:** Queues an upload whenever a class/history/reading key is written.
- **How:** `onWriteSuccess` with three key regexes; for reading keys, parses the workbook to confirm the class exists locally.
- **Cost:** O(1) per write; the `readJson(classWorkbookKey(...))` parse happens only on reading-check saves (rare).
- **Verdict:** KEEP

### `classRenamed` — src/lib/serverSync.ts:141
- **What:** Queues a server rename.
- **How:** Rev check, filters stale pushes, appends rename op.
- **Cost:** O(queue).
- **Verdict:** KEEP

### `classDeleted` — src/lib/serverSync.ts:151
- **What:** Queues a server delete.
- **How:** Filter + conditional append.
- **Cost:** O(queue).
- **Verdict:** KEEP

### `withIds` — src/lib/serverSync.ts:176
- **What:** Puts a server copy on permanent student IDs with ID-keyed history.
- **How:** Strips `rev`, `ensureStudentIds`, `historyToIds`, reference-equality `converted` flag.
- **Cost:** O(workbook + history), per downloaded/conflicted class only.
- **Verdict:** KEEP

### `mergeReading` — src/lib/serverSync.ts:188
- **What:** Union of server and local reading checks by id, server wins.
- **How:** Set of server ids, filter local, concat + sort by time.
- **Cost:** O((s+l) log(s+l)).
- **Verdict:** KEEP

### `isReadingCheck` — src/lib/serverSync.ts:194
- **What:** Shape guard for a reading check.
- **How:** typeof checks.
- **Cost:** O(1).
- **Verdict:** KEEP

### `applyServerClass` — src/lib/serverSync.ts:204
- **What:** Saves the school's copy locally; returns how much this phone has that the school lacks.
- **How:** `applying` latch, `withIds`, save workbook/history, merge reading (changed-check via a `JSON.stringify` pair), ensure class list entry.
- **Cost:** O(class data) incl. two stringifies of the reading list; runs only when a class actually changed on the server.
- **Verdict:** KEEP

### `removeLocalClass` — src/lib/serverSync.ts:222
- **What:** Deletes a class locally under the `applying` latch.
- **How:** `deleteClassWorkbook` + filtered class list save.
- **Cost:** O(classes).
- **Verdict:** KEEP

### `mergeHistory` — src/lib/serverSync.ts:236
- **What:** Adds local-only marks to the server history; counts additions and disagreements.
- **How:** Copy server days, nested loop over local days × students with hash lookups.
- **Cost:** O(days × students) ≈ 15k ops, only on a 409 conflict.
- **Verdict:** KEEP

### `push` — src/lib/serverSync.ts:256
- **What:** Uploads one class; on 409 merges with the school copy and keeps a backup.
- **How:** Read workbook + history + reading from storage, PUT with baseRev; on conflict: backup to `conflictCopyKey`, `withIds` + `rekeyHistory` + `mergeHistory`, `applyServerClass`, re-enqueue, notify, audit-log.
- **Cost:** O(class data) JSON parse/stringify per push + one network call; conflict path roughly doubles that. Acceptable.
- **Verdict:** KEEP

### `runOp` — src/lib/serverSync.ts:302
- **What:** Executes one queued op (push / delete / rename).
- **How:** Dispatch; delete tolerates 404; rename re-lists classes to learn the new rev.
- **Cost:** 1–2 network calls.
- **Verdict:** KEEP

### `scheduleFlush` — src/lib/serverSync.ts:324
- **What:** Debounced flush (1.2 s).
- **How:** clearTimeout + setTimeout.
- **Cost:** O(1).
- **Verdict:** KEEP

### `flush` — src/lib/serverSync.ts:331
- **What:** Drains the op queue (renames/deletes first), then uploads the audit log.
- **How:** Loop: reload queue, pop op before running (conflict re-enqueues survive), retry-able errors re-queued at front, permanent refusals recorded in `blocked`; then `uploadAudit`.
- **Cost:** O(queue) iterations, each a small queue parse/stringify + network call. Fine.
- **Verdict:** KEEP

### `uploadAudit` — src/lib/serverSync.ts:379
- **What:** Uploads audit events the server has not seen, in batches of 200, remembering sent ids.
- **How:** Parses the sent-id array (up to 3000 ids) from localStorage into a Set, filters all events, POSTs batches; after each batch rebuilds a `live` Set of all event ids and rewrites the sent list.
- **Cost:** O(E) with a ~50–100 KB JSON parse + 3000 Set lookups on EVERY flush (every 30 s and ~1.2 s after each save), even when nothing is unsent; inside the loop, `live` (O(E)) is rebuilt per batch — O(E²/200) on a first full upload.
- **Verdict:** MINOR — cache the parsed sent-id set behind a raw-string compare (the same pattern audit.ts already uses), and hoist `live` out of the batch loop. Complexity: O(E) parse per flush → O(1) steady state; first upload O(E²/200) → O(E). Risks: none observable — the raw string is still re-read every call, so another tab's writes invalidate the cache; if a write fails after a successful POST, the ids stay in the in-memory set, which only prevents duplicate re-sends this session (an improvement). Requires adding `writeRaw` to the existing `./persist` import.

```ts
/** The sent-ids text this tab last wrote or read, so the 30-second flush does not re-parse ~3000 ids. */
let sentRawCache: string | null = null;
let sentIdsCache = new Set<string>();

function loadSentIds(): Set<string> {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(AUDIT_SENT_KEY);
  } catch {
    /* storage unavailable: treat as nothing sent */
  }
  if (raw === null) {
    sentRawCache = null;
    sentIdsCache = new Set();
  } else if (raw !== sentRawCache) {
    let v: unknown = null;
    try {
      v = JSON.parse(raw);
    } catch {
      v = null;
    }
    sentRawCache = raw;
    sentIdsCache = new Set(Array.isArray(v) ? (v as string[]) : []);
  }
  return sentIdsCache;
}

/** Uploads activity-log events the server has not received yet. */
export async function uploadAudit(): Promise<void> {
  const sent = loadSentIds();
  const all = getEvents();
  const unsent = all.filter((e) => !sent.has(e.id)).reverse(); // oldest first
  if (unsent.length === 0) return;
  // Only ids still in the local log need remembering.
  const live = new Set(all.map((e) => e.id));
  for (let i = 0; i < unsent.length; i += 200) {
    const batch = unsent.slice(i, i + 200);
    await api('audit', { method: 'POST', body: { events: batch } });
    for (const e of batch) sent.add(e.id);
    const out = JSON.stringify([...sent].filter((id) => live.has(id)));
    if (writeRaw(AUDIT_SENT_KEY, out)) {
      sentRawCache = out;
      sentIdsCache = sent;
    }
  }
}
```

### `pull` — src/lib/serverSync.ts:395
- **What:** Downloads classes changed on the server, removes deleted ones, and (headteacher) uploads local-only classes.
- **How:** GET class list; per class, skip when rev matches AND class is in the local list AND `readJson(classWorkbookKey(label))` is truthy; otherwise GET + `applyServerClass`; prune revs for classes gone from the server; notify; `flush()`.
- **Cost:** The skip check `readJson(classWorkbookKey(...))` JSON-parses the ENTIRE stored workbook (tens–hundreds of KB per class) for every unchanged class, on every pull — every 120 s, on every tab-focus (`visibilitychange`), and at login. With 6 classes that is up to ~1 MB of throwaway JSON.parse per pull; the one genuinely measurable waste in these files (several ms of main-thread time per pull on a low-end phone).
- **Verdict:** MINOR — the check only needs to know the local copy exists: read the raw string instead of parsing it. Complexity per pull: O(total workbook bytes parsed) → O(classes) `getItem` calls. Risk / behavior change: a stored workbook that exists but is corrupt (unparsable, or stored as JSON `null`) was previously re-downloaded by pull as a side effect of the truthiness check; with an existence check it is not (the `''`/`'null'` guards keep the common falsy cases, and the conflict path on push still repairs). Unlikely in practice but real — worth one test.

```ts
/** Downloads classes changed on the server; removes classes that were deleted or unassigned. */
export async function pull(role: 'teacher' | 'headteacher'): Promise<void> {
  if (!state.active || !sessionToken()) return;
  set({ busy: true });
  try {
    const { classes } = await api<{ classes: { label: string; rev: number }[] }>('classes');
    const pendingLabels = new Set(loadQueue().map((o) => (o.kind === 'rename' ? o.to : o.label)));
    const revs = loadRevs();
    const changed: string[] = [];
    const localLabels = new Set(loadClassList().map((c) => c.label));
    // Existence check only: parsing every unchanged workbook here cost a full JSON.parse per class per pull.
    const hasLocalCopy = (label: string): boolean => {
      try {
        const raw = window.localStorage.getItem(classWorkbookKey(label));
        return raw !== null && raw !== '' && raw !== 'null';
      } catch {
        return false;
      }
    };
    for (const meta of classes) {
      if (pendingLabels.has(meta.label)) continue;
      if (revs[meta.label] === meta.rev && localLabels.has(meta.label) && hasLocalCopy(meta.label)) continue;
      const { class: rec } = await api<{ class: ServerClass }>(`classes/${encodeURIComponent(meta.label)}`);
      // Reading checks taken on this phone that the school copy lacks are uploaded on top of it.
      if (applyServerClass(rec) > 0) enqueue({ kind: 'push', label: meta.label });
      revs[meta.label] = rec.rev;
      changed.push(meta.label);
    }
    const onServer = new Set(classes.map((c) => c.label));
    for (const label of Object.keys(revs)) {
      if (onServer.has(label) || pendingLabels.has(label)) continue;
      removeLocalClass(label);
      delete revs[label];
      changed.push(label);
    }
    saveRevs(revs);
    // The headteacher's phone uploads classes that exist only here (for example, made before the
    // school server was set up). Teachers cannot create classes on the server.
    if (role === 'headteacher') {
      for (const c of loadClassList()) if (!onServer.has(c.label) && revs[c.label] === undefined && !pendingLabels.has(c.label)) enqueue({ kind: 'push', label: c.label });
    }
    if (changed.length) remoteListeners.forEach((l) => l(changed));
    set({ offline: false, error: null, lastSyncAt: Date.now() });
  } catch (e) {
    if (e instanceof ApiError) set({ offline: e.status === 0, error: e.status === 0 ? null : e.message });
  } finally {
    set({ busy: false });
  }
  await flush();
}
```

### `onOnline` — src/lib/serverSync.ts:438
- **What:** Flush when the connection returns.
- **How:** Event handler calling `flush`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `onVisible` — src/lib/serverSync.ts:439
- **What:** Pull when the tab becomes visible.
- **How:** visibilityState check + `pull` (pull's cost audited above).
- **Cost:** O(1).
- **Verdict:** KEEP

### `startSync` — src/lib/serverSync.ts:444
- **What:** Starts sync: hooks writes, initial pull, 30 s flush / 120 s pull timers, online/visibility listeners.
- **How:** Guards on `serverMode`, sets state, `setInterval` × 2.
- **Cost:** O(1) setup.
- **Verdict:** KEEP

### `stopSync` — src/lib/serverSync.ts:457
- **What:** Stops timers and listeners on logout; queue stays.
- **How:** clearInterval/clearTimeout/removeEventListener.
- **Cost:** O(1).
- **Verdict:** KEEP

### `resetSyncForTests` — src/lib/serverSync.ts:467
- **What:** Test reset.
- **How:** stopSync + unhook + state reset.
- **Cost:** O(1).
- **Verdict:** KEEP

### `activityCsvFileName` — src/lib/audit.ts:141
- **What:** CSV file name using the phone's local date (SF-44).
- **How:** `toISODate` template.
- **Cost:** O(1).
- **Verdict:** KEEP

### `load` — src/lib/audit.ts:150
- **What:** Parses the stored audit log with shape filtering.
- **How:** `JSON.parse` + `Array.isArray` + filter.
- **Cost:** O(E) parse of up to 3000 events; runs at module load, and in `persist` only when the stored text changed (guarded by `lastSeenRaw`).
- **Verdict:** KEEP

### `mergeEvents` — src/lib/audit.ts:163
- **What:** Dedups two logs by id, newest-first, capped at 3000 (SF-09).
- **How:** Map keyed by id, stable sort on timestamp, slice.
- **Cost:** O((a+b) log(a+b)); only on cross-tab divergence.
- **Verdict:** KEEP

### `persist` — src/lib/audit.ts:173
- **What:** Writes the in-memory log, merging another tab's events first when storage changed.
- **How:** Raw `getItem` compared against `lastSeenRaw` (re-parse only on mismatch), `JSON.stringify` of all events, `writeRaw`.
- **Cost:** O(E) stringify + setItem (~0.5 MB at the 3000 cap) on every logged event. Inherent to single-key durable storage; the expensive re-parse is already skipped. Nothing cheaper preserves the durability and multi-tab merge guarantees without a storage redesign.
- **Verdict:** KEEP

### `pad` — src/lib/audit.ts:199
- **What:** Zero-pad.
- **How:** `padStart`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `auditTime` — src/lib/audit.ts:200
- **What:** "YYYY-MM-DD HH:MM:SS" local time.
- **How:** `toISODate` + pads.
- **Cost:** O(1).
- **Verdict:** KEEP

### `setAuditActor` — src/lib/audit.ts:205
- **What:** Records who is logged in.
- **How:** Module state assignment.
- **Cost:** O(1).
- **Verdict:** KEEP

### `logEvent` — src/lib/audit.ts:209
- **What:** Appends one audit event and persists.
- **How:** Builds the event, `[event, ...events].slice(0, 3000)` (O(E) copy), `persist()`, notifies listeners.
- **Cost:** O(E) array copy + O(E) stringify in `persist` per event; accepted trade-off of the one-key log, the former hot cost (re-parse) is gone.
- **Verdict:** KEEP

### `getEvents` — src/lib/audit.ts:230
- **What:** Returns the in-memory log.
- **How:** Direct return.
- **Cost:** O(1).
- **Verdict:** KEEP

### `resetAuditForTests` — src/lib/audit.ts:235
- **What:** Test reset.
- **How:** Clears module state.
- **Cost:** O(1).
- **Verdict:** KEEP

### `useAuditLog` — src/lib/audit.ts:241
- **What:** React subscription to the log.
- **How:** `useSyncExternalStore`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `show` — src/lib/audit.ts:252
- **What:** Cell value → display text, "(empty)" for blanks.
- **How:** Null check + String.
- **Cost:** O(1).
- **Verdict:** KEEP

### `describeMutation` — src/lib/audit.ts:255
- **What:** One readable audit line per cell change, with the student extracted.
- **How:** Regex/split on the row label, attendance special case, template.
- **Cost:** O(1) per mutation.
- **Verdict:** KEEP

### `describePlanForAudit` — src/lib/audit.ts:270
- **What:** Audit detail lines for a whole plan.
- **How:** Filter non-derived mutations, map `describeMutation`, append removals and SMS drafts.
- **Cost:** O(mutations).
- **Verdict:** KEEP

### `onWriteFailure` — src/lib/persist.ts:15
- **What:** Subscribe to write failures.
- **How:** Set add/remove.
- **Cost:** O(1).
- **Verdict:** KEEP

### `onWriteSuccess` — src/lib/persist.ts:20
- **What:** Subscribe to write successes.
- **How:** Set add/remove.
- **Cost:** O(1).
- **Verdict:** KEEP

### `isQuotaError` — src/lib/persist.ts:25
- **What:** Detects storage-quota exceptions across browsers.
- **How:** DOMException name/code checks.
- **Cost:** O(1).
- **Verdict:** KEEP

### `writeRaw` — src/lib/persist.ts:33
- **What:** The single localStorage write path, reporting failure/success (SF-16).
- **How:** setItem in try/catch, notify listener sets.
- **Cost:** O(bytes) + O(listeners).
- **Verdict:** KEEP

### `writeJson` — src/lib/persist.ts:45
- **What:** Stringify + `writeRaw`.
- **How:** try/catch around `JSON.stringify`.
- **Cost:** O(bytes).
- **Verdict:** KEEP

### `readJson` — src/lib/persist.ts:55
- **What:** getItem + parse, null on any failure.
- **How:** try/catch.
- **Cost:** O(bytes) parse per call (callers decide frequency; see `pull`).
- **Verdict:** KEEP

### `requestPersistentStorage` — src/lib/persist.ts:65
- **What:** Best-effort `navigator.storage.persist()`.
- **How:** Optional chaining in try/catch.
- **Cost:** O(1).
- **Verdict:** KEEP

---

| Function | Current approach | Verdict | Suggested approach | Expected gain |
|---|---|---|---|---|
| emptyDraft / draftInScope / attendanceCols | literals, equality, cached inspect | KEEP | — | — |
| draftRows | ~4 passes over ≤60 rows + dup Map | KEEP | — | — |
| setDraftMark | rebuild draftRows per tap | KEEP | — | — |
| markRestPresent / draftChangeCount / reviewDraft | draftRows + filters | KEEP | — | — |
| statusWord | scan status column per call | KEEP | — | — |
| mealsPlan / draftPlan | buildPlan; O(rows×changes) "after" rebuild | KEEP | — | — |
| attendanceState / mealsRecorded / hasMealsTab | draftRows counts; linear date find; flag | KEEP | — | — |
| studentKey / classifyStatus / attendanceColumns | O(1) helpers | KEEP | — | — |
| snapshotDay / recordDay / hydrateDay | single-pass row scans, immutable rebuild | KEEP | — | — |
| todayISO / atDate | date formatting | KEEP | — | — |
| pctText | round + cutoff guard | KEEP | — | — |
| attendanceFor | sort dates + per-day scans per student | KEEP | — | — |
| marksFor / computeRisks / parentMessage | linear scans once per render; regex templates | KEEP | — | — |
| reportDates / attendanceRegister | keys sort; S×D hash lookups per render | KEEP | — | — |
| rowMaxMarks / subjectStats / maxMarksRange | per-row passes | KEEP | — | — |
| smsOpened / smsSent / smsNotSent / smsWaiting | single map/filter | KEEP | — | — |
| detectSmsPlatform / smsPhone / smsLink | UA heuristics; regex; dedup+encode | KEEP | — | — |
| estimateSavedSeconds / formatSaved | few passes over mutations | KEEP | — | — |
| validation.ts (7 fns) | regex validators | KEEP | — | — |
| confirmText.ts (7 fns) | row filters + sentence assembly | KEEP | — | — |
| dates.ts (9 fns) | string/Date math, regex parse | KEEP | — | — |
| phrases.ts (6 fns) | table lookups + templates | KEEP | — | — |
| passageWords / numberWord / norm / wordScore | split / tables / edit distance | KEEP | — | — |
| alignReading / scoreReading / liveStatuses / demoReadingOf | O(n·m) weighted DP + traceback | KEEP | — | — |
| speech.ts (7 fns) | voice scan, one-shot listener, turn counter | KEEP | — | — |
| sarvamLanguage / cleanKeyterms / transcribeWithSarvam | prefix; Set dedup; fetch+timeout | KEEP | — | — |
| serverSync state/listener helpers (set…notice) | tiny Sets + spreads | KEEP | — | — |
| loadQueue / saveQueue / loadRevs / saveRevs / enqueue | small JSON read/write | KEEP | — | — |
| hookWrites / classRenamed / classDeleted | regex hooks + queue edits | KEEP | — | — |
| withIds / mergeReading / isReadingCheck / applyServerClass / removeLocalClass | ID conversion, Set union, latched saves | KEEP | — | — |
| mergeHistory | days×students hash merge (conflict only) | KEEP | — | — |
| push / runOp / scheduleFlush / flush | queued ops + conflict merge + debounce | KEEP | — | — |
| uploadAudit | parse 3000 sent ids per 30 s flush; rebuild `live` per batch | MINOR | raw-string cache for sent ids (audit.ts pattern) + hoist `live`, early return | O(E) parse per flush → O(1) steady state; first upload O(E²/200)→O(E) |
| pull | `readJson` parses every unchanged workbook every 120 s / tab-focus | MINOR | raw `getItem` existence check instead of full parse | up to ~1 MB throwaway JSON.parse per pull → O(classes) getItem; several ms per pull on low-end phones |
| onOnline / onVisible / startSync / stopSync / resetSyncForTests | handlers + timers | KEEP | — | — |
| activityCsvFileName / load / mergeEvents | name; guarded parse; Map dedup + sort | KEEP | — | — |
| persist | raw compare, stringify whole log per event | KEEP | — | — |
| auditTime / setAuditActor / getEvents / resetAuditForTests / useAuditLog / show / pad | trivial | KEEP | — | — |
| logEvent | prepend + cap 3000 + persist | KEEP | — | — |
| describeMutation / describePlanForAudit | regex label + map | KEEP | — | — |
| persist.ts (7 fns) | single write path + listener Sets | KEEP | — | — |
## src/components: VoiceHub · SheetViewer · DiffCard · AttendanceScreen · ClassPlanCard

### `longDate` — src/components/VoiceHub.tsx:27
- **What:** Formats an ISO date as "Mon 30 Nov 2026" for the home-screen header.
- **How:** Splits the ISO string, builds a `Date`, calls `toLocaleDateString('en-IN', …)`.
- **Cost:** O(1), but `toLocaleDateString` constructs a fresh `Intl.DateTimeFormat` on every call, and VoiceHub calls it once per render — i.e. on every toast/sync tick, since the single store hook re-renders the whole tree. Formatter construction is the one measurably slow Intl path on low-end Android (fractions of a ms to ~1 ms per call).
- **Verdict:** MINOR
- Better approach: hoist one shared `Intl.DateTimeFormat` and memoize per ISO string; output is spec-identical to `toLocaleDateString` with the same locale/options.

```ts
/** "Mon 30 Nov 2026" */
const LONG_DATE_FMT = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const longDateCache = new Map<string, string>();
function longDate(iso: string): string {
  const hit = longDateCache.get(iso);
  if (hit !== undefined) return hit;
  const [y, m, d] = iso.split('-').map(Number);
  const out = LONG_DATE_FMT.format(new Date(y, m - 1, d));
  longDateCache.set(iso, out);
  return out;
}
```

- Complexity: O(1) with per-call formatter construction → O(1) cache hit after the first call per date.
- Risks: cache grows one entry per distinct date viewed (bounded in practice); rendered output unchanged.

### `isDictatedReply` — src/components/VoiceHub.tsx:38
- **What:** Detects that a whole control word ("confirm", "haan") landed in one input event, i.e. dictation not typing.
- **How:** Length heuristics plus `detectCommand`.
- **Cost:** O(len of text), runs only on keystrokes into the box.
- **Verdict:** KEEP

### `wait` — src/components/VoiceHub.tsx:44
- **What:** Promise-wrapped `setTimeout` for demo pacing.
- **How:** One-liner.
- **Cost:** O(1).
- **Verdict:** KEEP

### `parseReadingCommand` — src/components/VoiceHub.tsx:50
- **What:** Parses "start reading check for Arjun, level 2" into a `ReadingPreset`, or null.
- **How:** Two regexes, strips filler, builds a throwaway roster array, `matchName`.
- **Cost:** O(n·len) over ≤60 names; only runs on submit, not per render.
- **Verdict:** KEEP

### `VoiceHub` — src/components/VoiceHub.tsx:66
- **What:** The teacher's home screen: class/date header, speak-or-type input, task rows, diff review, demos.
- **How:** Local state for mode/typing/meals/demo/transcript; refs to dodge stale closures (`submitRef`, `transcriptRef`); `useVoice` hook; `useMemo` for keyterms; derives attendance/meals status from the workbook each render; three render branches (reading / attendance / home).
- **Cost:** Per render O(n) over ≤60 students (`attendanceState`, `mealsRecorded`, roster map, `keyterms` join) plus a few hundred DOM elements — trivial at this scale. Re-renders on every store change (every toast/sync tick) because it receives the whole `store`; that is the architecture, and nothing here is heavy enough to need memo. The `more` array, task JSX and icon elements are per-render allocations that don't matter. `longDate` is the only per-tick cost worth trimming (see above).
- **Verdict:** KEEP

### `cancelAutoRun` — src/components/VoiceHub.tsx:115
- **What:** Clears the pending dictation auto-run timer.
- **How:** `clearTimeout` on a ref.
- **Cost:** O(1).
- **Verdict:** KEEP

### `submit` — src/components/VoiceHub.tsx:121
- **What:** Routes one utterance: reading command, answer to the open question, or the agent.
- **How:** Trims, checks `parseReadingCommand` against the roster, then `answerByVoice`, then `runAgent`; `submitRef` keeps voice callbacks fresh.
- **Cost:** O(n) over roster per submit; event-time only.
- **Verdict:** KEEP

### `playDemo` — src/components/VoiceHub.tsx:173
- **What:** Replays a scripted scenario word by word, then submits it.
- **How:** Async loop with `wait`, `setDemo` per word.
- **Cost:** O(words) state updates spread over ~1.4 s; each triggers a full-tree render, but that's the point of the animation and demos are rare.
- **Verdict:** KEEP

### `run` — src/components/VoiceHub.tsx:189
- **What:** Submits the typed transcript.
- **How:** Delegates to `submit`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `openTyping` — src/components/VoiceHub.tsx:339
- **What:** Opens the typing box and focuses it next tick.
- **How:** `setTyping` + `setTimeout(focus, 0)`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `TaskRow` — src/components/VoiceHub.tsx:706
- **What:** One daily-job row: icon, status line, action button.
- **How:** Pure presentational; optional `bare` skips the card wrapper.
- **Cost:** O(1) render, ~15 elements; re-renders with VoiceHub every tick — trivial, memo not warranted.
- **Verdict:** KEEP

### `ValueView` — src/components/SheetViewer.tsx:15
- **What:** Renders one cell value, with Present/Absent/AB pills.
- **How:** Three regex tests, pill or plain text.
- **Cost:** O(len) per cell; runs only when the memoized grid actually re-renders.
- **Verdict:** KEEP

### `SheetGrid` — src/components/SheetViewer.tsx:50
- **What:** The editable spreadsheet grid: rows, staged-cell previews, inline cell edit, column rename/add/remove, attendance toggles.
- **How:** `memo`-wrapped (already done); `useMemo` for the `stagedByCell` Map and `ghostRows`; local editing state; `focusKey` effect scrolls the first changed cell into view; `renderRow` builds each `<tr>`.
- **Cost:** O(rows × cols) per real render (≤ a few hundred cells) plus O(staged) for the maps and `focusKey` string. Thanks to memo + the stabilized props in SheetViewer, toast/sync ticks skip it; it re-draws only when sheet/staged/highlight/filters change, which is correct. The cell `key` embedding `highlight.nonce` deliberately remounts flashed cells to restart the CSS animation.
- **Verdict:** KEEP

### `commitEdit` — src/components/SheetViewer.tsx:88
- **What:** Validates and commits the in-progress cell edit.
- **How:** `validateCellEdit`, then `onUpdateCell` or `onValidationError`.
- **Cost:** O(1) per blur/Enter.
- **Verdict:** KEEP

### `renderRow` — src/components/SheetViewer.tsx:101
- **What:** Renders one table row (real or ghost) with per-cell staged/flash/edit states.
- **How:** Maps `sheet.columns`; Map lookups for staged cells; `firstAssigned` mutable flag picks the scroll target.
- **Cost:** O(cols) per row, O(1) per cell via `stagedByCell`. Re-created per grid render — fine, grid renders are already gated by memo.
- **Verdict:** KEEP

### `SheetViewer` — src/components/SheetViewer.tsx:359
- **What:** The workbook panel: tab bar, Attendance toolbar (date, counts, bulk actions), search/filter, the grid, SMS/Reports panels, confirm dialogs.
- **How:** `useMemo` for `schema` (cached `inspectWorkbook`), `sheet` (stable identity minus Student_ID), `stagedHere`, `visibleIndices`; `useCallback` for all grid handlers; effect resets filters on tab change.
- **Cost:** Re-renders on every store change (whole-tree architecture). Per render: O(tabs·mutations) for `stagedCount`, O(n) attendance count filters, tab-bar/toolbar JSX — all trivial at ≤60 rows. `visibleIndices` is O(rows×cols) but only recomputes when sheet/search/filter change. The expensive child is memo-gated, so per-tick cost is just the chrome.
- **Verdict:** KEEP

### `requestDeleteRow` — src/components/SheetViewer.tsx:382
- **What:** Asks before an unrecoverable row delete, else deletes.
- **How:** `useCallback`; `deleteRowWarning` on the live row.
- **Cost:** O(sheets) find per click; stable identity for the memoized grid.
- **Verdict:** KEEP

### `requestRemoveColumn` — src/components/SheetViewer.tsx:390
- **What:** Asks before removing a non-core column, else removes.
- **How:** `useCallback`; `coreColumns` + `removeColumnWarning`.
- **Cost:** O(cols) per click; stable identity.
- **Verdict:** KEEP

### `onUpdateCell` / `onAddColumn` / `onRenameColumn` / `onValidationError` — src/components/SheetViewer.tsx:400–403
- **What:** Thin `useCallback` adapters binding store actions to the active tab.
- **How:** One-line delegates.
- **Cost:** O(1); exist precisely to keep SheetGrid's memo effective.
- **Verdict:** KEEP

### `requestMarkAllPresent` — src/components/SheetViewer.tsx:404
- **What:** Confirms before "Mark all Present" overwrites recorded absences.
- **How:** Computes impact text, opens the dialog or runs directly.
- **Cost:** O(n) per click; recreated each render but only handed to a plain button, so identity doesn't matter.
- **Verdict:** KEEP

### `stagedCount` — src/components/SheetViewer.tsx:440
- **What:** Staged-change badge count per tab.
- **How:** Filters `plan.mutations` (or SMS drafts) per tab.
- **Cost:** O(tabs × mutations) per render — tens of items, trivial.
- **Verdict:** KEEP

### `PlainSummary` — src/components/DiffCard.tsx:30
- **What:** Plain-words summary of the staged plan: attendance, meals, then other sheets.
- **How:** Scans mutations to find the attendance sheet and meal cell, groups the rest in a Map (spread-per-insert), caps lists at 6.
- **Cost:** O(m²) worst case from the spread grouping, but m ≤ ~120 and it renders only while a preview is staged — negligible. Re-renders with DiffCard.
- **Verdict:** KEEP

### `TraceList` — src/components/DiffCard.tsx:86
- **What:** Renders the agent's pipeline trace as a dot list.
- **How:** Simple map over steps.
- **Cost:** O(steps); tiny.
- **Verdict:** KEEP

### `show` — src/components/DiffCard.tsx:106
- **What:** Renders a cell value or "(empty)".
- **How:** Ternary + String().
- **Cost:** O(1).
- **Verdict:** KEEP

### `AmbiguityBlock` — src/components/DiffCard.tsx:110
- **What:** "Which Ravi?" chooser with candidate chips and Skip.
- **How:** Maps candidates to chips calling `onFix`.
- **Cost:** O(candidates); renders only when an ambiguity exists.
- **Verdict:** KEEP

### `CustomMark` — src/components/DiffCard.tsx:143
- **What:** Inline form to enter a corrected mark within range.
- **How:** Local string state, numeric validation, submits a `setMark` fix.
- **Cost:** O(1) per keystroke; local state keeps keystrokes from touching the store.
- **Verdict:** KEEP

### `WarningBlock` — src/components/DiffCard.tsx:177
- **What:** One plan warning with its fix buttons and optional custom-mark form.
- **How:** Tone-to-style lookup, maps fixes.
- **Cost:** O(fixes); trivial.
- **Verdict:** KEEP

### `DiffLine` — src/components/DiffCard.tsx:206
- **What:** One mutation as `[Tab] Row → Column: old → new` with flags.
- **How:** Pure presentational, ~12 elements.
- **Cost:** O(1) each; up to ~120 instances inside DiffCard while staged.
- **Verdict:** KEEP

### `SmsDraftBlock` — src/components/DiffCard.tsx:234
- **What:** One editable parent-SMS draft: language radios, textarea, remove.
- **How:** Controlled textarea writing through `onEdit` to the store (each keystroke re-renders the app — inherent to the one-store design, and drafts are few).
- **Cost:** O(1) render; few instances.
- **Verdict:** KEEP

### `Tile` — src/components/DiffCard.tsx:287
- **What:** One big-number stat tile.
- **How:** Pure presentational.
- **Cost:** O(1).
- **Verdict:** KEEP

### `StatTiles` — src/components/DiffCard.tsx:298
- **What:** The two-second summary row: present/absent/meals/SMS counts plus absent names.
- **How:** Reads `plan.stats`, renders ≤4 Tiles.
- **Cost:** O(absentNames) join; trivial.
- **Verdict:** KEEP

### `DiffCard` — src/components/DiffCard.tsx:329
- **What:** The pending-diff confirmation card: summary, questions, warnings, structural changes, removals, full mutation list, SMS drafts, confirm/cancel.
- **How:** Groups mutations into a Map per render (spread-per-insert), derives blocker counts, renders sections conditionally; `<details>` holds the full list.
- **Cost:** O(m²) worst-case grouping (m ≤ ~120, negligible) and up to a few hundred elements reconciled. Not memoized, so it re-renders on every toast/sync tick while a preview is open — but VoiceHub passes inline arrows (`onDiscard`, `onEditTranscript`), so `memo` alone would never bail out; making it pay would mean stabilizing those in VoiceHub too (stale-props risk around `staged.transcript`), for a card that exists only during a short review window. Considered and rejected: not worth the regression risk.
- **Verdict:** KEEP

### `StatusIcon` — src/components/AttendanceScreen.tsx:17
- **What:** Check / X / dashed-circle icon for a draft status.
- **How:** Three-way branch.
- **Cost:** O(1).
- **Verdict:** KEEP

### `AttendanceScreen` — src/components/AttendanceScreen.tsx:23
- **What:** Tap-to-mark attendance: summary, search, filter tabs, student list, sticky save bar, review dialog.
- **How:** `useMemo(draftRows, [workbook, draft])`; derives present/absent/unmarked with filter passes; `shown` filtered per render; local filter/query/reviewing state.
- **Cost:** O(n) per render across 3–4 passes over ≤60 rows plus ≤60 list items reconciled; re-renders on every store change while open (whole-tree architecture) — all trivial at this scale. `draftRows` recomputes only when workbook/draft change.
- **Verdict:** KEEP

### `BackBar` — src/components/AttendanceScreen.tsx:194
- **What:** Back button plus title/subtitle header.
- **How:** Pure presentational.
- **Cost:** O(1).
- **Verdict:** KEEP

### `MarkButton` — src/components/AttendanceScreen.tsx:209
- **What:** One Present/Absent toggle button.
- **How:** Tone/active class lookup; `aria-pressed`.
- **Cost:** O(1) each, ≤120 instances; re-renders with the list — trivial, memo would need stable `onClick` (currently inline arrows) for no measurable gain.
- **Verdict:** KEEP

### `ReviewDialog` — src/components/AttendanceScreen.tsx:228
- **What:** Modal that reviews the attendance draft (absent / newly present / corrections / unmarked) with an optional meals field, then saves.
- **How:** `useMemo(reviewDraft, [workbook, store.draft, attendanceDate])`; `useModalFocus` for trap/escape; local meals state with validation.
- **Cost:** O(n) review computation memoized; render is ≤60 list items. Re-renders on store ticks while open and on each meals keystroke — trivial. Note `emptyDraft(...)` is evaluated as an argument on every render even though `reviewDraft` is memoized; harmless allocation.
- **Verdict:** KEEP

### `person` — src/components/AttendanceScreen.tsx:240
- **What:** "Name (detail)" label for a draft row.
- **How:** Template string.
- **Cost:** O(1).
- **Verdict:** KEEP

### `ClassPlanCard` — src/components/ClassPlanCard.tsx:6
- **What:** Multi-grade sidecar card: another class's changes confirmed with the main card.
- **How:** Filters warnings, renders transcript quote, `StatTiles`, ambiguity and warning blocks.
- **Cost:** O(warnings + ambiguities) per render; renders only while a multi-class preview is staged, few elements. Re-renders with VoiceHub per tick — trivial.
- **Verdict:** KEEP

| Function | Current approach | Verdict | Suggested approach | Expected gain |
|---|---|---|---|---|
| `longDate` | `toLocaleDateString` per call (new Intl formatter every render tick) | MINOR | Shared `Intl.DateTimeFormat` + per-ISO memo cache | Removes ~0.1–1 ms Intl construction from every toast/sync-tick render on low-end phones |
| `isDictatedReply` | Length heuristic + `detectCommand` | KEEP | — | — |
| `wait` | Promise-wrapped timeout | KEEP | — | — |
| `parseReadingCommand` | Regex + filler strip + `matchName` on submit | KEEP | — | — |
| `VoiceHub` | Single store-driven home screen, refs for stale closures | KEEP | — | — |
| `cancelAutoRun` | clearTimeout on ref | KEEP | — | — |
| `submit` | Route utterance: reading / answer / agent | KEEP | — | — |
| `playDemo` | Word-by-word async animation | KEEP | — | — |
| `run` | Delegate to `submit` | KEEP | — | — |
| `openTyping` | setState + deferred focus | KEEP | — | — |
| `TaskRow` | Pure presentational row | KEEP | — | — |
| `ValueView` | Regex-styled cell pill | KEEP | — | — |
| `SheetGrid` | `memo` + memoized staged map/ghost rows (already optimized) | KEEP | — | — |
| `commitEdit` | Validate then commit cell edit | KEEP | — | — |
| `renderRow` | Per-row map over columns, Map lookups | KEEP | — | — |
| `SheetViewer` | Memoized sheet/handlers feeding memo grid (already optimized) | KEEP | — | — |
| `requestDeleteRow` | useCallback + confirm-first delete | KEEP | — | — |
| `requestRemoveColumn` | useCallback + core-column guard | KEEP | — | — |
| `onUpdateCell`/`onAddColumn`/`onRenameColumn`/`onValidationError` | useCallback adapters | KEEP | — | — |
| `requestMarkAllPresent` | Impact check then dialog or run | KEEP | — | — |
| `stagedCount` | Per-tab filter of plan mutations | KEEP | — | — |
| `PlainSummary` | Scan + Map grouping of mutations | KEEP | — | — |
| `TraceList` | Map over trace steps | KEEP | — | — |
| `show` | Empty-or-string ternary | KEEP | — | — |
| `AmbiguityBlock` | Candidate chips → `onFix` | KEEP | — | — |
| `CustomMark` | Local-state numeric form | KEEP | — | — |
| `WarningBlock` | Tone-styled warning + fix buttons | KEEP | — | — |
| `DiffLine` | One mutation line | KEEP | — | — |
| `SmsDraftBlock` | Controlled SMS draft editor | KEEP | — | — |
| `Tile` | Stat tile | KEEP | — | — |
| `StatTiles` | ≤4 tiles from plan.stats | KEEP | — | — |
| `DiffCard` | Unmemoized review card, Map grouping per render | KEEP (memo rejected: unstable VoiceHub props, transient card) | — | — |
| `StatusIcon` | Three-way icon branch | KEEP | — | — |
| `AttendanceScreen` | Memoized `draftRows` + per-render filters over ≤60 rows | KEEP | — | — |
| `BackBar` | Presentational header | KEEP | — | — |
| `MarkButton` | Toggle button pair per student | KEEP | — | — |
| `ReviewDialog` | Memoized `reviewDraft` + modal focus hook | KEEP | — | — |
| `person` | Label template | KEEP | — | — |
| `ClassPlanCard` | Reuses DiffCard blocks for the extra class | KEEP | — | — |
## src: App · main · remaining components · hooks

### `useIsDesktop` — /home/user/shikshaflow/src/App.tsx:34
- **What:** Hook reporting whether the viewport is at the `lg` breakpoint.
- **How:** `useSyncExternalStore` subscribing to a `matchMedia` change event; snapshot re-queries `window.matchMedia(...).matches`; server snapshot `false`.
- **Cost:** O(1); allocates a fresh MediaQueryList per snapshot read — trivial, fires only on breakpoint crossings.
- **Verdict:** KEEP

### `App` — /home/user/shikshaflow/src/App.tsx:46
- **What:** Root component: auth gating, role scoping, layout, and mounting of all lazy modals.
- **How:** One store hook + `useAuth`; ~10 `useState` flags for modal visibility; `useLayoutEffect` to start the session pre-paint; conditional lazy modals in a single `Suspense`; early-return screens for no-user / no-class / class-switch states.
- **Cost:** Per render O(classes) (`classesFor`, `visibleClasses.map`, joins) — trivial. Re-renders on every store change (store hook drives the tree by design); children unmemoized but the heavy grid (`SheetViewer`) mounts once per layout. Note: `setAuditActor` at line 57 is a render-phase side effect (runs twice under StrictMode); idempotent so harmless, but worth knowing.
- **Verdict:** KEEP

### `handleUpload` — /home/user/shikshaflow/src/App.tsx:88
- **What:** Reads an uploaded workbook file and stages it for the ImportDialog.
- **How:** `useCallback` around `store.readWorkbookFile`, sets `pendingUpload`.
- **Cost:** O(file) in the lib; the callback itself O(1).
- **Verdict:** KEEP

### `openPanel` — /home/user/shikshaflow/src/App.tsx:96
- **What:** Opens the sheet/sms/reports panel and selects the right workbook tab.
- **How:** `useCallback`; `inspectWorkbook(workbook)` to find marks/diary tab names, then `setActiveTab` + `setPanel`.
- **Cost:** O(sheets) per invocation; invoked on tap only.
- **Verdict:** KEEP

### `closeSettings` / `closeManage` / `closeMenu` / `cancelUpload` / `cancelReset` — /home/user/shikshaflow/src/App.tsx:106–110
- **What:** Stable one-line state setters for closing modals.
- **How:** `useCallback(() => setX(...), [])`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `requestReset` — /home/user/shikshaflow/src/App.tsx:112
- **What:** Opens the clear-register confirm, headteacher only.
- **How:** `useCallback` gated on `user?.role`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `logout` — /home/user/shikshaflow/src/App.tsx:137
- **What:** Clears session state and all open UI, then logs out.
- **How:** `useCallback`; store clears + 7 setState calls + `auth.logout()`.
- **Cost:** O(1) (React batches the setStates).
- **Verdict:** KEEP

### module bootstrap — /home/user/shikshaflow/src/main.tsx:12
- **What:** No named functions; module-level startup: migrations, persistent-storage request, server detection, root render, xlsx preload, SW registration.
- **How:** `runMigrations()` before first read; render deferred behind `detectServer().finally`; SW registered on `load` in hosted PROD builds only.
- **Cost:** One-time; `.finally` guarantees render even if detection rejects.
- **Verdict:** KEEP

### `isAbsentLine` — /home/user/shikshaflow/src/components/ActivityLog.tsx:21
- **What:** Detects "→ absent/A" detail lines on attendance details.
- **How:** Boolean flag + regex test.
- **Cost:** O(line length) per call.
- **Verdict:** KEEP

### `touchesAttendance` — /home/user/shikshaflow/src/components/ActivityLog.tsx:23
- **What:** Whether an event is attendance-related.
- **How:** Group lookup or `details.some(d.attendance)`.
- **Cost:** O(details).
- **Verdict:** KEEP

### `ActivityLog` — /home/user/shikshaflow/src/components/ActivityLog.tsx:28
- **What:** Modal showing the filtered, grouped, expandable audit log with CSV export.
- **How:** `useAuditLog()` source; `useMemo` for role-scoped events, people and classes; plain per-render `filter` for `shown`; renders at most `shown.slice(0, 400)` rows with sticky day headers; `useModalFocus` for a11y.
- **Cost:** Per render O(E×D) over ≤3000 events (lowercased `includes` on summary/actor/details) — tens of thousands of cheap string ops, low single-digit ms. `shown` is not memoized, so an expand/collapse tap re-filters; at this scale that is below perceptibility, and the 400-row render cap dominates. Mounted only while open.
- **Verdict:** KEEP

### `matchesQuery` — /home/user/shikshaflow/src/components/ActivityLog.tsx:75
- **What:** Case-insensitive substring match against the trimmed query.
- **How:** Closure over pre-lowered `q`; `text.toLowerCase().includes(q)`.
- **Cost:** O(text) per call.
- **Verdict:** KEEP

### `focusLines` — /home/user/shikshaflow/src/components/ActivityLog.tsx:86
- **What:** Picks the detail lines worth previewing for a collapsed event (absent lines / query hits).
- **How:** `details.filter` with group/query predicates.
- **Cost:** O(details) per rendered event (≤400 events).
- **Verdict:** KEEP

### `exportCsv` — /home/user/shikshaflow/src/components/ActivityLog.tsx:89
- **What:** Downloads the currently shown events as a formula-safe CSV.
- **How:** Builds row arrays (one per detail line), `csvSafe` + quote-escaping, Blob + object URL + synthetic anchor click, revoke after 1 s.
- **Cost:** O(shown×details) on click only.
- **Verdict:** KEEP

### `ServerLogCheck` — /home/user/shikshaflow/src/components/ActivityLog.tsx:243
- **What:** Headteacher button to verify the server's hash-chained audit log.
- **How:** Local `result`/`bad` state; renders a button plus a status line.
- **Cost:** O(1) render.
- **Verdict:** KEEP

### `check` — /home/user/shikshaflow/src/components/ActivityLog.tsx:246
- **What:** Calls `audit/verify` and formats the intact/tampered/unreachable outcome.
- **How:** Async `api` call in try/catch setting the two states.
- **Cost:** One network call per tap.
- **Verdict:** KEEP

### `ConfirmDialog` — /home/user/shikshaflow/src/components/ConfirmDialog.tsx:20
- **What:** Portal-rendered confirm dialog with focus trap; backdrop/Escape cancel.
- **How:** `createPortal` to `document.body`; `useModalFocus`; `useId` for aria wiring; `data-autofocus` on Cancel so a stray Enter never confirms; `stopPropagation` so the backdrop click doesn't bubble into the modal behind.
- **Cost:** O(1); renders null while closed.
- **Verdict:** KEEP

### `Header` — /home/user/shikshaflow/src/components/Header.tsx:16
- **What:** Top bar: class switcher/title, user name, sync badge, offline pill, menu button.
- **How:** Pure props render; `<select>` when more than one class.
- **Cost:** O(classes) per render; unmemoized so it re-renders with App — trivial subtree.
- **Verdict:** KEEP

### `HeadteacherView` — /home/user/shikshaflow/src/components/HeadteacherView.tsx:12
- **What:** School-overview modal: per-class summaries, action list, totals, read-aloud.
- **How:** `useMemo` builds summaries (live workbook for the active class, storage loads for the rest) keyed on open/store slices; `schoolTotals`; `actions` flatMap per render; `useModalFocus`.
- **Cost:** Summary memo O(classes × class size + storage reads) — only when inputs change; per render O(classes) for actions/totals. Mounted only while open.
- **Verdict:** KEEP

### `markedBy` — /home/user/shikshaflow/src/components/HeadteacherView.tsx:32
- **What:** "Updated by Lakshmi Ma'am · 09:12" — latest commit today for a class, from the sync log.
- **How:** Linear `store.syncLog.find` with a `split(', ').includes` per entry; plain closure, invoked **twice per class** in JSX (line 143: once as the guard, once for the text).
- **Cost:** O(2 × classes × |syncLog| × labels-per-entry) per render; recomputed on every modal re-render.
- **Verdict:** MINOR — build a label→string map once per sync-log change and look it up; also removes the duplicated JSX call. Replace lines 31–37 with:

```tsx
  /** Latest commit today per class, for "Marked by Lakshmi Ma'am · 09:12". */
  const markedByMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const x of store.syncLog) {
      if (x.kind !== 'commit' || !x.at.startsWith(today)) continue;
      for (const label of (x.classLabel ?? '').split(', ')) {
        if (label && !m.has(label)) m.set(label, `${x.by ? `${x.by} · ` : ''}${x.at.slice(11, 16)}`);
      }
    }
    return m;
  }, [store.syncLog, today]);
  const markedBy = (label: string): string | null => markedByMap.get(label) ?? null;
```

`useMemo` is already imported; the hook sits before the `if (!open) return null` early return at line 40, so hook order is unchanged; call sites keep the same signature. Complexity: O(2·C·L) per render → O(L) per sync-log change + O(1) lookups. Risks: the memo assumes `store.syncLog` is replaced immutably on change (true of this store's pattern); if it were ever mutated in place the Map would go stale where the old code would not — that is the stale-input risk, named. Semantics preserved: first matching entry per label wins, same as `.find` on the newest-first log.

### `openClass` — /home/user/shikshaflow/src/components/HeadteacherView.tsx:43
- **What:** Switches to a class (if not active) and closes the overview.
- **How:** Guarded `store.switchClass` + `onClose`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `ImportDialog` — /home/user/shikshaflow/src/components/ImportDialog.tsx:28
- **What:** Import-confirmation dialog: class choice, column mapping, facts, duplicate refusal.
- **How:** `useEffect` seeds mapping/choice per upload; `useMemo` for `mapped`, `review`, and `facts` (schema inspection, sample rows, duplicates); renders mapping selects and warning list; `useModalFocus`.
- **Cost:** Memos O(rows) on upload/mapping change; per render O(columns + sheets). Mounted only while an upload is pending.
- **Verdict:** KEEP

### `initials` — /home/user/shikshaflow/src/components/LoginScreen.tsx:7
- **What:** Two-letter avatar initials, stripping "Ma'am/Sir".
- **How:** Regex strip, split, map-first-chars, slice, uppercase.
- **Cost:** O(name) per user per render — trivial.
- **Verdict:** KEEP

### `LoginScreen` — /home/user/shikshaflow/src/components/LoginScreen.tsx:18
- **What:** Shared-phone login: profile picker then PIN pad with lockout countdown.
- **How:** Local state for picked/pin/error/lock; 500 ms interval only while locked; keyboard effect **without a dependency array** (re-subscribes each render so `press`/`confirm` closures are never stale — deliberate and cheap); auto-submit when the known PIN length is reached.
- **Cost:** O(users) render for the picker, O(1) for the pad; re-renders at 2 Hz only during lockout. Listener re-attach per render is O(1).
- **Verdict:** KEEP

### `submit` — /home/user/shikshaflow/src/components/LoginScreen.tsx:40
- **What:** Checks the PIN with `auth.login`; handles wrong/locked/offline and PIN-length invalidation.
- **How:** Async handler setting checking/error/locked state; forgets remembered PIN length on server-mode failure.
- **Cost:** O(1) + one auth call.
- **Verdict:** KEEP

### `press` — /home/user/shikshaflow/src/components/LoginScreen.tsx:64
- **What:** Appends a digit; auto-submits at the known length.
- **How:** Guard on checking/locked/max; `setPin` then conditional `submit`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `confirm` — /home/user/shikshaflow/src/components/LoginScreen.tsx:71
- **What:** OK button: submits a valid PIN when the length is unknown.
- **How:** Guard + `void submit(pin)`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `back` — /home/user/shikshaflow/src/components/LoginScreen.tsx:88
- **What:** Returns from PIN pad to the profile list, clearing state.
- **How:** Four setState calls.
- **Cost:** O(1).
- **Verdict:** KEEP

### `SetupSchool` — /home/user/shikshaflow/src/components/LoginScreen.tsx:227
- **What:** First-run form creating the headteacher account with the server setup code.
- **How:** Controlled form; inline async `onSubmit` with PIN validation and busy flag; message when `SETUP_TOKEN` is absent.
- **Cost:** O(1); renders once per keystroke in its three fields.
- **Verdict:** KEEP

### `studentsFromWorkbook` — /home/user/shikshaflow/src/components/ManageModal.tsx:62
- **What:** Seeds the student editor rows from the Attendance sheet.
- **How:** Map over rows into `{roll, name, phone, _id, sid, origName}`.
- **Cost:** O(n), n ≤ 60; called once via lazy `useState` initializer.
- **Verdict:** KEEP

### `StudentsTab` — /home/user/shikshaflow/src/components/ManageModal.tsx:75
- **What:** Editable roster: add/remove/rename students, phone validation, save-to-workbook.
- **How:** Row array state; per-field error map; two-tap delete; scroll-into-view on add.
- **Cost:** O(n) render; each keystroke re-renders the whole row list (n ≤ 60 inputs — fine). Modal-only.
- **Verdict:** KEEP

### `update` — /home/user/shikshaflow/src/components/ManageModal.tsx:82
- **What:** Edits one field of one row and clears its error.
- **How:** Map-copy of rows; phone sanitization.
- **Cost:** O(n) per keystroke — fine at n ≤ 60.
- **Verdict:** KEEP

### `addStudent` — /home/user/shikshaflow/src/components/ManageModal.tsx:93
- **What:** Appends a blank row with the next free roll number.
- **How:** `reduce` for max roll; `setTimeout` scroll.
- **Cost:** O(n) per tap.
- **Verdict:** KEEP

### `removeStudent` — /home/user/shikshaflow/src/components/ManageModal.tsx:102
- **What:** Removes a row after the inline confirm, keeping other rolls.
- **How:** Filter by index; clears errors.
- **Cost:** O(n) per tap.
- **Verdict:** KEEP

### `handleSave` — /home/user/shikshaflow/src/components/ManageModal.tsx:110
- **What:** Validates all rows, rebuilds Attendance and Marks_PMR rows preserving status/marks across renames, logs an audit diff, commits.
- **How:** Validation pass with duplicate-name set; `byOriginal` does a `find` into the old sheet per student (O(n²)); before/after Maps for the audit diff; `store.renameStudents` + `loadUploadedWorkbook`.
- **Cost:** O(n²) with n ≤ 60 → ≤ ~3.6k comparisons, once per save tap — negligible.
- **Verdict:** KEEP

### `ClassesTab` — /home/user/shikshaflow/src/components/ManageModal.tsx:309
- **What:** List/create/rename/delete/switch classes.
- **How:** Local edit/confirm state per label; inline rename input with Enter/Escape handling.
- **Cost:** O(classes) render; modal-only.
- **Verdict:** KEEP

### `handleSwitch` — /home/user/shikshaflow/src/components/ManageModal.tsx:331
- **What:** Switch active class and close. **How:** Two calls. **Cost:** O(1).
- **Verdict:** KEEP

### `handleCreate` — /home/user/shikshaflow/src/components/ManageModal.tsx:336
- **What:** Validates and creates a class. **How:** `validateClassLabel` then `store.createClass`. **Cost:** O(classes).
- **Verdict:** KEEP

### `handleRename` — /home/user/shikshaflow/src/components/ManageModal.tsx:351
- **What:** Validates and applies a class rename, notifying auth via callback. **How:** Validation against other labels; `store.renameClass` + `onClassRenamed`. **Cost:** O(classes).
- **Verdict:** KEEP

### `handleDelete` — /home/user/shikshaflow/src/components/ManageModal.tsx:368
- **What:** Deletes a class, updates staff assignments, closes if it was active. **How:** Three calls + conditional close. **Cost:** O(1).
- **Verdict:** KEEP

### `SubjectsTab` — /home/user/shikshaflow/src/components/ManageModal.tsx:513
- **What:** Edit Marks_PMR subject columns and max marks.
- **How:** Derives initial subjects/max from the sheet at mount (plain consts feeding `useState` initial values); list + add/remove; save via `store.updateMarksSchema`.
- **Cost:** O(columns) at mount, O(subjects) render; modal-only.
- **Verdict:** KEEP

### `addSubject` / `removeSubject` / `handleSave` (subjects) — /home/user/shikshaflow/src/components/ManageModal.tsx:527,540,545
- **What:** Validate+append subject; filter one out; validate max marks and commit schema.
- **How:** Straight state updates; underscore-normalizes names.
- **Cost:** O(subjects) each.
- **Verdict:** KEEP

### `SheetsTab` — /home/user/shikshaflow/src/components/ManageModal.tsx:637
- **What:** Inspect/edit tab columns, create tabs, delete non-core tabs/columns with data-loss confirms.
- **How:** Selected-sheet state; `pending` confirm payload holding a `run` closure; `ConfirmDialog` reuse.
- **Cost:** O(columns + sheets) render; modal-only.
- **Verdict:** KEEP

### `ask` — /home/user/shikshaflow/src/components/ManageModal.tsx:658
- **What:** Runs a destructive action directly, or stages it behind a confirm when data would be lost.
- **How:** Stores `{question, confirmLabel, run}` or calls `run()`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `handleAddSheet` / `handleAddCol` — /home/user/shikshaflow/src/components/ManageModal.tsx:645,663
- **What:** Create a tab from name + comma-separated columns; add a column to the active sheet.
- **How:** Split/trim/underscore; store calls.
- **Cost:** O(columns).
- **Verdict:** KEEP

### `ManageModal` — /home/user/shikshaflow/src/components/ManageModal.tsx:793
- **What:** Shell with tab strip hosting the four tabs.
- **How:** `tab` state reset on open; role-gates the Classes tab; `useModalFocus`; mounts only the active tab's component.
- **Cost:** O(1) shell; tab content mounts fresh per switch (each tab re-derives from the workbook — intended, keeps edits isolated).
- **Verdict:** KEEP

### `MenuDrawer` — /home/user/shikshaflow/src/components/MenuDrawer.tsx:31
- **What:** Slide-in menu with role-gated items, file-open input, and the demo-load confirm.
- **How:** Hidden `<input type=file>` via ref; returns just the (closed) ConfirmDialog while the drawer is closed so the demo question survives the drawer closing; `useModalFocus`.
- **Cost:** O(items) render; near-null while closed.
- **Verdict:** KEEP

### `requestDemo` — /home/user/shikshaflow/src/components/MenuDrawer.tsx:36
- **What:** Loads demo classes directly, or asks first when real classes would be overwritten.
- **How:** Server-mode short-circuit; `demoLoadWarning` over labels (falling back to a storage read).
- **Cost:** O(classes) + possible storage read per tap.
- **Verdict:** KEEP

### `item` — /home/user/shikshaflow/src/components/MenuDrawer.tsx:60
- **What:** Renders one menu row and auto-closes the drawer on tap.
- **How:** JSX factory helper taking icon/label/handler/flags.
- **Cost:** O(1) per item per render.
- **Verdict:** KEEP

### `NoiseMeter` — /home/user/shikshaflow/src/components/NoiseMeter.tsx:22
- **What:** 18-segment voice-clarity bar: live mic level while recording, SNR of the last recording after.
- **How:** Pure props math (fill fraction, lit count, tone/state strings); `Array.from(18)` segments with per-segment color thresholds; `role="meter"` aria values.
- **Cost:** O(18) per render; re-renders at the parent's mic-level update rate while recording — 18 spans is well within budget. No memo needed.
- **Verdict:** KEEP

### `wait` — /home/user/shikshaflow/src/components/ReadingCheck.tsx:17
- **What:** Promise-wrapped `setTimeout`. **How:** One-liner. **Cost:** O(1).
- **Verdict:** KEEP

### `ReadingCheck` — /home/user/shikshaflow/src/components/ReadingCheck.tsx:25
- **What:** Oral reading check: passage display with per-word coloring, record/score/save flow, demo mode.
- **How:** `useMemo` for names; `useVoice` in long-form mode; per-render `PASSAGES.filter`, `passageWords`, and `liveStatuses(passage, live)` during live transcription (word alignment per interim update).
- **Cost:** Per interim update O(passage words × heard words) alignment on ~50-word passages — thousands of ops per update, fine. Demo mode re-renders once per word (capped ~4.5 s total).
- **Verdict:** KEEP

### `finish` — /home/user/shikshaflow/src/components/ReadingCheck.tsx:53
- **What:** Scores the heard text, stores the check (unless demo), speaks encouragement.
- **How:** `scoreReading` + id/timestamp; conditional `store.addReadingCheck`.
- **Cost:** O(words) once per reading.
- **Verdict:** KEEP

### `start` — /home/user/shikshaflow/src/components/ReadingCheck.tsx:77
- **What:** Clears last result and toggles the recorder. **How:** Phase guard + `voice.toggle()`. **Cost:** O(1).
- **Verdict:** KEEP

### `playDemo` — /home/user/shikshaflow/src/components/ReadingCheck.tsx:86
- **What:** Animates a fake ~58 wpm reading word by word, then scores it unsaved.
- **How:** Async loop with awaited `wait` per word, `setLive` progressive join.
- **Cost:** O(words²) string joins over the demo (~50 words) — trivial; UI-paced anyway.
- **Verdict:** KEEP

### `ReportsPanel` — /home/user/shikshaflow/src/components/ReportsPanel.tsx:11
- **What:** Printable class summary: KPI tiles, cumulative attendance register, subject analytics.
- **How:** `useMemo` for students, recorded dates, per-student stats, subject columns/stats, max-marks range; per-render O(n) today-present count; two tables.
- **Cost:** Memos O(students × days + marks rows) on data change; render O(students + subjects) rows. Panel-only mount.
- **Verdict:** KEEP

### `RiskCard` — /home/user/shikshaflow/src/components/RiskCard.tsx:8
- **What:** "Needs attention" card listing at-risk students with call/WhatsApp links.
- **How:** `useClassInsights` (memoized); shows 3 or all; per shown row `students.find` + `parentMessage` + `contactLinks`.
- **Cost:** O(R×N) per render with R, N ≤ 60 — ≤ ~3.6k ops; always mounted but re-renders only with store changes. A `Map` would be O(R+N) but the win is unmeasurable here.
- **Verdict:** KEEP

### `SettingsModal` — /home/user/shikshaflow/src/components/SettingsModal.tsx:29
- **What:** Settings form: API keys (headteacher-only), AI-brain status box, mic/SMS languages.
- **How:** Local draft state re-seeded on open; submit trims and saves a patch; `useModalFocus` on the `<form>`.
- **Cost:** O(1) render; keystrokes re-render the form only. Modal-only.
- **Verdict:** KEEP

### `SetupWizard` — /home/user/shikshaflow/src/components/SetupWizard.tsx:16
- **What:** Empty-class onboarding: create/pick a class, then prompt to add students.
- **How:** Two branches on `hasClass`; quick-pick buttons call `store.createClass` directly; existing-class switch list.
- **Cost:** O(classes) render; shown only when the class is empty.
- **Verdict:** KEEP

### `handleCreate` — /home/user/shikshaflow/src/components/SetupWizard.tsx:21
- **What:** Validates and creates the typed class. **How:** `validateClassLabel` + store call. **Cost:** O(classes).
- **Verdict:** KEEP

### `canBulkSend` — /home/user/shikshaflow/src/components/SmsExportsPanel.tsx:14
- **What:** Bulk send allowed only when every queued text is identical (privacy guard).
- **How:** `every` against the first item.
- **Cost:** O(queue).
- **Verdict:** KEEP

### `SmsCard` — /home/user/shikshaflow/src/components/SmsExportsPanel.tsx:24
- **What:** One SMS row: status pill, text, open/copy/mark-sent/delete, "did you send it?" prompt.
- **How:** Pure props + store actions; `smsLink` per render.
- **Cost:** O(1) per card; unmemoized but queue is small and panel-mounted only.
- **Verdict:** KEEP

### `SmsExportsPanel` — /home/user/shikshaflow/src/components/SmsExportsPanel.tsx:93
- **What:** SMS queue with compose form, CSV/xlsx exports, commit/sync history, reset.
- **How:** Per-render `students` derivation from the Attendance sheet (O(n)); queued/opened counts; `syncLog.slice(0, 12)` list.
- **Cost:** O(n + queue) per render, n ≤ 60; compose keystrokes re-derive `students` — trivial. Panel-only.
- **Verdict:** KEEP

### `handleSelectStudent` — /home/user/shikshaflow/src/components/SmsExportsPanel.tsx:112
- **What:** Prefills name/roll/phone from the picked student. **How:** `find` + setters. **Cost:** O(n).
- **Verdict:** KEEP

### `handleComposeSubmit` — /home/user/shikshaflow/src/components/SmsExportsPanel.tsx:122
- **What:** Validates and queues a manual SMS, then resets the form. **How:** Three validators, `store.addManualSms`. **Cost:** O(1).
- **Verdict:** KEEP

### `StaffModal` — /home/user/shikshaflow/src/components/StaffModal.tsx:11
- **What:** Staff & PINs: list, add/edit form with role and class chips, remove with confirm.
- **How:** `draft` state toggles list↔form; state reset on open; remove confirm via portal `ConfirmDialog` outside the backdrop; `useModalFocus`.
- **Cost:** O(staff × classes) render for chips — tiny; modal-only.
- **Verdict:** KEEP

### `edit` / `save` / `describe` / `remove` — /home/user/shikshaflow/src/components/StaffModal.tsx:27,31,44,45
- **What:** Seed the draft from a user; persist via `auth.saveStaff` with error surfacing; human-readable role/class line for the confirm; delete via `auth.removeStaff`.
- **How:** Plain async handlers and a template-string formatter.
- **Cost:** O(1) each (+ one auth call).
- **Verdict:** KEEP

### `StorageWarning` — /home/user/shikshaflow/src/components/StorageWarning.tsx:13
- **What:** Persistent banner while the browser is refusing to save, with a backup button.
- **How:** Null when no problem; two message variants by `problem.reason`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `Profile` — /home/user/shikshaflow/src/components/StudentProfile.tsx:11
- **What:** One student's profile: risk reasons, contact links, attendance stats, marks bars, change history, reading-check chart.
- **How:** `useClassInsights` + `useAuditLog`; per-render `attendanceFor`/`marksFor`; history = filter whole log, flatMap matching details, `slice(0, 12)`; reading checks filtered+sorted per render.
- **Cost:** Per render O(E×D) over the audit log (≤3000) plus O(days + marks) — a few ms worst case, in a modal that re-renders rarely. The flatMap materializes all matching details before slicing; at this scale not worth an early-exit loop.
- **Verdict:** KEEP

### `StudentsModal` — /home/user/shikshaflow/src/components/StudentProfile.tsx:165
- **What:** Student list with search and risk badges, or an embedded `Profile`.
- **How:** `selected`/`query` state reset on open; `riskByName` Map per render; list filter per keystroke; `attendanceFor` per visible row.
- **Cost:** O(n × days) per keystroke with n ≤ 60 — roughly 10–20k cheap ops, fine. Modal-only.
- **Verdict:** KEEP

### `SyncBadge` — /home/user/shikshaflow/src/components/SyncBadge.tsx:9
- **What:** Header pill summarizing server sync state; tap flushes.
- **How:** `useServerSync` hook; if/else ladder choosing icon/text/tone/title; null outside server mode.
- **Cost:** O(pending + blocked) per render — tiny.
- **Verdict:** KEEP

### `ToastView` — /home/user/shikshaflow/src/components/Toast.tsx:4
- **What:** Single toast with tone-based styling and dismiss.
- **How:** Null when no toast; keyed by `toast.id` to restart the slide-up animation.
- **Cost:** O(1).
- **Verdict:** KEEP

### `nextTabStop` — /home/user/shikshaflow/src/hooks/useModalFocus.ts:35
- **What:** Pure function deciding where Tab should land inside the trap (null = let the browser do it).
- **How:** Index arithmetic on count/current/direction.
- **Cost:** O(1); unit-testable by design.
- **Verdict:** KEEP

### `tabbables` — /home/user/shikshaflow/src/hooks/useModalFocus.ts:41
- **What:** Visible, enabled focusable elements inside the dialog.
- **How:** `querySelectorAll` with a selector union, filtered by hidden/inert ancestors and `getClientRects`.
- **Cost:** O(dialog DOM) per Tab keypress only (not per render) — the correct place to pay it, since visibility changes between presses.
- **Verdict:** KEEP

### `useModalFocus` — /home/user/shikshaflow/src/hooks/useModalFocus.ts:47
- **What:** Shared modal a11y: focus-in on open, Tab trap, Escape close, focus restore, stacked-dialog ordering.
- **How:** Effect keyed on `[open]`; `closeRef` so fresh arrow-function `onClose` props don't re-run the effect (and lose the saved opener); module-level `openDialogs` stack so only the top dialog answers keys; `data-autofocus` support; focus restored only when it would otherwise be lost.
- **Cost:** O(1) per open/close; O(dialog DOM) per Tab press. The ref-stashing pattern is the right call here — a dep on `onClose` would reset the trap every render.
- **Verdict:** KEEP

### `getConstructor` — /home/user/shikshaflow/src/hooks/useSpeechRecognition.ts:42
- **What:** Returns the (possibly webkit-prefixed) SpeechRecognition constructor or null.
- **How:** Window feature detection behind local types.
- **Cost:** O(1); called per render for `supported` — trivial.
- **Verdict:** KEEP

### `useSpeechRecognition` — /home/user/shikshaflow/src/hooks/useSpeechRecognition.ts:70
- **What:** Web Speech API wrapper: toggle/stop, interim text, friendly errors, long-form (continuous) mode.
- **How:** Recognizer instance in a ref; `onFinalRef` so the callback is never stale without re-creating `start`; continuous mode accumulates final segments and delivers once on `onend`; abort on unmount.
- **Cost:** O(results) per recognition event; hooks all O(1). `interim` updates re-render the caller per interim result — inherent to live captions.
- **Verdict:** KEEP

### `stop` / `start` / `toggle` — /home/user/shikshaflow/src/hooks/useSpeechRecognition.ts:83,87,130
- **What:** Stop current recognizer; build+configure+start a new one with result/error/end handlers; flip between the two.
- **How:** `useCallback`s; `start` depends only on `[lang, continuous]`.
- **Cost:** O(1) each per invocation.
- **Verdict:** KEEP

### `contactLinks` — /home/user/shikshaflow/src/hooks/useClassInsights.ts:13
- **What:** Parent phone → `tel:` and `wa.me` links, assuming +91 for 10-digit numbers.
- **How:** Digit-strip, length check, URL-encode message.
- **Cost:** O(phone + text) per call.
- **Verdict:** KEEP

### `useClassInsights` — /home/user/shikshaflow/src/hooks/useClassInsights.ts:20
- **What:** Shared derivation of students, risks, today's date and marks data from the store.
- **How:** Single `useMemo` keyed on `[workbook, attendanceHistory, readingChecks]` wrapping `computeRisks`; extracted from StudentProfile.tsx so the always-mounted RiskCard doesn't pull the lazy profile chunk into the first download.
- **Cost:** O(N × days + marks + checks) per data change, N ≤ 60; each consumer (RiskCard, Profile, StudentsModal) holds its own memo instance — duplicate computation when a modal is open, but bounded and modal-scoped. Note `toISODate(new Date())` lives inside the memo: `today` only refreshes when a dep changes, so an app left open across midnight shows yesterday's "today" until the next store change — pre-existing behavior shared by all consumers.
- **Verdict:** KEEP

---

| Function | Current approach | Verdict | Suggested approach | Expected gain |
|---|---|---|---|---|
| `useIsDesktop` | useSyncExternalStore over matchMedia | KEEP | — | — |
| `App` | root; store hook + modal flags + lazy mounts | KEEP | — | — |
| `handleUpload` | useCallback, read file → stage | KEEP | — | — |
| `openPanel` | useCallback, inspect workbook → set tab | KEEP | — | — |
| `closeSettings`…`cancelReset` | stable one-line setters | KEEP | — | — |
| `requestReset` | role-gated confirm opener | KEEP | — | — |
| `logout` | clear store + UI + auth | KEEP | — | — |
| main.tsx bootstrap | migrations → detect server → render | KEEP | — | — |
| `isAbsentLine` | regex test | KEEP | — | — |
| `touchesAttendance` | group lookup + some() | KEEP | — | — |
| `ActivityLog` | memoized scope; plain filter + 400-row cap | KEEP | — | — |
| `matchesQuery` | lowercase includes | KEEP | — | — |
| `focusLines` | details filter per rendered event | KEEP | — | — |
| `exportCsv` | rows → escaped CSV Blob download | KEEP | — | — |
| `ServerLogCheck` | button + status state | KEEP | — | — |
| `check` | async verify call | KEEP | — | — |
| `ConfirmDialog` | portal + focus trap | KEEP | — | — |
| `Header` | pure props bar | KEEP | — | — |
| `HeadteacherView` | memoized per-class summaries | KEEP | — | — |
| `markedBy` | linear syncLog.find, called twice per class in JSX | MINOR | useMemo label→string Map, O(1) lookups | O(2·C·L)/render → O(L)/log change; removes duplicate call |
| `openClass` | switch + close | KEEP | — | — |
| `ImportDialog` | memoized mapping/facts | KEEP | — | — |
| `initials` | regex + split | KEEP | — | — |
| `LoginScreen` | PIN pad; depless key effect (fresh closures) | KEEP | — | — |
| `submit` / `press` / `confirm` / `back` | guarded handlers + auth call | KEEP | — | — |
| `SetupSchool` | first-run form | KEEP | — | — |
| `studentsFromWorkbook` | map rows → editor rows | KEEP | — | — |
| `StudentsTab` | row-array editor | KEEP | — | — |
| `update` / `addStudent` / `removeStudent` | O(n) state updates | KEEP | — | — |
| `handleSave` (students) | validate + O(n²) preserve-by-id rebuild | KEEP | — | — |
| `ClassesTab` | list + inline rename/delete | KEEP | — | — |
| `handleSwitch` / `handleCreate` / `handleRename` / `handleDelete` | validate + store calls | KEEP | — | — |
| `SubjectsTab` | derive-from-sheet editor | KEEP | — | — |
| `addSubject` / `removeSubject` / `handleSave` (subjects) | state updates + schema commit | KEEP | — | — |
| `SheetsTab` | selected-sheet editor + staged confirms | KEEP | — | — |
| `ask` | stage-or-run destructive action | KEEP | — | — |
| `handleAddSheet` / `handleAddCol` | split/normalize + store calls | KEEP | — | — |
| `ManageModal` | tabbed shell | KEEP | — | — |
| `MenuDrawer` | drawer + persistent demo confirm | KEEP | — | — |
| `requestDemo` | warn-before-overwrite | KEEP | — | — |
| `item` | menu-row JSX factory | KEEP | — | — |
| `NoiseMeter` | 18-segment pure render | KEEP | — | — |
| `wait` | promisified setTimeout | KEEP | — | — |
| `ReadingCheck` | live word alignment per interim update | KEEP | — | — |
| `finish` / `start` / `playDemo` | score+save; toggle; word-paced demo loop | KEEP | — | — |
| `ReportsPanel` | memoized register + subject stats | KEEP | — | — |
| `RiskCard` | insights hook + find per row | KEEP | — | — |
| `SettingsModal` | draft form reset on open | KEEP | — | — |
| `SetupWizard` / `handleCreate` | two-step onboarding | KEEP | — | — |
| `canBulkSend` | every() identical-text check | KEEP | — | — |
| `SmsCard` | per-item card + store actions | KEEP | — | — |
| `SmsExportsPanel` | per-render student derivation + lists | KEEP | — | — |
| `handleSelectStudent` / `handleComposeSubmit` | prefill; validate+queue | KEEP | — | — |
| `StaffModal` + `edit`/`save`/`describe`/`remove` | list↔form with confirm | KEEP | — | — |
| `StorageWarning` | conditional banner | KEEP | — | — |
| `Profile` | per-render log scan (≤3000) + stats | KEEP | — | — |
| `StudentsModal` | Map of risks + filtered list | KEEP | — | — |
| `SyncBadge` | if/else state ladder | KEEP | — | — |
| `ToastView` | keyed single toast | KEEP | — | — |
| `nextTabStop` | pure index math | KEEP | — | — |
| `tabbables` | DOM query per Tab press | KEEP | — | — |
| `useModalFocus` | [open]-keyed trap + dialog stack | KEEP | — | — |
| `getConstructor` | feature detect | KEEP | — | — |
| `useSpeechRecognition` + `stop`/`start`/`toggle` | ref-held recognizer, stale-proof callback | KEEP | — | — |
| `contactLinks` | digits → tel/wa.me URLs | KEEP | — | — |
| `useClassInsights` | single useMemo over store slices | KEEP | — | — |
## src/store: useShikshaStore · storage · migrations

## Audit: src/store/useShikshaStore.ts, src/store/storage.ts, src/store/migrations.ts

Performance verdict up front: at this scale (≤60 students, ≤300 KB workbook, ≤250-day history, one persistence pass per tap/commit), nothing in these files is a measurable performance problem — worst-case full persistence pass is ~1 ms fast / ~5–10 ms budget phone, invisible at per-tap cadence. No REPLACE findings. Six MINOR findings are correctness (stale React closures that write wrong data into the audit log), not perf. Multi-tab revision/conflict machinery (`saveClassWorkbook`, persistence effect, `reloadOpenClass`, storage-event handler) is left strictly untouched.

---

# src/store/useShikshaStore.ts

### `isEmbedded` — /home/user/shikshaflow/src/store/useShikshaStore.ts:121
- **What:** Detects running inside an iframe.
- **How:** Compares `window.self !== window.top`, try/catch for cross-origin.
- **Cost:** O(1).
- **Verdict:** KEEP

### `loadTimeSaved` — /home/user/shikshaflow/src/store/useShikshaStore.ts:137
- **What:** Loads today's time-saved counter from localStorage.
- **How:** One `getItem` + `JSON.parse` of a tiny object, date-checked.
- **Cost:** O(1); one parse of a ~50-byte value, once at mount.
- **Verdict:** KEEP

### `rowName` — /home/user/shikshaflow/src/store/useShikshaStore.ts:149
- **What:** Human label for a sheet row in audit lines.
- **How:** Reads Student_Name/Roll_No, falls back to first non-empty cell via `Object.values`.
- **Cost:** O(columns) per call; only on audit paths.
- **Verdict:** KEEP

### `recordDayFor` — /home/user/shikshaflow/src/store/useShikshaStore.ts:158
- **What:** Saves one off-screen class's marks for a date (multi-grade commits/undo).
- **How:** `loadAttendanceHistory` (full history parse) → `recordDay` → `saveAttendanceHistory` (full history stringify).
- **Cost:** O(D×S) ≈ 15k entries, ~0.5 ms; one parse + one stringify of the history per extra class per commit — rare path.
- **Verdict:** KEEP

### `loadClassForDay` — /home/user/shikshaflow/src/store/useShikshaStore.ts:163
- **What:** Loads a class register with the status column hydrated for a date.
- **How:** `loadClassWorkbook` (workbook parse) + `loadAttendanceHistory` (history parse) + `hydrateDay` (O(rows) rebuild).
- **Cost:** Two full JSON parses + O(rows); called on switch/reload/import — not per render.
- **Verdict:** KEEP

### `seedDemoClasses` — /home/user/shikshaflow/src/store/useShikshaStore.ts:174
- **What:** Writes the demo classes and makes the first active.
- **How:** Per demo class: build + `ensureStudentIds` + forced `saveClassWorkbook` + history/reading saves; updates class list.
- **Cost:** O(classes×rows); first-launch/demo only.
- **Verdict:** KEEP

### `useShikshaStore` (the hook) — /home/user/shikshaflow/src/store/useShikshaStore.ts:204
- **What:** Holds all app state and returns every action; single source of truth.
- **How:** ~25 useState (lazy initializers do the mount-time storage parses once), refs mirroring workbook/settings/session/date, memos (`attendanceHistory` O(D×S)=~15k, `plan`/`extraPlans` via `buildPlan` only when staged deps change, `trace`, `pendingSync` O(60), `visibleClasses`, `draftChanges` O(rows)), small effects (toast/highlight timers, online/offline, `save(KEYS.*)` per-change writes of small lists, reading-checks effect at :300 that does one parse + two stringifies of a tiny array per reading change, storage-problem listener). Return object rebuilt per render (cheap).
- **Cost:** Per render: `draftInScope` O(1), `toISODate(new Date())` for timeSavedSeconds, object literal — trivial. Heavy memos only recompute on their deps. Mount: ~6 small parses + 2 big parses (workbook, history) — once.
- **Verdict:** KEEP

### `addReadingCheck` — /home/user/shikshaflow/src/store/useShikshaStore.ts:304
- **What:** Appends a reading check for the open class.
- **How:** Permission check via refs, `logEvent`, functional setReading guarded by label.
- **Cost:** O(1) + one small effect-driven save.
- **Verdict:** KEEP

### `addSaved` — /home/user/shikshaflow/src/store/useShikshaStore.ts:316
- **What:** Adds/subtracts saved-seconds for today.
- **How:** Functional setState with date rollover.
- **Cost:** O(1).
- **Verdict:** KEEP

### `announceSaved` — /home/user/shikshaflow/src/store/useShikshaStore.ts:351
- **What:** Arms the "Saved on this phone" toast; the persistence effect reports the real write result.
- **How:** Ref write + tick bump to force the effect.
- **Cost:** O(1).
- **Verdict:** KEEP

### `reloadOpenClass` — /home/user/shikshaflow/src/store/useShikshaStore.ts:376
- **What:** Re-reads the open class after a cross-tab change or save conflict; returns whether the screen changed.
- **How:** `loadClassForDay` (workbook + history parse + hydrate), `setDayHistory(loadAttendanceHistory(...))` (second history parse), rev-stripped `JSON.stringify` compare of fresh vs on-screen workbook, WeakSet-tags the fresh object so the persistence effect never writes it back.
- **Cost:** ~3 full parses + 2 full stringifies (~1 ms fast, ~5 ms budget) — but only on storage events/conflicts/server pushes, which are rare. The duplicate history parse is real but not worth touching: this is the multi-tab safety path.
- **Verdict:** KEEP

### persistence effect (incl. `dayKey`) — /home/user/shikshaflow/src/store/useShikshaStore.ts:368,389
- **What:** The single write path: persists the workbook (revision-checked), detects cross-tab conflicts, assigns Student_IDs, tracks departed students, folds the status column into the dated history, and reports save success/failure.
- **How:** Per `[workbook, attendanceDate, saveTick]` change: WeakSet reload guard; `ensureStudentIds` (O(rows), may re-run effect once); `trackLeft`+`rosterOf` (O(rows), lazy history parse only when a student left); `saveClassWorkbook` (stored parse + 2 rev-stripped stringifies + save stringify); on 'conflict' → reload + clear undo + toast + audit, no write; `dayKey` = class|date|`JSON.stringify(snapshotDay)` (O(rows)) change detection; when the attendance column changed: history parse, `recordDay`, per-day stringify compare, full-history save.
- **Cost:** O(W + rows) always, +O(H) when attendance changed. Measured ≈0.25 ms (save) + ≈0.25 ms (history) fast; ~2–8 ms budget phone — once per tap/commit, fine. The per-day compare (`next[date]` vs `stored[date]`) wisely avoids stringifying the whole history for the no-op case.
- **Verdict:** KEEP — this is the deliberately-designed multi-tab core; do not alter.

### `onStorage` (storage-event effect) — /home/user/shikshaflow/src/store/useShikshaStore.ts:460
- **What:** Adopts other tabs' writes instead of overwriting them.
- **How:** Key-dispatch: open class's workbook/history keys → `classChangedElsewhere` guard then `reloadOpenClass`; `e.key === null` → full refresh; other keys → targeted reloads of small lists.
- **Cost:** Per cross-tab event: one rev parse (`classChangedElsewhere`) and possibly a reload — rare, bounded.
- **Verdict:** KEEP — conflict semantics, untouchable.

### `showToast` — /home/user/shikshaflow/src/store/useShikshaStore.ts:487
- **What:** Shows a toast. **How:** setState with unique id. **Cost:** O(1). 
- **Verdict:** KEEP

### `may` — /home/user/shikshaflow/src/store/useShikshaStore.ts:497
- **What:** Permission gate for every data-changing action.
- **How:** Reads `sessionRef` (synchronously fresh), role/class checks, toasts + audit on refusal.
- **Cost:** O(assigned classes).
- **Verdict:** KEEP

### `startSession` — /home/user/shikshaflow/src/store/useShikshaStore.ts:524
- **What:** Logs someone in, ref-first so the next action sees the new user. **How:** Clone + ref + setState. **Cost:** O(1).
- **Verdict:** KEEP

### `endSession` — /home/user/shikshaflow/src/store/useShikshaStore.ts:530
- **What:** Logs out. **How:** Nulls ref + state. **Cost:** O(1).
- **Verdict:** KEEP

### server-sync effect (`onRemoteChange` handler) — /home/user/shikshaflow/src/store/useShikshaStore.ts:572
- **What:** Reacts to server pushes/pulls: marks sync log entries synced, refreshes class list/reading, swaps or reloads the open class.
- **How:** Subscribes to `onPushed`/`onSyncNotice`/`onRemoteChange`; remote change path mirrors `reloadOpenClass` plus class-removed fallback.
- **Cost:** O(log) for the push map; reload costs only on server events.
- **Verdict:** KEEP

### `flash` — /home/user/shikshaflow/src/store/useShikshaStore.ts:608
- **What:** Highlights changed cells. **How:** keys→map, setState with nonce. **Cost:** O(keys).
- **Verdict:** KEEP

### `say` — /home/user/shikshaflow/src/store/useShikshaStore.ts:614
- **What:** Speaks respecting mute. **How:** Delegates to `speak`. **Cost:** O(1).
- **Verdict:** KEEP

### `updateSettings` — /home/user/shikshaflow/src/store/useShikshaStore.ts:619
- **What:** Patches settings; API keys gated to headteacher.
- **How:** Diffs key fields against `settingsRef`, strips refused keys, audits, merges.
- **Cost:** O(1); settings save via effect (tiny JSON).
- **Verdict:** KEEP

### `discardStaged` — /home/user/shikshaflow/src/store/useShikshaStore.ts:639
- **What:** Clears the pending preview. **How:** Resets staged state, stops speech. **Cost:** O(1).
- **Verdict:** KEEP

### `confirmStaged` — /home/user/shikshaflow/src/store/useShikshaStore.ts:651
- **What:** The one explicit commit: applies the staged plan (and multi-grade extras), queues SMS, undo, sync log, audit.
- **How:** Blocker check; per-class `may`; `applyPlan` on the open workbook (state only — the persistence effect writes it through the revision check); per extra class `loadClassForDay`→`applyPlan`→`ensureStudentIds`→`saveClassWorkbook`→`recordDayFor`; `inspectWorkbook` twice (WeakMap-cached, free) for time-saved + audit; updates 6 state slices.
- **Cost:** O(plan + rows) for the open class; + O(2 parses + 2 saves) per extra class. Per explicit commit — well in budget.
- **Verdict:** KEEP

### `undoLast` — /home/user/shikshaflow/src/store/useShikshaStore.ts:780
- **What:** Reverts the newest commit, including multi-grade classes and queued SMS.
- **How:** Date guard, per-class `may`, `applyUndo` on state, per other class load→applyUndo→save→recordDayFor; sync log drop-or-append; audit lines rebuilt from the (pre-undo) workbook.
- **Cost:** O(cells + rows); per-undo only.
- **Verdict:** KEEP

### `runAgent` — /home/user/shikshaflow/src/store/useShikshaStore.ts:846
- **What:** Runs one voice/typed turn through the agent pipeline and dispatches on the result kind.
- **How:** `detectCommand`/`splitByClass`; `runTurn` with `historyByName(recordDay(...))` (fresh O(D×S) copy per turn); branches for noise/command/answer/question/kept/empty/uptodate/staged.
- **Cost:** O(D×S)≈15k + plan work per turn; dominated by network/LLM latency. Fine.
- **Verdict:** KEEP

### `stageMultiClass` — /home/user/shikshaflow/src/store/useShikshaStore.ts:960
- **What:** Plans each class segment of a multi-grade command against its own register; answers multi-class queries.
- **How:** Per segment: `loadClassForDay` (except the open class) + `runPipeline`; stages primary + extras; builds spoken summary with `buildPlan` per class.
- **Cost:** O(segments × (2 parses + pipeline)); segments ≤ visible classes, per turn.
- **Verdict:** KEEP

### `applyExtraFix` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1038
- **What:** Applies a decision to one extra class's staged state. **How:** Functional map. **Cost:** O(extras).
- **Verdict:** KEEP

### `applyPlanFix` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1042
- **What:** Applies a decision to the main staged state. **How:** Functional setState. **Cost:** O(1).
- **Verdict:** KEEP

### `answerByVoice` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1050
- **What:** Routes a spoken reply to an extra class's open ambiguity. **How:** Finds first ambiguous extra plan, `resolveSpokenReply`. **Cost:** O(extras).
- **Verdict:** KEEP

### `answerQuestion` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1062
- **What:** Applies a tapped answer to the staged question. **How:** Functional setState + `applyRevision`. **Cost:** O(1).
- **Verdict:** KEEP

### `updateSmsEdit` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1071
- **What:** Merges an SMS draft edit; language switch drops hand-edited text. **How:** Keyed merge in staged. **Cost:** O(1).
- **Verdict:** KEEP

### `replaceWorkbook` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1082
- **What:** Swaps in a whole new workbook, clearing preview/undo/UI. **How:** Seven setState calls. **Cost:** O(1).
- **Verdict:** KEEP

### `readWorkbookFile` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1093
- **What:** Parses an uploaded .xlsx. **How:** Lazy-loads SheetJS, toasts on failure. **Cost:** O(file); upload-only.
- **Verdict:** KEEP

### `loadUploadedWorkbook` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1102
- **What:** Opens an uploaded/edited workbook as the active class and registers it in the class list.
- **How:** Permission split (own-class save vs school), `replaceWorkbook`, class-list upsert (note: `saveClassList` runs inside the setState updater — double-invoked under StrictMode, idempotent write, harmless), forced `saveClassWorkbook`, fresh history load.
- **Cost:** O(W) save + O(H) parse; per upload.
- **Verdict:** KEEP

### `classStudentCount` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1132
- **What:** Counts students in a saved class for the import dialog. **How:** Ref or one workbook parse + cached `inspectWorkbook` + row filter. **Cost:** O(W parse + rows); dialog-only.
- **Verdict:** KEEP

### `importWorkbook` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1147
- **What:** Replaces/creates a class from an upload: backup first, restore history, adopt IDs, never save the file's Status as today.
- **How:** Backup export; `adoptStudentIds`/`withLeft`/`ensureStudentIds`/`historyToIds`; `trackLeft` with `hasDays` scanning the merged history (O(left×D) ≤ ~15k); save history; hydrate today; `loadUploadedWorkbook`.
- **Cost:** O(W + D×S) with a few parses/stringifies; headteacher-rare.
- **Verdict:** KEEP

### `loadDemoClasses` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1195
- **What:** Seeds demo classes without clobbering real server classes. **How:** `seedDemoClasses(loadClassList())` + state resets. **Cost:** O(classes×rows); rare.
- **Verdict:** KEEP

### `resetDemo` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1216
- **What:** "Clear register": wipes app keys, resets state, keeps personal settings. **How:** `clearAll` + setState batch. **Cost:** O(keys); rare.
- **Verdict:** KEEP

### `announceExport` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1232
- **What:** Honest export toast (embedded previews can block downloads) + audit. **How:** `isEmbedded` branch. **Cost:** O(1).
- **Verdict:** KEEP

### `exportXlsx` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1244
- **What:** Full backup export with the whole dated history. **How:** Fresh history parse + lazy SheetJS export. **Cost:** O(W+H); per export.
- **Verdict:** KEEP

### `exportCsv` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1254
- **What:** Exports one tab or the SMS queue as CSV. **How:** Lazy SheetJS. **Cost:** O(rows); per export.
- **Verdict:** KEEP

### `switchClass` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1271
- **What:** Saves the current class, opens another at today.
- **How:** Scope check against `sessionRef`; `saveClassWorkbook` (revision-checked — a conflict here returns 'conflict' and is simply not written, the storage event/next effect run handles freshness); `loadClassForDay`; `replaceWorkbook`; fresh history.
- **Cost:** O(W save + 2 parses + H parse) per switch — fine.
- **Verdict:** KEEP

### `createClass` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1292
- **What:** Creates an empty class or switches to the existing one. **How:** Default workbook, forced save, list append, open it. **Cost:** O(W); rare.
- **Verdict:** KEEP

### `renameClass` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1316
- **What:** Renames a class, moving register/history/reading to the new keys before deleting the old. **How:** Forced save under new label, history/reading copy, `deleteClassWorkbook(old)`, list update, reopen if active. **Cost:** O(W+H) parses+saves; rare.
- **Verdict:** KEEP

### `deleteClass` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1347
- **What:** Deletes a class and switches away if it was open. **How:** Audit first, storage removal, list filter, fallback open. **Cost:** O(W parse) if switching; rare.
- **Verdict:** KEEP

### `renameStudents` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1385
- **What:** Carries student renames into reading checks (and optionally the register); ID-keyed history needs nothing.
- **How:** Filters no-op renames, `renameInReadingChecks` + save, optional `renameInWorkbook`, clears undo (replay-unsafe), audits.
- **Cost:** O(checks + rows×renames); per manage-screen save.
- **Verdict:** KEEP

### `updateCell` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1406
- **What:** Direct cell edit; a name edit in the attendance tab becomes a history-preserving rename.
- **How:** Numeric coercion; cached `inspectWorkbook`; duplicate-name scan O(rows); audit; immutable row replace.
- **Cost:** O(rows) per edit (sheet copy + scan) — fine; runs per committed edit, not per keystroke.
- **Verdict:** KEEP

### `addSheetRow` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1466
- **What:** Appends a prefilled empty row to a tab.
- **How:** Functional setWorkbook (fresh), clears undo, toasts, audits.
- **Cost:** O(rows) copy; fine.
- **Verdict:** MINOR — stale closure: deps are `[showToast]` (stable forever), but the `logEvent` reads `workbook.classLabel` from the first render's closure, so after the first class switch the audit entry is attributed to the wrong class. Data writes are safe (functional updater + `workbookRef`). Fix: read the label through `workbookRef` like the permission check already does. Complexity unchanged (O(rows) → O(rows)). Risk: audit rows now carry the correct class — a log-only behavior change (the fix); tests asserting the buggy label would need updating.

```ts
  const addSheetRow = useCallback(
    (sheetName: string) => {
      if (!may('class', workbookRef.current.classLabel)) return;
      const today = toTimestamp(new Date()).slice(0, 10);
      setWorkbook((wb) => ({
        ...wb,
        sheets: wb.sheets.map((s) => {
          if (s.name !== sheetName) return s;
          const emptyRow: Record<string, string | number | null> = {};
          for (const col of s.columns) {
            if (col === 'Date') emptyRow[col] = today;
            else if (col === 'Class' && wb.classLabel) emptyRow[col] = wb.classLabel;
            else if (col === 'Roll_No') emptyRow[col] = String(s.rows.length + 1).padStart(2, '0');
            else if (col === 'Max_Marks') emptyRow[col] = 20;
            else emptyRow[col] = null;
          }
          return { ...s, rows: [...s.rows, emptyRow] };
        }),
      }));
      // Undo records point at row indices and appended-row counts; a structural edit makes them unsafe to replay.
      setUndoStack([]);
      showToast(`Added new row to ${sheetName}.`, 'info');
      logEvent('row_add', `Added a row to ${sheetName}`, { classLabel: workbookRef.current.classLabel });
    },
    [showToast],
  );
```

### `deleteSheetRow` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1493
- **What:** Deletes one row with a full audit line. **How:** `workbook` is in deps, so fresh; functional filter; clears undo. **Cost:** O(rows+cols).
- **Verdict:** KEEP

### `selectAttendanceDate` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1519
- **What:** Changes the register date, discarding the preview and re-hydrating the status column.
- **How:** Format guard, clears staged, `setWorkbook(hydrateDay(...))` with a fresh history parse inside the updater.
- **Cost:** O(H parse + rows) per date change. Note: the history parse inside the updater runs twice under StrictMode — read-only, harmless.
- **Verdict:** KEEP

### midnight-rollover `check` effect — /home/user/shikshaflow/src/store/useShikshaStore.ts:1541
- **What:** Moves the app to the new day at midnight/wake, unless an unsaved draft or a back-dated view holds it.
- **How:** 60 s interval + visibilitychange/focus; compares `toISODate(new Date())` against a ref; defers while `dirtyRef > 0` (SF-38).
- **Cost:** O(1) per tick; the expensive `selectAttendanceDate` runs once per day change.
- **Verdict:** KEEP

### `warn` (beforeunload effect) — /home/user/shikshaflow/src/store/useShikshaStore.ts:1572
- **What:** Browser confirm when leaving with unsaved taps. **How:** `dirtyRef` check + preventDefault. **Cost:** O(1).
- **Verdict:** KEEP

### `syncMdmFromAttendance` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1583
- **What:** Writes/overwrites the MDM_Log row for the date on screen from present count or an explicit meal count.
- **How:** Deps include `workbook.sheets` + `attendanceDate`, so fresh; O(rows) present count + row upsert; clears undo.
- **Cost:** O(rows); per save.
- **Verdict:** KEEP

### `markAllPresent` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1616
- **What:** Marks every attendance row Present (hardcoded Status/Last_Updated columns) and audits who changed.
- **How:** Functional setWorkbook (fresh, safe); then an audit block that reads `workbook.sheets` from the closure.
- **Cost:** O(rows); fine.
- **Verdict:** MINOR — stale closure, the worst of the group: deps are `[showToast]` (stable), so the audit block's `workbook` is frozen at the first render forever. The logged `classLabel` AND the per-student "before → Present" details are computed from the initial workbook, i.e. wrong class and wrong statuses after any change. Fix: snapshot `workbookRef.current` at call time. Complexity unchanged. Risk: audit details become correct (log-only fix); no data-path change.

```ts
  const markAllPresent = useCallback(() => {
    if (!may('class', workbookRef.current.classLabel)) return;
    const wb = workbookRef.current;
    const now = toTimestamp(new Date());
    setWorkbook((w) => ({
      ...w,
      sheets: w.sheets.map((s) =>
        s.name === 'Attendance'
          ? { ...s, rows: s.rows.map((r) => ({ ...r, Status: 'Present', Last_Updated: now })) }
          : s,
      ),
    }));
    showToast('All students marked Present.', 'ok');
    {
      const att = wb.sheets.find((x) => x.name === 'Attendance');
      logEvent('mark_all_present', 'Marked every student Present', {
        classLabel: wb.classLabel,
        details: (att?.rows ?? [])
          .filter((r) => String(r.Status ?? '') !== 'Present' && String(r.Student_Name ?? '').trim())
          .map((r) => ({ text: `${String(r.Student_Name)}: ${String(r.Status ?? '') || '(empty)'} → Present`, student: String(r.Student_Name), attendance: true })),
      });
    }
  }, [showToast]);
```

### `toggleAttendanceStatus` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1639
- **What:** Sets one row's status directly (non-draft path). **How:** `workbook` in deps (fresh); cached `inspectWorkbook`; immutable row replace; audit on real change. **Cost:** O(rows) per tap.
- **Verdict:** KEEP

### `markRestPresent` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1675
- **What:** Marks all unmarked students Present (direct path). **How:** `workbook` in deps; blank scan O(rows) + Set-indexed update; flash + audit. **Cost:** O(rows).
- **Verdict:** KEEP

### `tapAttendance` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1710
- **What:** Records one tap into the class/date-scoped draft (never the register).
- **How:** `setDraftMark` → `draftRows(wb, null)` O(rows) per tap.
- **Cost:** O(rows)≈60 per tap, with cached `inspectWorkbook` — microseconds; `draftRows` building all rows to find one is wasteful in theory but immeasurable at 60 rows.
- **Verdict:** KEEP

### `draftRestPresent` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1716
- **What:** Draft-level "mark the rest present". **How:** `draftMarkRest` O(rows). **Cost:** O(rows).
- **Verdict:** KEEP

### `discardDraft` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1719
- **What:** Drops the draft. **How:** `setAttDraft(null)`. **Cost:** O(1).
- **Verdict:** KEEP

### `commitDirect` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1722
- **What:** Commits a non-voice plan (draft save, meals) through the same applyPlan/undo/sync/audit path.
- **How:** Plain per-render function (fresh closures); `applyPlan`, cached `inspectWorkbook`, state batch.
- **Cost:** O(plan + rows) per save.
- **Verdict:** KEEP

### `saveAttendanceDraft` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1743
- **What:** Turns the reviewed draft (+ optional meals) into one commit. **How:** `draftPlan` O(rows), then `commitDirect`. **Cost:** O(rows).
- **Verdict:** KEEP

### `saveMeals` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1758
- **What:** Records the meal count (0 is real). **How:** `mealsPlan` → `commitDirect`. **Cost:** O(rows).
- **Verdict:** KEEP

### `guardLeave` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1771
- **What:** Runs an action or asks first when taps are unsaved. **How:** `dirtyRef` check → prompt or run. **Cost:** O(1).
- **Verdict:** KEEP

### `confirmLeave` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1776
- **What:** Confirms leaving: drops draft, runs the deferred action. **How:** Clears prompt/draft/dirty, runs. **Cost:** O(1).
- **Verdict:** KEEP

### `cancelLeave` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1782
- **What:** Dismisses the leave prompt. **How:** setState. **Cost:** O(1).
- **Verdict:** KEEP

### `clearSession` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1785
- **What:** Wipes per-user transient state on user switch (incl. undo stack, deliberately). **How:** setState batch. **Cost:** O(1).
- **Verdict:** KEEP

### `addSheet` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1798
- **What:** Adds a tab. **How:** `workbook.sheets` in deps keeps classLabel fresh (new sheets ref accompanies every class change); dup check O(sheets). **Cost:** O(sheets).
- **Verdict:** KEEP

### `deleteSheet` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1819
- **What:** Deletes a tab (never the last), moving the active tab if needed.
- **How:** Functional filter; `setActiveTab` inside the updater (StrictMode double-run is idempotent); clears undo.
- **Cost:** O(sheets).
- **Verdict:** MINOR — conditionally stale closure: deps are `[workbook.sheets.length, activeTab, showToast]`, but `logEvent` reads `workbook.classLabel`. Switching between classes with the same tab count and same active tab name (the common default-register case) does not recreate the callback, so the deletion is audited under the previous class; the last-tab guard also reads a stale length then. Fix below reads both through `workbookRef`. Complexity unchanged. Risk: log-only correction; the guard becomes call-time-fresh (strictly more correct).

```ts
  const deleteSheet = useCallback(
    (sheetName: string) => {
      if (!may('class', workbookRef.current.classLabel)) return;
      if (workbookRef.current.sheets.length <= 1) {
        showToast('Cannot delete the last remaining tab.', 'warn');
        return;
      }
      setWorkbook((wb) => {
        const remaining = wb.sheets.filter((s) => s.name !== sheetName);
        if (activeTab === sheetName && remaining[0]) setActiveTab(remaining[0].name);
        return { ...wb, sheets: remaining };
      });
      // Undo records point at row indices and appended-row counts; a structural edit makes them unsafe to replay.
      setUndoStack([]);
      showToast(`Deleted tab "${sheetName}".`, 'info');
      logEvent('sheet_change', `Deleted tab "${sheetName}".`, { classLabel: workbookRef.current.classLabel });
    },
    [activeTab, showToast],
  );
```

### `addColumnToSheet` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1839
- **What:** Adds a column, nulling it in every row. **How:** `workbook.sheets` in deps (fresh); dup check; O(rows×cols) rebuild. **Cost:** O(rows×cols); per edit.
- **Verdict:** KEEP

### `renameColumnInSheet` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1866
- **What:** Renames a non-core column, rewriting every row's keys preserving order. **How:** Core-column guard via ref; `workbook.sheets` in deps; O(rows×cols) rebuild; clears undo. **Cost:** O(rows×cols).
- **Verdict:** KEEP

### `removeColumnFromSheet` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1906
- **What:** Removes a non-core column from a tab.
- **How:** Core guard via `workbookRef` (fresh); functional rebuild; clears undo.
- **Cost:** O(rows×cols).
- **Verdict:** MINOR — same stale-closure bug: deps `[showToast]`, `logEvent` reads first-render `workbook.classLabel`. One-line fix via the ref (the function already uses `workbookRef` two lines up). Complexity unchanged; log-only behavior correction. Rewritten function (only the last `logEvent` line differs):

```ts
  const removeColumnFromSheet = useCallback(
    (sheetName: string, col: string) => {
      if (!may('class', workbookRef.current.classLabel)) return;
      const target = workbookRef.current.sheets.find((x) => x.name === sheetName);
      if (target && coreColumns(target).includes(col)) {
        showToast(`"${col}" is needed by ${sheetName} and cannot be removed.`, 'warn');
        return;
      }
      setWorkbook((wb) => ({
        ...wb,
        sheets: wb.sheets.map((s) => {
          if (s.name !== sheetName || s.columns.length <= 1) return s;
          return {
            ...s,
            columns: s.columns.filter((c) => c !== col),
            rows: s.rows.map((r) => {
              const copy = { ...r };
              delete copy[col];
              return copy;
            }),
          };
        }),
      }));
      // Undo records point at row indices and appended-row counts; a structural edit makes them unsafe to replay.
      setUndoStack([]);
      showToast(`Removed column "${col}" from ${sheetName}.`, 'info');
      logEvent('sheet_change', `Removed column "${col}" from ${sheetName}.`, { classLabel: workbookRef.current.classLabel });
    },
    [showToast],
  );
```

### `updateMarksSchema` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1937
- **What:** Rebuilds Marks_PMR columns/rows for new subjects and max marks.
- **How:** Functional rebuild O(rows×subjects); clears undo.
- **Cost:** O(rows×subjects).
- **Verdict:** MINOR — same stale-closure bug: deps `[showToast]`, `logEvent` reads first-render `workbook.classLabel`. Fix via ref; complexity unchanged; log-only correction.

```ts
  const updateMarksSchema = useCallback(
    (subjects: string[], maxMarks: number) => {
      if (!may('class', workbookRef.current.classLabel)) return;
      setWorkbook((wb) => ({
        ...wb,
        sheets: wb.sheets.map((s) => {
          if (s.name !== 'Marks_PMR') return s;
          const newCols = ['Roll_No', 'Student_Name', ...subjects, 'Max_Marks'];
          const newRows = s.rows.map((r) => {
            const next: Record<string, string | number | null> = {
              Roll_No: r.Roll_No ?? null,
              Student_Name: r.Student_Name ?? null,
            };
            for (const sub of subjects) {
              next[sub] = r[sub] ?? null;
            }
            next.Max_Marks = maxMarks;
            return next;
          });
          return { ...s, columns: newCols, rows: newRows };
        }),
      }));
      // Undo records point at row indices and appended-row counts; a structural edit makes them unsafe to replay.
      setUndoStack([]);
      showToast('Subjects and max marks updated.', 'ok');
      logEvent('sheet_change', 'Subjects and max marks updated.', { classLabel: workbookRef.current.classLabel });
    },
    [showToast],
  );
```

### `addManualSms` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1968
- **What:** Queues a hand-written parent SMS.
- **How:** Builds the item, prepends to queue, toasts, audits.
- **Cost:** O(1) + queue save effect.
- **Verdict:** MINOR — same stale-closure bug: deps `[showToast]`, audit `classLabel` frozen at first render. Fix via ref; log-only correction.

```ts
  const addManualSms = useCallback(
    (item: Omit<SmsItem, 'id' | 'commitId' | 'status' | 'createdAt'>) => {
      const next: SmsItem = {
        ...item,
        id: uid('sms'),
        commitId: uid('manual'),
        status: 'Queued',
        createdAt: toTimestamp(new Date()),
      };
      setSmsQueue((q) => [next, ...q]);
      showToast(`Message draft ready for ${item.studentName}'s parent. Send it from your phone.`, 'ok');
      logEvent('sms_queued', `Queued an SMS for the parent of ${item.studentName}`, {
        classLabel: workbookRef.current.classLabel,
        details: [{ text: item.text, student: item.studentName }],
      });
    },
    [showToast],
  );
```

### `markSmsOpened` — /home/user/shikshaflow/src/store/useShikshaStore.ts:1989
- **What:** Marks SMS "Opened" (honest: can't see sends). **How:** `smsQueue` + `workbook.classLabel` in deps (fresh); filter + `smsOpened`. **Cost:** O(queue).
- **Verdict:** KEEP

### `markSmsSent` — /home/user/shikshaflow/src/store/useShikshaStore.ts:2001
- **What:** Teacher-confirmed "Sent". **How:** Fresh deps; filter + `smsSent`. **Cost:** O(queue).
- **Verdict:** KEEP

### `markSmsNotSent` — /home/user/shikshaflow/src/store/useShikshaStore.ts:2014
- **What:** Reverts to not-sent. **How:** Functional `smsNotSent`. **Cost:** O(queue).
- **Verdict:** KEEP

### `deleteSms` — /home/user/shikshaflow/src/store/useShikshaStore.ts:2015
- **What:** Deletes one queued SMS with audit. **How:** Fresh deps; find + filter. **Cost:** O(queue).
- **Verdict:** KEEP

---

# src/store/storage.ts

### `classWorkbookKey` — /home/user/shikshaflow/src/store/storage.ts:21
- **What:** Key for a class register. **How:** Template string. **Cost:** O(1). **Verdict:** KEEP

### `loadClassList` — /home/user/shikshaflow/src/store/storage.ts:31
- **What:** Validated class list. **How:** Parse + filter. **Cost:** O(classes), tiny JSON. **Verdict:** KEEP

### `saveClassList` — /home/user/shikshaflow/src/store/storage.ts:40
- **What:** Saves the list. **How:** `save`. **Cost:** O(classes). **Verdict:** KEEP

### `loadActiveClassLabel` — /home/user/shikshaflow/src/store/storage.ts:44
- **What:** Active class label or null. **How:** Parse + typecheck. **Cost:** O(1). **Verdict:** KEEP

### `saveActiveClassLabel` — /home/user/shikshaflow/src/store/storage.ts:49
- **What:** Saves the label. **How:** `save`. **Cost:** O(1). **Verdict:** KEEP

### `loadClassWorkbook` — /home/user/shikshaflow/src/store/storage.ts:56
- **What:** Loads + validates a class register and records its rev as seen (multi-tab bookkeeping).
- **How:** Parse (~100–300 KB), `isWorkbook` shape check, `seenRev.set`.
- **Cost:** O(W) parse + O(rows+cols) validation per call (~0.5–3 ms budget phone); called on open/switch/reload — not per render.
- **Verdict:** KEEP — the `seenRev` side effect is part of the conflict design.

### `storedClassRev` — /home/user/shikshaflow/src/store/storage.ts:64
- **What:** The rev currently in storage for a class.
- **How:** Parses the ENTIRE workbook JSON to read one number.
- **Cost:** O(W) parse per call — called from `classChangedElsewhere` on cross-tab storage events only. A raw-string/partial parse would save ~1–3 ms per rare event but would make the conflict check depend on serialization details; not worth it.
- **Verdict:** KEEP

### `classChangedElsewhere` — /home/user/shikshaflow/src/store/storage.ts:70
- **What:** True when another tab saved after this tab last read. **How:** `seenRev` vs `storedClassRev`. **Cost:** O(W) parse per storage event; rare.
- **Verdict:** KEEP — conflict semantics.

### `withoutRev` — /home/user/shikshaflow/src/store/storage.ts:76
- **What:** Rev-normalized serialization for equality. **How:** `JSON.stringify({...wb, rev: 0})`. **Cost:** O(W) stringify (~0.05 ms measured).
- **Verdict:** KEEP

### `saveClassWorkbook` — /home/user/shikshaflow/src/store/storage.ts:85
- **What:** The revision-checked register save: 'unchanged' / 'conflict' / 'saved' / 'failed'.
- **How:** Read+parse stored, two `withoutRev` stringifies for the unchanged check, `seenRev` conflict check, rev+1 write.
- **Cost:** ~1 parse + 3 stringifies of the workbook ≈ 0.25 ms measured (~1.5–4 ms budget phone), once per state change — in budget. Any "optimization" (raw-string compares, skipping the read) would couple correctness to key ordering or weaken conflict detection.
- **Verdict:** KEEP — explicitly do not touch; this is the multi-tab core.

### `resetRevisionsForTests` — /home/user/shikshaflow/src/store/storage.ts:102
- **What:** Test hook. **How:** `seenRev.clear()`. **Cost:** O(n). **Verdict:** KEEP

### `deleteClassWorkbook` — /home/user/shikshaflow/src/store/storage.ts:106
- **What:** Removes a class's three keys. **How:** Three `removeItem`s, try/catch. **Cost:** O(1). **Verdict:** KEEP

### `readingKey` — /home/user/shikshaflow/src/store/storage.ts:114
- **What:** Reading-checks key. **How:** Template. **Cost:** O(1). **Verdict:** KEEP

### `loadReadingChecks` — /home/user/shikshaflow/src/store/storage.ts:118
- **What:** Validated reading checks. **How:** `loadList` + field checks. **Cost:** O(checks), small. **Verdict:** KEEP

### `saveReadingChecks` — /home/user/shikshaflow/src/store/storage.ts:125
- **What:** Saves checks. **How:** `save`. **Cost:** O(checks). **Verdict:** KEEP

### `attHistoryKey` — /home/user/shikshaflow/src/store/storage.ts:129
- **What:** History key. **How:** Template. **Cost:** O(1). **Verdict:** KEEP

### `loadAttendanceHistory` — /home/user/shikshaflow/src/store/storage.ts:134
- **What:** Loads + cleans the dated history (only valid statuses survive).
- **How:** Parse + full O(D×S) rebuild into fresh objects.
- **Cost:** O(D×S) ≈ 15k entries + ~0.2 ms parse (~1–2 ms budget phone) per call; called a handful of times per user action, never per render. The validating copy is deliberate ("every read is validated") — skipping it would trade a documented invariant for sub-millisecond gains.
- **Verdict:** KEEP

### `saveAttendanceHistory` — /home/user/shikshaflow/src/store/storage.ts:149
- **What:** Saves the full history. **How:** `save` (full stringify, ~0.2 ms measured). **Cost:** O(D×S) per attendance-changing commit — in budget. **Verdict:** KEEP

### `read` — /home/user/shikshaflow/src/store/storage.ts:153
- **What:** Thin alias for `readJson`. **How:** Delegation. **Cost:** cost of parse. **Verdict:** KEEP

### `save` — /home/user/shikshaflow/src/store/storage.ts:158
- **What:** Thin alias for `writeJson` (failure-reporting write). **How:** Delegation. **Cost:** stringify + setItem. **Verdict:** KEEP

### `clearAll` — /home/user/shikshaflow/src/store/storage.ts:162
- **What:** Removes app keys, keeping users/audit/PIN/schema version. **How:** `Object.keys(localStorage)` filter. **Cost:** O(keys); rare. **Verdict:** KEEP

### `isRecord` — /home/user/shikshaflow/src/store/storage.ts:174
- **What:** Plain-object guard. **How:** typeof/null/Array checks. **Cost:** O(1). **Verdict:** KEEP

### `isWorkbook` — /home/user/shikshaflow/src/store/storage.ts:178
- **What:** Structural workbook validation. **How:** `every` over sheets, columns, rows (`isRecord` per row, not per cell). **Cost:** O(sheets×(cols+rows)) ≈ hundreds of checks — negligible. **Verdict:** KEEP

### `loadWorkbook` — /home/user/shikshaflow/src/store/storage.ts:192
- **What:** Legacy single-workbook loader (migration step 1 only). **How:** Parse + validate. **Cost:** O(W), once ever. **Verdict:** KEEP

### `loadList` — /home/user/shikshaflow/src/store/storage.ts:197
- **What:** Generic validated-array loader. **How:** Parse + filter with caller's check. **Cost:** O(items). **Verdict:** KEEP

### `loadSmsQueue` — /home/user/shikshaflow/src/store/storage.ts:203
- **What:** Validated SMS queue. **How:** `loadList`. **Cost:** O(items), once at mount + storage events. **Verdict:** KEEP

### `loadUndoStack` — /home/user/shikshaflow/src/store/storage.ts:207
- **What:** Validated undo stack (≤25). **How:** `loadList`. **Cost:** O(items). **Verdict:** KEEP

### `loadSyncLog` — /home/user/shikshaflow/src/store/storage.ts:214
- **What:** Validated sync log (≤60). **How:** `loadList`. **Cost:** O(items). **Verdict:** KEEP

### `loadSettings` — /home/user/shikshaflow/src/store/storage.ts:218
- **What:** Settings with per-field type fallback; `online` forced true by design. **How:** Parse + typed `pick` per field. **Cost:** O(1). **Verdict:** KEEP

---

# src/store/migrations.ts

### `registerMigration` — /home/user/shikshaflow/src/store/migrations.ts:35
- **What:** Registers a numbered migration step, deduped and sorted. **How:** `some` + push + sort (n=3). **Cost:** O(n log n) at module load. **Verdict:** KEEP

### `currentSchemaVersion` — /home/user/shikshaflow/src/store/migrations.ts:41
- **What:** Highest registered version. **How:** `reduce` max. **Cost:** O(n), n=3. **Verdict:** KEEP

### `isFirstLaunch` — /home/user/shikshaflow/src/store/migrations.ts:47
- **What:** Whether this device had no data before this launch. **How:** Module flag. **Cost:** O(1). **Verdict:** KEEP

### `hasAppData` — /home/user/shikshaflow/src/store/migrations.ts:51
- **What:** Any ShikshaFlow data beyond users/audit/version? **How:** `Object.keys(localStorage).some`. **Cost:** O(keys), once at startup. **Verdict:** KEEP

### `runMigrations` — /home/user/shikshaflow/src/store/migrations.ts:69
- **What:** Brings storage up to the current version once, before the store reads anything; stamps first launch.
- **How:** Reads version; fresh device fast-path; runs pending steps in order, writing the version after each so a crash never re-runs a finished step.
- **Cost:** O(steps × step cost), once per device per version bump; steady state is one tiny read.
- **Verdict:** KEEP

### `resetMigrationStateForTests` — /home/user/shikshaflow/src/store/migrations.ts:94
- **What:** Test hook. **How:** Flag reset. **Cost:** O(1). **Verdict:** KEEP

### migration step 1 `run` — /home/user/shikshaflow/src/store/migrations.ts:105
- **What:** Moves the legacy `workbook.v1` register into class storage; drops the mirror and dayRepair flags. **How:** `loadWorkbook` + conditional forced save + key sweep. **Cost:** O(W + keys), once ever. **Verdict:** KEEP

### migration step 2 `run` — /home/user/shikshaflow/src/store/migrations.ts:126
- **What:** Gives every student a permanent Student_ID. **How:** Per class: load, `ensureStudentIds`, forced save only on change. **Cost:** O(classes×(W parse + rows)), once ever. **Verdict:** KEEP

### migration step 3 `run` — /home/user/shikshaflow/src/store/migrations.ts:144
- **What:** Rekeys dated attendance from names to Student_IDs, register saved first so IDs exist before the history relies on them. **How:** Per class: load both, `historyToIds`, ordered saves with failure short-circuit. **Cost:** O(classes×(W+D×S)), once ever. **Verdict:** KEEP

---

## Summary table

| Function | Current approach | Verdict | Suggested approach | Expected gain |
|---|---|---|---|---|
| `isEmbedded` | frame compare | KEEP | — | — |
| `loadTimeSaved` | tiny parse | KEEP | — | — |
| `rowName` | cell scan | KEEP | — | — |
| `recordDayFor` | load+record+save history | KEEP | — | — |
| `loadClassForDay` | 2 parses + hydrate | KEEP | — | — |
| `seedDemoClasses` | build + forced saves | KEEP | — | — |
| `useShikshaStore` (hook) | state + memos + effects | KEEP | — | — |
| `addReadingCheck` | guarded append | KEEP | — | — |
| `addSaved` | functional add | KEEP | — | — |
| `announceSaved` | ref + tick | KEEP | — | — |
| `reloadOpenClass` | reload + stringify compare | KEEP | — | — |
| persistence effect | rev-checked save + day fold | KEEP | — (multi-tab core) | — |
| `onStorage` effect | key-dispatched reloads | KEEP | — (multi-tab core) | — |
| `showToast` | setState | KEEP | — | — |
| `may` | ref-based gate | KEEP | — | — |
| `startSession` / `endSession` | ref-first login | KEEP | — | — |
| server-sync effect | subscriptions + reload | KEEP | — | — |
| `flash` / `say` | setState / delegate | KEEP | — | — |
| `updateSettings` | diff + gate + merge | KEEP | — | — |
| `discardStaged` | state reset | KEEP | — | — |
| `confirmStaged` | applyPlan + extras + audit | KEEP | — | — |
| `undoLast` | applyUndo + extras | KEEP | — | — |
| `runAgent` | runTurn + branch | KEEP | — | — |
| `stageMultiClass` | per-segment pipeline | KEEP | — | — |
| `applyExtraFix` / `applyPlanFix` | functional map | KEEP | — | — |
| `answerByVoice` / `answerQuestion` | resolve reply / revision | KEEP | — | — |
| `updateSmsEdit` | keyed merge | KEEP | — | — |
| `replaceWorkbook` | state batch | KEEP | — | — |
| `readWorkbookFile` | lazy SheetJS parse | KEEP | — | — |
| `loadUploadedWorkbook` | replace + list upsert + forced save | KEEP | — | — |
| `classStudentCount` | one parse + row filter | KEEP | — | — |
| `importWorkbook` | backup + ID adoption + restore | KEEP | — | — |
| `loadDemoClasses` / `resetDemo` | seed / clearAll | KEEP | — | — |
| `announceExport` / `exportXlsx` / `exportCsv` | lazy exports | KEEP | — | — |
| `switchClass` | save + load + replace | KEEP | — | — |
| `createClass` / `renameClass` / `deleteClass` | storage moves + list update | KEEP | — | — |
| `renameStudents` | reading rename, ID history untouched | KEEP | — | — |
| `updateCell` | coerce + rename detect + replace | KEEP | — | — |
| `addSheetRow` | functional append; stale log closure | MINOR | log classLabel via `workbookRef` | correct audit attribution (bug fix) |
| `deleteSheetRow` | fresh deps, filter | KEEP | — | — |
| `selectAttendanceDate` | clear staged + hydrate | KEEP | — | — |
| midnight `check` effect | 60 s poll + ref | KEEP | — | — |
| `warn` (beforeunload) | dirtyRef guard | KEEP | — | — |
| `syncMdmFromAttendance` | fresh deps, upsert row | KEEP | — | — |
| `markAllPresent` | stale `workbook` in audit block | MINOR | snapshot `workbookRef.current` for log | correct class + statuses in audit log (bug fix) |
| `toggleAttendanceStatus` | fresh deps, row replace | KEEP | — | — |
| `markRestPresent` | blank scan + Set update | KEEP | — | — |
| `tapAttendance` / `draftRestPresent` / `discardDraft` | draft ops O(rows) | KEEP | — | — |
| `commitDirect` | per-render fn, applyPlan | KEEP | — | — |
| `saveAttendanceDraft` / `saveMeals` | draftPlan/mealsPlan → commit | KEEP | — | — |
| `guardLeave` / `confirmLeave` / `cancelLeave` | dirtyRef prompt | KEEP | — | — |
| `clearSession` | state wipe | KEEP | — | — |
| `addSheet` / `addColumnToSheet` / `renameColumnInSheet` | fresh via sheets dep | KEEP | — | — |
| `deleteSheet` | conditionally stale classLabel/length | MINOR | read via `workbookRef` | correct audit attribution (bug fix) |
| `removeColumnFromSheet` | stale classLabel in log | MINOR | log via `workbookRef` | correct audit attribution (bug fix) |
| `updateMarksSchema` | stale classLabel in log | MINOR | log via `workbookRef` | correct audit attribution (bug fix) |
| `addManualSms` | stale classLabel in log | MINOR | log via `workbookRef` | correct audit attribution (bug fix) |
| `markSmsOpened` / `markSmsSent` / `markSmsNotSent` / `deleteSms` | fresh deps, queue ops | KEEP | — | — |
| `classWorkbookKey` … `saveActiveClassLabel` | key builders / tiny IO | KEEP | — | — |
| `loadClassWorkbook` | parse + validate + seenRev | KEEP | — | — |
| `storedClassRev` / `classChangedElsewhere` | full parse for rev, rare | KEEP | — | — |
| `withoutRev` / `saveClassWorkbook` | rev-checked compare+save | KEEP | — (do not touch) | — |
| `resetRevisionsForTests` / `deleteClassWorkbook` | map clear / removeItem | KEEP | — | — |
| `readingKey` … `saveAttendanceHistory` | validated loads/saves | KEEP | — | — |
| `read` / `save` / `clearAll` | persist delegates / key sweep | KEEP | — | — |
| `isRecord` / `isWorkbook` / `loadWorkbook` / `loadList` | guards + loaders | KEEP | — | — |
| `loadSmsQueue` / `loadUndoStack` / `loadSyncLog` / `loadSettings` | validated loads | KEEP | — | — |
| `registerMigration` … `resetMigrationStateForTests` | version bookkeeping | KEEP | — | — |
| migration steps 1–3 `run` | one-time converts | KEEP | — | — |

Notes for the caller: all six MINOR findings are the same React stale-closure pattern — `useCallback` with a stable-only dep list reading `workbook` from the closure in the `logEvent` call (data writes everywhere use functional updaters and `workbookRef`, so registers are never corrupted; only the activity log misattributes). No ESLint config exists at the repo root, which is consistent with `react-hooks/exhaustive-deps` not being enforced despite scattered disable comments. No performance REPLACEs: measured persistence costs (0.25 ms save, 0.2 ms history stringify) leave ≥10× headroom on a budget phone at per-tap cadence, and every candidate "optimization" in storage.ts would touch the revision/conflict machinery, which must stay exactly as is.
## src/voice · src/auth · src/data · src/types · server/ · api/ · build/

### `toDb` — /home/user/shikshaflow/src/voice/signal.ts:31
- **What:** Converts an RMS value to dBFS, clamped at −90.
- **How:** `20·log10(rms)` with a floor; arrow const.
- **Cost:** O(1).
- **Verdict:** KEEP

### `percentile` — /home/user/shikshaflow/src/voice/signal.ts:33
- **What:** Picks the p-th percentile from a sorted array by nearest-rank.
- **How:** Index by `round((n−1)·p)`, clamped; −90 for empty input.
- **Cost:** O(1).
- **Verdict:** KEEP

### `measureSignal` — /home/user/shikshaflow/src/voice/signal.ts:39
- **What:** Computes background floor, speech level, and SNR of a recording from 50 ms frame levels.
- **How:** One pass over all samples accumulating per-frame RMS→dB, sort frame levels, take 15th/90th percentiles.
- **Cost:** O(N) over samples + O(F log F) sort of ~F≈500 frames for 25 s; no per-sample allocation. Fine at 10⁵–10⁶ samples.
- **Verdict:** KEEP

### `round` — /home/user/shikshaflow/src/voice/signal.ts:62
- **What:** Rounds to one decimal.
- **How:** `Math.round(v*10)/10`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `concatChunks` — /home/user/shikshaflow/src/voice/wav.ts:8
- **What:** Joins recorder chunks into one Float32Array.
- **How:** Sum lengths, single allocation, `set` per chunk.
- **Cost:** O(N) time/space — optimal single copy.
- **Verdict:** KEEP

### `resample` — /home/user/shikshaflow/src/voice/wav.ts:28
- **What:** Resamples audio to 16 kHz; windowed-sinc low-pass when downsampling, linear interpolation when upsampling.
- **How:** For each output sample, evaluates a Hamming-windowed sinc over `2·half+1` taps (`half = ceil(8·ratio)`, i.e. ~49 taps for 48→16 kHz), calling `Math.sin`/`Math.cos` per tap.
- **Cost:** O(N·taps) with two transcendental calls per tap: for 25 s at 48 kHz that is ~400k output samples × 49 taps ≈ 20M+ `sin`/`cos` calls on the UI thread, easily hundreds of ms on a low-end phone, once per utterance. Upsample path is O(N).
- **Verdict:** MINOR
- **Better approach:** When the ratio is an integer (48 kHz→16 kHz, ratio 3 — the commonest phone rate — and 32 kHz, ratio 2), `center = i·ratio` is an integer, so every output sample uses the *same* weight vector. Precompute it once (identical doubles, so output is bit-for-bit identical) and keep the general path for non-integer ratios (44.1 kHz unchanged). Complexity: O(N·taps) transcendentals → O(taps) transcendentals + O(N·taps) multiply-adds; roughly 5–10× faster for 48 kHz input. Risks: none for integer ratios (exact same arithmetic per tap); 44.1 kHz path byte-identical to today. A phase-cache for 44.1 kHz would change rounding, so it is deliberately not done.

```ts
export function resample(input: Float32Array, fromRate: number, toRate = TARGET_RATE): Float32Array {
  if (fromRate === toRate || input.length === 0) return input;
  const ratio = fromRate / toRate;
  const length = Math.floor(input.length / ratio);
  const out = new Float32Array(length);
  if (ratio > 1) {
    // Cut-off just under the new Nyquist limit, in cycles per input sample.
    const fc = (0.5 / ratio) * 0.92;
    const half = Math.ceil(8 * ratio);
    const tap = (t: number): number => {
      const x = 2 * Math.PI * fc * t;
      const sinc = t === 0 ? 1 : Math.sin(x) / x;
      return sinc * (0.54 + 0.46 * Math.cos((Math.PI * t) / half));
    };
    if (Number.isInteger(ratio)) {
      // 48 kHz (ratio 3) and 32 kHz (ratio 2): every output sample uses the same weights.
      const W = new Float64Array(2 * half + 1);
      for (let t = -half; t <= half; t++) W[t + half] = tap(t);
      for (let i = 0; i < length; i++) {
        const center = i * ratio;
        const from = Math.max(0, center - half);
        const to = Math.min(input.length - 1, center + half);
        let sum = 0;
        let weight = 0;
        for (let k = from; k <= to; k++) {
          const w = W[k - center + half];
          sum += input[k] * w;
          weight += w;
        }
        out[i] = weight !== 0 ? sum / weight : 0;
      }
      return out;
    }
    for (let i = 0; i < length; i++) {
      const center = i * ratio;
      const from = Math.max(0, Math.ceil(center - half));
      const to = Math.min(input.length - 1, Math.floor(center + half));
      let sum = 0;
      let weight = 0;
      for (let k = from; k <= to; k++) {
        const w = tap(k - center);
        sum += input[k] * w;
        weight += w;
      }
      out[i] = weight !== 0 ? sum / weight : 0;
    }
    return out;
  }
  for (let i = 0; i < length; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const frac = pos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}
```

### `encodeWav` — /home/user/shikshaflow/src/voice/wav.ts:66
- **What:** Encodes Float32 samples as a 16-bit mono PCM WAV byte array.
- **How:** Single ArrayBuffer (44-byte header + 2N), DataView writes, clamp and scale per sample.
- **Cost:** O(N) time/space, one allocation.
- **Verdict:** KEEP

### `trimSilence` — /home/user/shikshaflow/src/voice/wav.ts:98
- **What:** Cuts leading/trailing silence, keeping 300 ms padding each side.
- **How:** 50 ms frame RMS scan for first/last loud frame, then `subarray` (view, no copy).
- **Cost:** O(N) time, O(1) extra space.
- **Verdict:** KEEP

### `splitSamples` — /home/user/shikshaflow/src/voice/wav.ts:118
- **What:** Splits audio into ≤`maxSeconds` pieces at the quietest 50 ms near each boundary.
- **How:** While over the cap, scans the last 2 s before the limit frame-by-frame for minimum RMS; `subarray` views.
- **Cost:** O(N) overall (2 s scan per ~30 s piece), no copies.
- **Verdict:** KEEP

### `rms` — /home/user/shikshaflow/src/voice/wav.ts:142
- **What:** Root-mean-square level of a chunk.
- **How:** Single accumulation loop.
- **Cost:** O(N).
- **Verdict:** KEEP

### `useRecorder` — /home/user/shikshaflow/src/voice/useRecorder.ts:40
- **What:** React hook for push-to-talk recording: raw mono PCM via Web Audio, auto-stop on silence/no-speech/max-length, returns chunks plus SNR. Inner `finish` and `onaudioprocess` closures covered here.
- **How:** `getUserMedia` → `ScriptProcessor(4096)` (deprecated but deliberate — no worklet file); per-chunk RMS drives `setLevel` and stop timers; `measureSignal` once on finish; session ref for idempotent teardown.
- **Cost:** O(chunk) per ~85 ms audio callback plus one React state update (~12/s) for the mic animation; O(N) chunk storage. Fine.
- **Verdict:** KEEP

### `useVoice` — /home/user/shikshaflow/src/voice/useVoice.ts:41
- **What:** One mic for the app: records and sends to Sarvam when a key is available and online, else browser speech recognition. Inner `isHardFailure`, `emit`, the recorder callback, `run`, and `toggle` covered here.
- **How:** Per utterance: `concatChunks` → `resample` → `trimSilence` → `splitSamples` → `encodeWav` per piece → sequential Sarvam fetches; failed-key memo stops repeat paid failures; session ref pins the key a recording started with (SF-39).
- **Cost:** ~4 linear passes over the audio (acceptable at 10⁵–10⁶ samples; `resample` dominates, see above); one network round-trip per ≤30 s piece, sequential by design (order matters).
- **Verdict:** KEEP

### `loadPinFailures` — /home/user/shikshaflow/src/auth/users.ts:40
- **What:** Reads and validates the wrong-PIN record map from localStorage.
- **How:** JSON.parse with per-entry shape filter; `{}` on any failure.
- **Cost:** O(users) — ≤30.
- **Verdict:** KEEP

### `savePinFailures` — /home/user/shikshaflow/src/auth/users.ts:54
- **What:** Writes the failure map to localStorage.
- **How:** JSON.stringify, quota errors swallowed.
- **Cost:** O(users).
- **Verdict:** KEEP

### `afterWrongPin` — /home/user/shikshaflow/src/auth/users.ts:67
- **What:** Failure record after one more wrong PIN, exponential lockout (30 s doubling to 15 min cap).
- **How:** Pure function; `LOCKOUT_MS · 2^locks` min-capped. Lockout semantics preserved exactly.
- **Cost:** O(1).
- **Verdict:** KEEP

### `lockedForMs` — /home/user/shikshaflow/src/auth/users.ts:75
- **What:** Remaining lock time, capped so a backdated clock can't extend a lock past its own length.
- **How:** `min(until − now, MAX_LOCKOUT_MS)`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `isValidPin` — /home/user/shikshaflow/src/auth/users.ts:86
- **What:** 4-or-6-digit PIN check.
- **How:** Regex.
- **Cost:** O(1).
- **Verdict:** KEEP

### `rememberedPinLength` — /home/user/shikshaflow/src/auth/users.ts:98
- **What:** Reads a profile's known PIN length (4 or 6) from localStorage.
- **How:** JSON.parse, validated, null on failure.
- **Cost:** O(1).
- **Verdict:** KEEP

### `rememberPinLength` — /home/user/shikshaflow/src/auth/users.ts:108
- **What:** Stores or clears a profile's PIN length.
- **How:** Read-modify-write of the localStorage map, errors swallowed.
- **Cost:** O(users).
- **Verdict:** KEEP

### `hashPin` — /home/user/shikshaflow/src/auth/users.ts:119
- **What:** Salted SHA-256 of `shikshaflow:{userId}:{pin}` as hex.
- **How:** WebCrypto `subtle.digest`; userId acts as salt. Single-iteration SHA-256 is weak for a 10⁴–10⁶ keyspace, but the file documents this as device-level profile separation, not account security — deliberate.
- **Cost:** O(1) (one digest).
- **Verdict:** KEEP

### `verifyPin` — /home/user/shikshaflow/src/auth/users.ts:125
- **What:** Checks a PIN against the stored hash.
- **How:** Validity check short-circuits, then hash-and-compare (string `===` of digests; local device, comparing hashes — timing not a concern here).
- **Cost:** O(1).
- **Verdict:** KEEP

### `classesFor` — /home/user/shikshaflow/src/auth/users.ts:130
- **What:** Classes a user may see.
- **How:** Headteacher gets all; teacher filters by `includes`.
- **Cost:** O(labels × classes) — ≤20×20.
- **Verdict:** KEEP

### `loadUsers` — /home/user/shikshaflow/src/auth/users.ts:134
- **What:** Reads and shape-validates the staff list from localStorage.
- **How:** JSON.parse + type-guard filter.
- **Cost:** O(users).
- **Verdict:** KEEP

### `saveUsers` — /home/user/shikshaflow/src/auth/users.ts:153
- **What:** Writes the staff list to localStorage.
- **How:** JSON.stringify, errors swallowed.
- **Cost:** O(users).
- **Verdict:** KEEP

### `loadSessionUserId` — /home/user/shikshaflow/src/auth/users.ts:161
- **What:** Reads the per-tab session user id.
- **How:** sessionStorage get in try/catch.
- **Cost:** O(1).
- **Verdict:** KEEP

### `saveSessionUserId` — /home/user/shikshaflow/src/auth/users.ts:169
- **What:** Sets or clears the session user id.
- **How:** sessionStorage set/remove in try/catch.
- **Cost:** O(1).
- **Verdict:** KEEP

### `demoUsers` — /home/user/shikshaflow/src/auth/users.ts:185
- **What:** Builds the three demo staff profiles with hashed PINs.
- **How:** `Promise.all` over DEMO_STAFF through `hashPin`.
- **Cost:** O(3) digests, once at first launch.
- **Verdict:** KEEP

### `setPinFailure` — /home/user/shikshaflow/src/auth/useAuth.ts:42
- **What:** Updates one profile's failure record, re-reading storage each time so other tabs/reloads don't reset counts (SF-15).
- **How:** load → mutate → save; the re-read is the point.
- **Cost:** O(users) per login attempt — trivial.
- **Verdict:** KEEP

### `useLocalAuth` — /home/user/shikshaflow/src/auth/useAuth.ts:49
- **What:** Phone-only auth hook: demo seed on first launch, login with lockout, logout, staff CRUD with validation and audit logging, class-rename propagation. Inner `persist`, `login`, `logout`, `saveStaff`, `removeStaff`, `renameClassForStaff`, `setupSchool` covered here.
- **How:** State from localStorage; login re-reads failure counts from storage, applies `lockedForMs`/`afterWrongPin` exactly as users.ts defines, verifies via `verifyPin`; staff edits enforce unique names, PIN rules, last-headteacher guard, then persist the whole list.
- **Cost:** O(users) scans per operation (≤30 staff) plus one SHA-256 per login/save; no network.
- **Verdict:** KEEP

### `useAuth` — /home/user/shikshaflow/src/auth/useAuth.ts:193
- **What:** Picks server or local auth hook.
- **How:** Conditional hook call — safe because `serverMode()` is fixed at startup (documented).
- **Cost:** O(1).
- **Verdict:** KEEP

### `asStaff` — /home/user/shikshaflow/src/auth/useServerAuth.ts:28
- **What:** Server user → client StaffUser shape (empty pinHash).
- **How:** Spread.
- **Cost:** O(1).
- **Verdict:** KEEP

### `useServerAuth` — /home/user/shikshaflow/src/auth/useServerAuth.ts:30
- **What:** Server-mode auth hook: staff list refresh with offline cache, session revalidation (`auth/me`), login with offline fallback and server lockout mapping, logout, staff CRUD via API, setup flow. Inner `refreshUsers`, `login`, `logout`, `saveStaff`, `removeStaff`, `renameClassForStaff`, `setupSchool` covered here.
- **How:** All PIN checking/lockout lives on the server (423/401 mapped to the same LoginResult shapes as local mode); offline login delegates to `checkOfflineLogin` (14-day cache); session expiry via callback; delayed `refreshUsers` after class rename because the server moves assignments itself.
- **Cost:** One HTTP round-trip per operation; `refreshUsers` once per login-state change; ≤30-staff payloads. Fine.
- **Verdict:** KEEP

### `createDefaultWorkbook` — /home/user/shikshaflow/src/data/defaultWorkbook.ts:4
- **What:** Blank workbook with the four standard sheets, zero rows.
- **How:** Object literal.
- **Cost:** O(1).
- **Verdict:** KEEP

### `noise` — /home/user/shikshaflow/src/data/demoClasses.ts:38
- **What:** Deterministic 0..1 pseudo-noise from a string seed.
- **How:** FNV-1a hash mod 1000.
- **Cost:** O(seed length).
- **Verdict:** KEEP

### `roll` — /home/user/shikshaflow/src/data/demoClasses.ts:44
- **What:** Two-digit roll number string.
- **How:** padStart.
- **Cost:** O(1).
- **Verdict:** KEEP

### `demoStatus` — /home/user/shikshaflow/src/data/demoClasses.ts:55
- **What:** Deterministic Present/Absent for a demo student on a demo day, with scripted streaks.
- **How:** Lookup tables for story students, `noise` otherwise.
- **Cost:** O(1).
- **Verdict:** KEEP

### `buildDemoWorkbook` — /home/user/shikshaflow/src/data/demoClasses.ts:65
- **What:** Builds a demo class register (attendance, MDM, marks, diary).
- **How:** Maps over names/days; MDM filters all names per day via `demoStatus`.
- **Cost:** O(days × students) ≈ 400 `demoStatus` calls, demo-only, once. Trivial.
- **Verdict:** KEEP

### `buildDemoHistory` — /home/user/shikshaflow/src/data/demoClasses.ts:102
- **What:** 10 days of per-name demo attendance history.
- **How:** `Object.fromEntries` per day.
- **Cost:** O(days × students).
- **Verdict:** KEEP

### `buildDemoReading` — /home/user/shikshaflow/src/data/demoClasses.ts:112
- **What:** Six canned reading checks for class 6A.
- **How:** Inner `check` factory + literal list.
- **Cost:** O(1).
- **Verdict:** KEEP

### /home/user/shikshaflow/src/data/demoChips.ts
- Constants only (interface + `DEMO_CHIPS`): no logic to audit.

### /home/user/shikshaflow/src/data/demoScenarios.ts
- Constants only (interface + `DEMO_SCENARIOS`, `DEMO_NOISY_SIGNAL`): no logic to audit.

### `effectiveGroqKey` / `effectiveGeminiKey` / `effectiveSarvamKey` — /home/user/shikshaflow/src/types.ts:133/137/141
- **What:** Pick the Settings key, else the SERVER_KEY sentinel when the school server holds one.
- **How:** trim + fallback via `serverInfo()`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `cellKey` — /home/user/shikshaflow/src/types.ts:174
- **What:** Composite key `sheet|row|column`.
- **How:** Template string.
- **Cost:** O(1).
- **Verdict:** KEEP
- (Rest of types.ts is type declarations and constants.)

### `HttpError` (class) — /home/user/shikshaflow/server/app.ts:47
- **What:** Error carrying status and extra JSON fields.
- **How:** Trivial subclass.
- **Cost:** O(1).
- **Verdict:** KEEP

### `json` — /home/user/shikshaflow/server/app.ts:57
- **What:** JSON Response helper with no-store header.
- **How:** `JSON.stringify` + Response.
- **Cost:** O(body); the 409 conflict path can stringify a whole register (~300 KB) — inherent to conflict semantics.
- **Verdict:** KEEP

### `readJsonBody` — /home/user/shikshaflow/server/app.ts:60
- **What:** Reads and parses a JSON body with a 4 MB cap.
- **How:** content-length pre-check plus post-read length check; 400 on bad JSON.
- **Cost:** O(body) time/space, one pass.
- **Verdict:** KEEP

### `clientIp` — /home/user/shikshaflow/server/app.ts:72
- **What:** Client IP for rate-limit keys.
- **How:** First x-forwarded-for entry, else x-real-ip, else 'local'.
- **Cost:** O(1).
- **Verdict:** KEEP

### `isRecord` — /home/user/shikshaflow/server/app.ts:76
- **What:** Plain-object type guard.
- **How:** typeof/null/Array checks.
- **Cost:** O(1).
- **Verdict:** KEEP

### `looksLikeWorkbook` — /home/user/shikshaflow/server/app.ts:80
- **What:** Shape check for an uploaded workbook (≤30 sheets, each with name/columns/rows).
- **How:** `every` over sheets; deliberately does not deep-validate rows.
- **Cost:** O(sheets).
- **Verdict:** KEEP

### `cleanHistory` — /home/user/shikshaflow/server/app.ts:91
- **What:** Whitelists attendance history to valid dates and statuses.
- **How:** Regex date check, per-entry status filter into a fresh object.
- **Cost:** O(days × students) per PUT — bounded by the ~100–300 KB body. Fine.
- **Verdict:** KEEP

### `cleanReading` — /home/user/shikshaflow/server/app.ts:104
- **What:** Keeps only well-formed reading checks, newest 5,000.
- **How:** filter + slice.
- **Cost:** O(items).
- **Verdict:** KEEP

### `createApp` — /home/user/shikshaflow/server/app.ts:111
- **What:** Builds the whole HTTP handler: config gating, lazy init/demo seed, and all routes.
- **How:** Closure over store/env/now; returns wrapped `route` with HttpError→JSON mapping.
- **Cost:** O(1) construction; see per-route entries.
- **Verdict:** KEEP

### `ready` — /home/user/shikshaflow/server/app.ts:116
- **What:** Ensures the store is configured and initialised once (plus optional demo seed).
- **How:** Memoised promise, reset on failure so a transient DB error isn't cached forever.
- **Cost:** One `init` + (seed path) 3 scrypt hashes, once per process.
- **Verdict:** KEEP

### `log` — /home/user/shikshaflow/server/app.ts:134
- **What:** Appends a server-side audit event; never fails the request.
- **How:** `appendAudit` with one event, try/catch swallow.
- **Cost:** One DB transaction per logged action (advisory lock + insert). Acceptable at school scale.
- **Verdict:** KEEP

### `requireUser` — /home/user/shikshaflow/server/app.ts:142
- **What:** Validates the Bearer token and reloads the staff row, enforcing tokenVersion.
- **How:** `readToken` (HMAC, constant-time compare) then one `getStaff` round-trip — the reload is the point (PIN reset/removal/role change takes effect next request).
- **Cost:** One DB query per authenticated request.
- **Verdict:** KEEP

### `deny` — /home/user/shikshaflow/server/app.ts:151
- **What:** Logs a refusal and throws 403.
- **How:** `log` + HttpError.
- **Cost:** One audit write.
- **Verdict:** KEEP

### `limit` — /home/user/shikshaflow/server/app.ts:156
- **What:** Throws 429 when a rate bucket is exceeded.
- **How:** Delegates to `store.rateHit`.
- **Cost:** One DB upsert per check.
- **Verdict:** KEEP

### `health` — /home/user/shikshaflow/server/app.ts:162
- **What:** Reports configuration, reachability, setup state and which AI keys exist.
- **How:** Optional `listStaff` probe behind try/catch.
- **Cost:** ≤1 query.
- **Verdict:** KEEP

### `staffList` — /home/user/shikshaflow/server/app.ts:183
- **What:** Pre-login names list (id/name/role only — no classes leak).
- **How:** `listStaff` + map.
- **Cost:** One query, ≤30 rows.
- **Verdict:** KEEP

### `login` — /home/user/shikshaflow/server/app.ts:188
- **What:** PIN login with per-IP rate limit, server-side failure counting and 15-minute lockout.
- **How:** `checkServerPin` runs the full scrypt even when the user doesn't exist (timing-neutral); lock checked before hashing; counter reset on success; 423/401 with lockedUntil/attemptsLeft. Lockout and constant-time properties preserved exactly.
- **Cost:** One scrypt (N=16384 — deliberate work factor) + 3–4 DB round-trips per attempt. Fine for ≤30 staff.
- **Verdict:** KEEP

### `setup` — /home/user/shikshaflow/server/app.ts:214
- **What:** One-time first-headteacher creation gated by SETUP_TOKEN.
- **How:** Rate-limited; token equality (channel already rate-limited), empty-school check, scrypt hash, issue token.
- **Cost:** O(1) + one scrypt.
- **Verdict:** KEEP

### `staffSave` — /home/user/shikshaflow/server/app.ts:230
- **What:** Headteacher adds/edits an account; PIN reset or role change bumps tokenVersion to end open sessions.
- **How:** Loads all staff for name-uniqueness and last-headteacher checks, regex validation, scrypt only when a new PIN is given.
- **Cost:** O(staff) + ≤1 scrypt + 2 writes.
- **Verdict:** KEEP

### `staffRemove` — /home/user/shikshaflow/server/app.ts:262
- **What:** Headteacher removes an account (not self, not the last headteacher).
- **How:** listStaff checks then delete + audit.
- **Cost:** 3 DB calls.
- **Verdict:** KEEP

### `classList` — /home/user/shikshaflow/server/app.ts:274
- **What:** Classes the caller may open (metadata only).
- **How:** `listClasses` + `mayOpenClass` filter.
- **Cost:** One query, ≤20 classes.
- **Verdict:** KEEP

### `classGet` — /home/user/shikshaflow/server/app.ts:279
- **What:** Full class record for an authorised caller.
- **How:** `mayOpenClass` then `getClass` (parses whole workbook JSON).
- **Cost:** One query; ~100–300 KB JSON parse — inherent to whole-register sync design.
- **Verdict:** KEEP

### `classPut` — /home/user/shikshaflow/server/app.ts:286
- **What:** Saves a register with optimistic concurrency (baseRev); teachers may update but not create.
- **How:** Label/shape validation, `cleanHistory`/`cleanReading`, store CAS; 409 returns the server's current copy. Conflict semantics preserved by the store's single-statement CAS.
- **Cost:** One extra `getClass` only on the teacher-create guard (baseRev 0); otherwise 1 CAS write + 1 audit; O(body) sanitisation.
- **Verdict:** KEEP

### `classDelete` — /home/user/shikshaflow/server/app.ts:306
- **What:** Headteacher deletes a class and strips it from staff assignments.
- **How:** Delete, then per-staff `saveStaff` loop for those assigned.
- **Cost:** N+1 writes over ≤30 staff on a rare admin op — acceptable.
- **Verdict:** KEEP

### `classRename` — /home/user/shikshaflow/server/app.ts:314
- **What:** Renames a class, fixes the embedded classLabel, moves staff assignments.
- **How:** `renameClass` CAS, then re-read + re-put the whole record to rewrite `workbook.classLabel`, then per-staff loop.
- **Cost:** Two full-workbook round-trips (~300 KB each) + N staff writes, on a rare admin op.
- **Verdict:** KEEP

### `auditPost` — /home/user/shikshaflow/server/app.ts:329
- **What:** Accepts up to 200 device audit events, clamps and stores them on the hash chain.
- **How:** Per-user rate limit, shape filter, `clampAudit`, `dev-` id prefix (prevents forging server events), `appendAudit` dedupes by id.
- **Cost:** O(batch) validation + the store's append cost (see postgres `appendAudit`).
- **Verdict:** KEEP

### `auditGet` — /home/user/shikshaflow/server/app.ts:350
- **What:** Lists audit events; teachers see only their own or their classes'.
- **How:** Headteacher: newest n (≤1000). Teacher: fetches newest 5,000 rows in one query and filters in JS.
- **Cost:** One query, but the teacher path parses up to 5,000 rows (each with JSON details) per request to return ≤n. Bounded by design (explicit 5000 cap), single round-trip, rare endpoint — deliberate simplicity over an SQL-side filter that would change the "within the latest 5,000" semantics and the Store contract.
- **Verdict:** KEEP

### `auditVerify` — /home/user/shikshaflow/server/app.ts:357
- **What:** Headteacher-only full chain verification.
- **How:** `allAudit` + `verifyChain`.
- **Cost:** O(all rows) load + hash — full-table by definition of chain verification.
- **Verdict:** KEEP

### `proxy` — /home/user/shikshaflow/server/app.ts:363
- **What:** Forwards AI/speech requests with the server's key (key never reaches the browser).
- **How:** Two rate-limit buckets (minute/day), 4 MB body cap checked twice, per-target URL/header, 30 s timeout, opaque pass-through of the upstream body.
- **Cost:** Buffers request and response fully in memory (≤4 MB each — fine for serverless) + 2 rate-limit DB hits per call.
- **Verdict:** KEEP

### `route` — /home/user/shikshaflow/server/app.ts:397
- **What:** Parses path (Vercel `?path=` or real path) and dispatches, auth-gating everything after health/login/setup.
- **How:** Linear if-chain over ≤3 decoded segments.
- **Cost:** O(1).
- **Verdict:** KEEP

### returned handler — /home/user/shikshaflow/server/app.ts:435
- **What:** Top-level try/catch mapping HttpError to JSON and everything else to a logged 500.
- **How:** Wraps `route`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `isValidServerPin` — /home/user/shikshaflow/server/auth.ts:21
- **What:** 4–8 digit PIN guard.
- **How:** typeof + regex.
- **Cost:** O(1).
- **Verdict:** KEEP

### `scrypt` — /home/user/shikshaflow/server/auth.ts:25
- **What:** Promisified scrypt (N=16384, r=8, p=1, 32-byte key).
- **How:** node:crypto callback wrapped.
- **Cost:** ~16 MB / tens of ms per call — deliberate hashing cost.
- **Verdict:** KEEP

### `pepper` — /home/user/shikshaflow/server/auth.ts:31
- **What:** Server-side pepper derived from SESSION_SECRET.
- **How:** HMAC-SHA256 of a fixed label.
- **Cost:** O(1).
- **Verdict:** KEEP

### `hashServerPin` — /home/user/shikshaflow/server/auth.ts:35
- **What:** scrypt hash of pin+pepper with a 16-byte random salt, `scrypt$salt$key` format.
- **How:** randomBytes + scrypt.
- **Cost:** One scrypt.
- **Verdict:** KEEP

### `checkServerPin` — /home/user/shikshaflow/server/auth.ts:42
- **What:** Verifies a PIN; always does the full scrypt and a timing-safe compare even for malformed/absent hashes.
- **How:** Parses the stored format, substitutes random salt/key when malformed so timing reveals nothing; `timingSafeEqual`; `kind === 'scrypt'` checked last. Constant-time property preserved exactly as documented.
- **Cost:** One scrypt per call — deliberate.
- **Verdict:** KEEP

### `b64` / `sign` — /home/user/shikshaflow/server/auth.ts:57–58
- **What:** base64url helper and HMAC-SHA256 token signature over `sf1.{body}`.
- **How:** node:crypto.
- **Cost:** O(1).
- **Verdict:** KEEP

### `issueToken` — /home/user/shikshaflow/server/auth.ts:60
- **What:** Signed 12-hour session token carrying sub/tokenVersion/iat/exp.
- **How:** JSON → base64url → HMAC.
- **Cost:** O(1).
- **Verdict:** KEEP

### `readToken` — /home/user/shikshaflow/server/auth.ts:67
- **What:** Validates signature and expiry, returns claims or null.
- **How:** Length-checked `timingSafeEqual` on signatures, then JSON parse and claim checks.
- **Cost:** O(1).
- **Verdict:** KEEP

### `toPublic` — /home/user/shikshaflow/server/auth.ts:83
- **What:** Strips pinHash/counters from a staff row.
- **How:** Field pick; headteacher classes normalised to [].
- **Cost:** O(1).
- **Verdict:** KEEP

### `mayOpenClass` — /home/user/shikshaflow/server/auth.ts:87
- **What:** Role/class authorisation predicate.
- **How:** role check or `includes`.
- **Cost:** O(classes).
- **Verdict:** KEEP

### `newStaffId` — /home/user/shikshaflow/server/auth.ts:91
- **What:** Random staff id `u-` + 12 hex chars.
- **How:** randomBytes(6).
- **Cost:** O(1).
- **Verdict:** KEEP

### `canonical` — /home/user/shikshaflow/server/chain.ts:14
- **What:** Canonical JSON array of all hashable audit fields in fixed order.
- **How:** `JSON.stringify` of a tuple — key-order-proof by construction.
- **Cost:** O(row size).
- **Verdict:** KEEP

### `rowHash` — /home/user/shikshaflow/server/chain.ts:31
- **What:** SHA-256 over prevHash + canonical row.
- **How:** node createHash, two updates.
- **Cost:** O(row size) — one hash per event; cheap.
- **Verdict:** KEEP

### `verifyChain` — /home/user/shikshaflow/server/chain.ts:43
- **What:** Checks seq continuity, prevHash links and per-row hashes; reports the first break.
- **How:** Single pass carrying prev hash and last seq. The chain semantics are the security property — untouched.
- **Cost:** O(rows × row size).
- **Verdict:** KEEP

### `clampAudit` — /home/user/shikshaflow/server/chain.ts:57
- **What:** Caps one event's field sizes (details ≤200 items / 20 KB serialized).
- **How:** slice + a JSON.stringify size probe.
- **Cost:** O(details) per event; ≤20 KB stringify × 200 events worst case — fine.
- **Verdict:** KEEP

### `storeFromEnv` — /home/user/shikshaflow/server/config.ts:19
- **What:** Chooses Postgres, in-memory, or none from env.
- **How:** Simple branches.
- **Cost:** O(1).
- **Verdict:** KEEP

### `serverFromEnv` — /home/user/shikshaflow/server/config.ts:25
- **What:** Builds and caches one handler per process (warm serverless reuses the pool).
- **How:** Module-level memo.
- **Cost:** O(1) after first call.
- **Verdict:** KEEP

### `nodeMiddleware` — /home/user/shikshaflow/server/node.ts:5
- **What:** Adapts the web-standard handler to Node/Connect for Vite dev/preview.
- **How:** Buffers the request body, rebuilds a Request, copies status/headers, writes the response buffer.
- **Cost:** O(body) buffering both ways — fine for a dev shim with 4 MB caps.
- **Verdict:** KEEP

### `createMemoryStore` — /home/user/shikshaflow/server/store/memory.ts:8
- **What:** In-memory Store for tests/dev with the same contract as Postgres; inner `clone` (line 14, JSON deep copy for isolation) covered here.
- **How:** Maps for staff/classes, array + id Set for the audit chain, Map of timestamp lists for rate limits.
- **Cost:** `clone` is O(size) per call — a whole-workbook JSON round-trip per get/put, deliberate for value semantics in tests; never in production with Postgres.
- **Verdict:** KEEP

### memory store methods — /home/user/shikshaflow/server/store/memory.ts:17–80
- **What:** `init` (17, no-op), `listStaff` (18), `getStaff` (21), `saveStaff` (24), `deleteStaff` (27), `listClasses` (31), `getClass` (34), `putClass` (37, CAS on rev — conflict semantics match Postgres), `deleteClass` (44), `renameClass` (47), `appendAudit` (55, dedupe by id, chains via `rowHash`), `listAudit` (67), `allAudit` (70), `rateHit` (74, sliding-window list), `close` (80).
- **How:** Map/array operations with `clone` at boundaries.
- **Cost:** All O(items) with JSON cloning; test/dev only.
- **Verdict:** KEEP

### `toStaff` / `toMeta` / `toRecord` / `toAudit` — /home/user/shikshaflow/server/store/postgres.ts:69/90/98/116
- **What:** Row mappers from snake_case DB rows to domain shapes, parsing JSON text columns.
- **How:** Field mapping; `toRecord` parses the whole workbook/history (inherent to the deliberate text-column design that keeps hash bytes stable).
- **Cost:** O(row size); workbook parse ~100–300 KB per classGet/conflict.
- **Verdict:** KEEP

### `createPostgresStore` — /home/user/shikshaflow/server/store/postgres.ts:132
- **What:** Postgres-backed Store: small pool (max 3), `prepare: false` for transaction-mode poolers (deliberate serverless choice), lazy schema init.
- **How:** `postgres` tagged templates; JSON text columns (deliberate — jsonb would reorder keys under the audit hashes).
- **Cost:** O(1) construction.
- **Verdict:** KEEP

### `init` — /home/user/shikshaflow/server/store/postgres.ts:139
- **What:** Runs the idempotent schema once per process.
- **How:** Memoised `sql.unsafe(SCHEMA)`.
- **Cost:** One multi-statement DDL, once.
- **Verdict:** KEEP

### `listStaff` / `getStaff` / `saveStaff` / `deleteStaff` — /home/user/shikshaflow/server/store/postgres.ts:144/148/152/160
- **What:** Staff CRUD; `saveStaff` is a single upsert.
- **How:** One parameterised statement each.
- **Cost:** One round-trip each; ≤30 rows.
- **Verdict:** KEEP

### `listClasses` / `getClass` — /home/user/shikshaflow/server/store/postgres.ts:164/168
- **What:** Class metadata list (explicitly excludes the heavy workbook/history columns) and full class fetch.
- **How:** One query each.
- **Cost:** O(1) round-trip; getClass parses ~300 KB JSON — inherent.
- **Verdict:** KEEP

### `putClass` — /home/user/shikshaflow/server/store/postgres.ts:172
- **What:** Compare-and-swap save: insert-on-conflict-do-nothing for rev 0, `update ... where rev = baseRev` otherwise; loser gets the current record back.
- **How:** Single atomic statement per path so two devices cannot both win — the conflict-semantics security property, preserved.
- **Cost:** 1 round-trip on success, 2 on conflict; O(body) stringify (~300 KB).
- **Verdict:** KEEP

### `deleteClass` / `renameClass` — /home/user/shikshaflow/server/store/postgres.ts:190/194
- **What:** Delete with returning; rename mapping unique-violation 23505 to false.
- **How:** Single statements.
- **Cost:** One round-trip each.
- **Verdict:** KEEP

### `appendAudit` — /home/user/shikshaflow/server/store/postgres.ts:206
- **What:** Appends a batch of events to the hash chain inside a transaction serialised by an advisory lock, deduplicating by id.
- **How:** `pg_advisory_xact_lock`, one dedupe query, one tail query, then **one INSERT per event** in a loop, computing each row's hash from the previous in JS.
- **Cost:** E+2 sequential round-trips inside the lock. The hashes are computed client-side, so the inserts don't need to be sequential statements: a 200-event device batch against a remote DB (Neon at 5–20 ms RTT) holds the advisory lock 1–4 s, blocking every other append — including the `log()` call inside every login — for that long.
- **Verdict:** MINOR
- **Better approach:** Compute all rows first (same hashes, same dedupe, same ordering), then issue one multi-row insert with postgres.js's object helper. Round-trips per batch: E+2 → 3; lock hold time drops ~50–100× for large batches. Risks: none to the chain — identical seq/prevHash/hash values and identical dedupe; a mid-batch failure still aborts the whole transaction exactly as before (a failed insert already rolled back earlier ones). Parameter count (≤200×13 = 2600) is far below Postgres limits.

```ts
    async appendAudit(events: AuditInput[], actor, source) {
      if (events.length === 0) return 0;
      return sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(${AUDIT_LOCK})`;
        const ids = events.map((e) => e.id);
        const existing = new Set((await tx<{ id: string }[]>`select id from sf_audit where id = any(${ids})`).map((r) => r.id));
        const last = await tx<{ seq: string; hash: string }[]>`select seq, hash from sf_audit order by seq desc limit 1`;
        let seq = last[0] ? Number(last[0].seq) : 0;
        let prev = last[0]?.hash ?? GENESIS;
        const rows: {
          seq: number; id: string; at: string; action: string; summary: string; class_label: string;
          details: string; claimed_actor: string | null; actor: string; role: string; source: string;
          prev_hash: string; hash: string;
        }[] = [];
        for (const e of events) {
          if (existing.has(e.id)) continue;
          existing.add(e.id);
          seq++;
          const base = { ...e, seq, actor: actor.name, role: actor.role, source, prevHash: prev };
          const hash = rowHash(base);
          rows.push({
            seq, id: e.id, at: e.at, action: e.action, summary: e.summary, class_label: e.classLabel,
            details: JSON.stringify(e.details), claimed_actor: e.claimedActor ?? null,
            actor: actor.name, role: actor.role, source, prev_hash: prev, hash,
          });
          prev = hash;
        }
        if (rows.length > 0) await tx`insert into sf_audit ${tx(rows)}`;
        return rows.length;
      });
    },
```

### `listAudit` / `allAudit` — /home/user/shikshaflow/server/store/postgres.ts:232/236
- **What:** Newest-n (desc) and full-chain (asc) reads.
- **How:** One query each + row mapping.
- **Cost:** O(n) / O(all) — allAudit is for chain verification, full scan by definition.
- **Verdict:** KEEP

### `rateHit` — /home/user/shikshaflow/server/store/postgres.ts:241
- **What:** Fixed-window rate counter: one row per key per window, upserted.
- **How:** Insert-on-conflict-increment returning hits; probabilistic (2%) sweep of old buckets.
- **Cost:** One round-trip per check; the sweep amortises cleanup — deliberate and cheap.
- **Verdict:** KEEP

### `close` — /home/user/shikshaflow/server/store/postgres.ts:250
- **What:** Drains the pool.
- **How:** `sql.end({ timeout: 5 })`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `handle` (+ GET/POST/PUT/DELETE exports) — /home/user/shikshaflow/api/router.ts:7
- **What:** Vercel function entry: every /api/* request goes to the cached school-server handler.
- **How:** One-line delegation to `serverFromEnv()`.
- **Cost:** O(1).
- **Verdict:** KEEP

### `serviceWorkerSource` — /home/user/shikshaflow/build/serviceWorker.ts:9
- **What:** Generates the service-worker script for a build: precache shell, keep-previous-build activate policy, network-first navigations, cache-first hashed assets, never caches /api. Inline install/activate/fetch closures covered here.
- **How:** Template string with `JSON.stringify`-ed file list; `ignoreVary` matches the documented Origin-header quirk.
- **Cost:** O(files) at build time; runtime SW logic is O(1) per fetch.
- **Verdict:** KEEP

### `serviceWorkerPlugin` — /home/user/shikshaflow/build/serviceWorker.ts:61
- **What:** Vite build plugin emitting sw.js with the bundle's exact file list and a timestamp version.
- **How:** `generateBundle` hook, filters maps and sw.js itself.
- **Cost:** O(files), build-time only.
- **Verdict:** KEEP

---

| Function | Current approach | Verdict | Suggested approach | Expected gain |
|---|---|---|---|---|
| `toDb` (signal.ts) | log10 + clamp | KEEP | — | — |
| `percentile` | nearest-rank index | KEEP | — | — |
| `measureSignal` | one pass + frame-level sort | KEEP | — | — |
| `round` | round to 0.1 | KEEP | — | — |
| `concatChunks` | single alloc + set | KEEP | — | — |
| `resample` | per-output-sample windowed sinc, sin/cos per tap | MINOR | precompute the (constant) weight vector when ratio is an integer (48/32 kHz); general path unchanged | ~5–10× faster 48 kHz→16 kHz, bit-identical output |
| `encodeWav` | DataView, one buffer | KEEP | — | — |
| `trimSilence` | frame RMS scan + subarray | KEEP | — | — |
| `splitSamples` | quietest-frame cut, subarray views | KEEP | — | — |
| `rms` | single loop | KEEP | — | — |
| `useRecorder` | ScriptProcessor + RMS auto-stop | KEEP | — | — |
| `useVoice` | record → resample/trim/split → Sarvam, browser fallback | KEEP | — | — |
| `loadPinFailures`/`savePinFailures` | validated localStorage JSON | KEEP | — | — |
| `afterWrongPin` | exponential lockout, capped | KEEP | — | — |
| `lockedForMs` | capped remaining time | KEEP | — | — |
| `isValidPin` | regex | KEEP | — | — |
| `rememberedPinLength`/`rememberPinLength` | localStorage map | KEEP | — | — |
| `hashPin` | salted SHA-256 (documented device-level) | KEEP | — | — |
| `verifyPin` | validate + hash compare | KEEP | — | — |
| `classesFor` | role filter | KEEP | — | — |
| `loadUsers`/`saveUsers` | validated localStorage JSON | KEEP | — | — |
| `loadSessionUserId`/`saveSessionUserId` | sessionStorage | KEEP | — | — |
| `demoUsers` | Promise.all over 3 hashes | KEEP | — | — |
| `setPinFailure` | re-read storage each write | KEEP | — | — |
| `useLocalAuth` | localStorage auth + lockout + staff CRUD | KEEP | — | — |
| `useAuth` | startup-fixed hook switch | KEEP | — | — |
| `asStaff` | spread | KEEP | — | — |
| `useServerAuth` | server auth, offline fallback, API CRUD | KEEP | — | — |
| `createDefaultWorkbook` | object literal | KEEP | — | — |
| `noise` | FNV-1a mod 1000 | KEEP | — | — |
| `roll` | padStart | KEEP | — | — |
| `demoStatus` | scripted + seeded noise | KEEP | — | — |
| `buildDemoWorkbook` | map days × names | KEEP | — | — |
| `buildDemoHistory` | fromEntries per day | KEEP | — | — |
| `buildDemoReading` | literal list | KEEP | — | — |
| demoChips.ts / demoScenarios.ts | constants only | KEEP | — | — |
| `effective*Key` (types.ts) | trim + server fallback | KEEP | — | — |
| `cellKey` | template string | KEEP | — | — |
| `HttpError`/`json` | status + JSON Response | KEEP | — | — |
| `readJsonBody` | 4 MB-capped text + parse | KEEP | — | — |
| `clientIp` | forwarded-for parse | KEEP | — | — |
| `isRecord`/`looksLikeWorkbook` | shape guards | KEEP | — | — |
| `cleanHistory`/`cleanReading` | whitelist copy | KEEP | — | — |
| `createApp` | closure over deps, route dispatch | KEEP | — | — |
| `ready` | memoised init, reset on failure | KEEP | — | — |
| `log` | best-effort appendAudit | KEEP | — | — |
| `requireUser` | HMAC token + staff reload | KEEP | — | — |
| `deny`/`limit` | log+403 / rateHit+429 | KEEP | — | — |
| `health` | probe + flags | KEEP | — | — |
| `staffList` | listStaff map | KEEP | — | — |
| `login` (server) | always-scrypt, server lockout | KEEP | — | — |
| `setup` | token-gated first account | KEEP | — | — |
| `staffSave`/`staffRemove` | validated CRUD, tokenVersion bump | KEEP | — | — |
| `classList`/`classGet` | authz + fetch | KEEP | — | — |
| `classPut` | sanitize + CAS, 409 with current | KEEP | — | — |
| `classDelete`/`classRename` | delete/rename + staff loop | KEEP | — | — |
| `auditPost` | clamp + prefixed ids + append | KEEP | — | — |
| `auditGet` | one query (teachers: newest 5000 filtered in JS) | KEEP | — | — |
| `auditVerify` | allAudit + verifyChain | KEEP | — | — |
| `proxy` | buffered pass-through with server key | KEEP | — | — |
| `route` / handler | if-chain + error mapping | KEEP | — | — |
| `isValidServerPin` | regex | KEEP | — | — |
| `scrypt`/`pepper`/`hashServerPin` | scrypt N=16384 + HMAC pepper | KEEP | — | — |
| `checkServerPin` | full-work, timingSafeEqual | KEEP | — | — |
| `b64`/`sign`/`issueToken`/`readToken` | HMAC-SHA256 token, timing-safe verify | KEEP | — | — |
| `toPublic`/`mayOpenClass`/`newStaffId` | field pick / includes / randomBytes | KEEP | — | — |
| `canonical`/`rowHash` | fixed-order tuple JSON + SHA-256 | KEEP | — | — |
| `verifyChain` | single-pass link check | KEEP | — | — |
| `clampAudit` | slice + size probe | KEEP | — | — |
| `storeFromEnv`/`serverFromEnv` | env branch + memo | KEEP | — | — |
| `nodeMiddleware` | buffer → Request → copy back | KEEP | — | — |
| `createMemoryStore` + methods | Maps + JSON clone, CAS putClass | KEEP | — | — |
| `toStaff`/`toMeta`/`toRecord`/`toAudit` | row mappers, JSON-text parse | KEEP | — | — |
| `createPostgresStore`/`init` | small pool, prepare:false, memoised DDL | KEEP | — | — |
| staff/class CRUD (postgres) | single parameterised statements; putClass = atomic CAS | KEEP | — | — |
| `appendAudit` (postgres) | per-event INSERT loop inside advisory-locked txn | MINOR | compute all chained rows in JS, one multi-row `insert ... ${tx(rows)}` | E+2 → 3 round-trips; lock held ms instead of seconds for 200-event batches; identical hashes/dedupe |
| `listAudit`/`allAudit`/`rateHit`/`close` | desc/asc reads; fixed-window upsert + 2% sweep | KEEP | — | — |
| `handle` (api/router.ts) | delegate to cached handler | KEEP | — | — |
| `serviceWorkerSource` | generated precache + network-first nav SW | KEEP | — | — |
| `serviceWorkerPlugin` | generateBundle emit | KEEP | — | — |

---

# Overall summary

**Verdict counts:** ~670 functions reviewed → **0 REPLACE · 17 MINOR · ~650 KEEP.**

The full function-by-function summary table is split per module (each module section above ends with its own table, in file order, covering every function of that module). The table below collects only the functions whose verdict is not KEEP — every other function's row reads "current approach / KEEP / — / —".

## All non-KEEP findings

| Function | Current approach | Verdict | Suggested approach | Expected gain |
|---|---|---|---|---|
| `resample` — src/voice/wav.ts:28 | Windowed-sinc resampler computing `sin`/`cos` per tap per output sample (~20M transcendentals for 25 s of 48 kHz audio) | MINOR | Precompute the weight vector once when the rate ratio is an integer (48 kHz and 32 kHz mics — the common case); general path unchanged | ~5–10× faster audio prep per voice command (hundreds of ms → tens of ms on a budget phone); output bit-identical |
| `pull` — src/lib/serverSync.ts:395 | JSON-parses every unchanged class's whole stored workbook on every pull (every 120 s + every tab focus) just to check it exists | MINOR | Raw `getItem` existence check | Up to ~1 MB of throwaway `JSON.parse` per pull → a few `getItem` calls; several ms saved repeatedly on low-end phones (server mode only) |
| `appendAudit` — server/store/postgres.ts:206 | One INSERT round-trip per event inside an advisory-locked transaction (E+2 round-trips; a 200-event batch holds the lock 1–4 s on a remote DB) | MINOR | Compute all chained rows in JS, then one multi-row insert | E+2 → 3 round-trips; lock held milliseconds instead of seconds; identical hashes and dedupe (server mode only) |
| `markAllPresent` — src/store/useShikshaStore.ts:1616 | `useCallback` deps `[showToast]`: the audit block reads `workbook` frozen at first render → wrong class AND wrong before→after statuses in the activity log | MINOR | Snapshot `workbookRef.current` at call time for the audit block | Correct activity-log entries (bug fix, not performance); register data itself was never at risk |
| `deleteSheet` — src/store/useShikshaStore.ts:1819 | Deps omit `workbook.classLabel`; stale when switching between classes with the same tab count | MINOR | Read label and tab count through `workbookRef` | Correct audit attribution (bug fix) |
| `addSheetRow` — src/store/useShikshaStore.ts:1466 | Deps `[showToast]`; audit `classLabel` frozen at first render | MINOR | Log via `workbookRef.current.classLabel` | Correct audit attribution (bug fix) |
| `removeColumnFromSheet` — src/store/useShikshaStore.ts:1906 | Same stale-closure pattern | MINOR | Log via `workbookRef` | Correct audit attribution (bug fix) |
| `updateMarksSchema` — src/store/useShikshaStore.ts:1937 | Same stale-closure pattern | MINOR | Log via `workbookRef` | Correct audit attribution (bug fix) |
| `addManualSms` — src/store/useShikshaStore.ts:1968 | Same stale-closure pattern | MINOR | Log via `workbookRef` | Correct audit attribution (bug fix) |
| `exportWorkbookXlsx` — src/lib/xlsxIO.ts:279 | Tab-name dedup `while (used.has(name))` re-uses the frozen `used.size` as the suffix, so crafted tab names loop forever | MINOR | Incrementing counter in the dedup loop | Removes a rare UI-hang bug; ordinary exports byte-identical |
| `uploadAudit` — src/lib/serverSync.ts:379 | Parses the ~3,000-id "sent" list on every 30 s flush even when nothing is unsent; rebuilds the `live` Set inside the batch loop | MINOR | Cache the parsed set behind a raw-string compare (same pattern audit.ts already uses); hoist `live` | O(E) parse per flush → O(1) steady state; first full upload O(E²/200) → O(E) (server mode only) |
| `phoneticKey` — src/agent/fuzzy.ts:32 | 12 chained regex replaces, recomputed for the same roster names dozens-to-thousands of times per voice command | MINOR | Memoize in a capped module-level `Map` | Cuts most of the fuzzy-matching regex work (~ms worst case per command on a budget phone); output identical |
| `extractPeriod` — src/agent/normalize.ts:205 | Builds two large-alternation regexes (`new RegExp` over a ~230-word pattern) on every call; called ≥2× per command | MINOR | Hoist both regexes to module scope | Tens of µs per voice command; identical behavior |
| `parseDiary` — src/agent/localParser.ts:433 | Builds two large present-count regexes per diary command | MINOR | Hoist to module scope | µs per diary command; identical behavior |
| `markedBy` — src/components/HeadteacherView.tsx:32 | Linear `syncLog.find` per class, called twice per class in JSX, every render of the school view | MINOR | `useMemo` a label→text Map per sync-log change | O(2·classes·log) per render → O(1) lookups; small but free |
| `longDate` — src/components/VoiceHub.tsx:27 | `toLocaleDateString` builds a locale formatter internally on every call, re-run on every toast/sync re-render | MINOR | Module-level cached `Intl.DateTimeFormat` + per-ISO Map | ~0.1–1 ms per re-render tick on low-end phones |
| `duplicateNames` — src/lib/students.ts:97 | O(n²) `findIndex` dedupe over the roster | MINOR | Emitted-`Set` second pass | O(n²) → O(n); unmeasurable at n ≤ 60 — cleanliness only |

## REPLACE items in priority order

**There are none.** Not one function uses a wrong or wasteful-enough approach to clear the bar of "real and measurable improvement" at this app's scale. That is the honest answer, not a soft one: nine independent reviewers each tried hard to find REPLACE-grade problems, and the code's deliberate choices (immutable rebuilds, revision-checked saves, validate-on-every-read, always-full-scrypt logins) are the right ones even where they look expensive.

## MINOR items in priority order (biggest impact first)

All of these are now applied; the order below is the order they were judged worth doing, and the commit for each is named. Complete rewritten functions are in the module sections above, at the cited line numbers.

1. **`resample` (src/voice/wav.ts:28)** — the only finding with a user-feelable win: every voice command on a 48 kHz mic (most Android phones) pays hundreds of ms of redundant trigonometry before the audio is sent for transcription. Integer-ratio weight caching makes it ~5–10× faster with bit-identical output.
2. **The six activity-log stale-closure bugs in the store** (`markAllPresent`, `deleteSheet`, `addSheetRow`, `removeColumnFromSheet`, `updateMarksSchema`, `addManualSms`) — not performance but correctness: after switching classes, these actions are written into the activity log under the *previous* class's name (and `markAllPresent` logs wrong before→after statuses). Register data is never corrupted — all data writes already use functional updaters and `workbookRef` — only the log misattributes. All six are the same one-line pattern fix.
3. **`pull` (src/lib/serverSync.ts:395)** — school-server mode parses every unchanged class's full workbook JSON every 2 minutes and on every tab focus. Existence check instead of parse.
4. **`appendAudit` (server/store/postgres.ts:206)** — a 200-event audit upload holds the server's global audit lock for seconds instead of milliseconds. Multi-row insert, identical hash chain.
5. **`uploadAudit` (src/lib/serverSync.ts:379)** — stops re-parsing ~3,000 sent-ids every 30 s when nothing changed.
6. **`phoneticKey` (src/agent/fuzzy.ts:32)** — memoization cuts most of the per-command fuzzy-matching cost on budget phones.
7. **`exportWorkbookXlsx` (src/lib/xlsxIO.ts:279)** — fixes a rare but real infinite-loop hang on pathological tab names.
8. **`extractPeriod` + `parseDiary` regex hoists** — small, zero-risk.
9. **`markedBy` (HeadteacherView) and `longDate` (VoiceHub) memoization** — small render-path savings.
10. **`duplicateNames` (src/lib/students.ts:97)** — cleanliness only.

**What was deliberately NOT flagged:** the multi-tab revision/conflict machinery (`saveClassWorkbook`, the persistence effect, storage-event handling), the validate-every-read storage loaders, the intentionally expensive crypto (PBKDF2 150k, scrypt N=16384, always-hash logins), and the whole-register sync design. Several of these look "optimizable" but each cheaper variant would weaken a documented safety property. The five optimizations already shipped in PR #28 (audit-log fast path, schema cache, lazy profile split, grid memoization) are likewise not re-suggested here.
