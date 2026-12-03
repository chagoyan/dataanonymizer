// Core logic tests for student-data-anonymizer.html: CSV parsing and separator detection,
// encoding, key files, decoding, the wrong-key check and formula neutralization.
// Runs the page's own Core module (the code between `const Core =` and `/* CORE:END */`).
// Run: npm test (from this folder), or node core.test.mjs [path/to/page.html]
// Labels like P1-2 or R6-2 name the Codex review finding a test was written for.
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { loadCore } from './lib/load-core.mjs';
const file = process.argv[2] || fileURLToPath(new URL('../student-data-anonymizer.html', import.meta.url));
const Core = loadCore(file);
let fails = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); if (!cond) fails++; };
const enc = (csv, key = null) => Core.encode(Core.tableFromText(csv, 'r.csv'), { idCol: 0, shareCols: [3], lastCol: 1, firstCol: 2, sort: false, key });
const H = 'Student ID,Last Name,First Name,Mark\n';

// P1-2: distinct IDs that differ only by leading zeros stay separate.
{
  const r = enc(H + '00123,Alvarez,Maria,A\n123,Brown,Kevin,F\n0123,Chen,Lily,C\n');
  check('P1-2 three zero-variants get three AnonymousIDs', new Set(r.rows.map(x => x[0])).size === 3, JSON.stringify(r.rows));
  check('P1-2 names not overwritten', r.key.students.map(s => `${s.RealStudentID}:${s.LastName}`).join(',') === '00123:Alvarez,123:Brown,0123:Chen', JSON.stringify(r.key.students));
  check('P1-2 conflict reported', r.stats.zeroConflicts.length === 1 && r.stats.zeroConflicts[0].length === 3, JSON.stringify(r.stats.zeroConflicts));
  const back = Core.keyFromJSON(r.key.toJSON('2026-12-02T00:00:00-08:00'), 'k.json');
  check('P1-2 resulting key loads cleanly', back.key.size === 3);
}
// P1-2 with a prior key: key has 00123; new roster has 00123 and 123 -> 00123 reuses, 123 is new.
{
  const k1 = enc(H + '00123,Alvarez,Maria,A\n').key;
  const r = enc(H + '00123,Alvarez,Maria,A\n123,Brown,Kevin,F\n', k1);
  const maria = k1.students[0].AnonymousID;
  check('P1-2 prior key: 00123 keeps its ID', r.rows[0][0] === maria);
  check('P1-2 prior key: 123 gets a new ID', r.rows[1][0] !== maria && r.stats.created.length === 1);
  check('P1-2 prior key: Maria keeps her name', r.key.byAnon.get(maria).LastName === 'Alvarez');
}
// Regression: Excel-stripped zeros still match an existing key when unambiguous.
{
  const k1 = enc(H + '0041872,Garcia,Ana,B\n0038215,ONeil,Marcus,F\n').key;
  const r = enc(H + '41872,Garcia,Ana,B\n38215,ONeil,Marcus,F\n', k1);
  check('regression: stripped zeros reuse key IDs', r.stats.created.length === 0 && r.stats.zeroMatched.length === 2, JSON.stringify(r.stats.zeroMatched));
  check('regression: no false conflict', r.stats.zeroConflicts.length === 0);
}
// Regression: repeated rows of one student share one ID.
{
  const r = enc(H + '0041872,Garcia,Ana,B\n0041872,Garcia,Ana,C\n');
  check('regression: same student, one ID', r.rows[0][0] === r.rows[1][0] && r.key.size === 1);
}

// P1-3: headers and ID cells are neutralized.
{
  const key = enc(H + '1000000,A,B,C\n1000001,D,E,F\n').key;
  const good = key.students[0].AnonymousID;
  const csv = Core.toCSV(['AnonymousID', '=HYPERLINK("http://evil.example","x")', '@cmd', 'Note', 'Delta'], [
    [good, 'a', 'x', '=1+1', '-3'],
    ['=HYPERLINK("http://evil.example","click")', 'b', 'x', 'ok', '+2.5'],
    ['=' + good.replace('-', ''), 'c', 'x', 'ok', '-12%'],
    ['', 'd', 'x', 'ok', ''],
  ]);
  const t = Core.tableFromText(csv, 'ai.csv');
  const res = Core.decode(t, 0, key);
  const dangerous = (v) => typeof v === 'string' && /^[=@\t\r]/.test(v);
  check('P1-3 no header starts a formula', !res.headers.some(dangerous), JSON.stringify(res.headers));
  check('P1-3 no cell starts a formula', !res.rows.flat().some(dangerous));
  check('P1-3 invalid formula ID exported as text', res.rows[1][0].startsWith("'="), res.rows[1][0]);
  check('P1-3 formula-prefixed valid ID still matches, as text', res.rows[2][0] === "'=" + good.replace('-', '') && res.rows[2].at(-1) === Core.STATUS.matched, JSON.stringify(res.rows[2]));
  check('P1-3 plain numbers untouched', res.rows[0][7] === '-3' && res.rows[1][7] === '+2.5' && res.rows[2][7] === '-12%', JSON.stringify(res.rows.map(r => r[7])));
  check('P1-3 counts', res.neutralized === 3 && res.neutralizedHeaders === 2, `cells=${res.neutralized} headers=${res.neutralizedHeaders}`);
  check('P1-3 added columns in place', res.headers.slice(1, 4).join() === 'RealStudentID,LastName,FirstName' && res.headers.at(-1) === 'DecodeStatus');
  check('P1-3 matched row decoded', res.rows[0][1] === '1000000' && res.rows[0][2] === 'A');
  check('P1-3 missing ID row kept', res.rows[3].at(-1) === Core.STATUS.missing);
}
// P1-3: imported header that already uses an output name still gets a unique added name.
{
  const key = enc(H + '1000000,A,B,C\n').key;
  const t = Core.tableFromText(Core.toCSV(['AnonymousID', 'RealStudentID'], [[key.students[0].AnonymousID, 'x']]), 'ai.csv');
  const res = Core.decode(t, 0, key);
  check('P1-3 duplicate output header renamed', res.headers.join() === 'AnonymousID,RealStudentID_decoded,LastName,FirstName,RealStudentID,DecodeStatus', res.headers.join());
}

// Demo data round trip (the in-app demo path), using the page's own DEMO_CSV and demoResultsCSV.
{
  const html = fs.readFileSync(file, 'utf8');
  const demoSrc = html.slice(html.indexOf('const DEMO_CSV'), html.indexOf('/* ====', html.indexOf('function demoResultsCSV')));
  const ctx = { Core };
  vm.createContext(ctx);
  vm.runInContext(demoSrc + '\nthis.DEMO_CSV = DEMO_CSV; this.demoResultsCSV = demoResultsCSV;', ctx);
  const t = Core.tableFromText(ctx.DEMO_CSV, 'demo_students.csv');
  const r = Core.encode(t, { idCol: 0, shareCols: [4, 6, 7, 8, 9, 10, 11], lastCol: 1, firstCol: 2, sort: true, key: null });
  check('demo encode: 10 students, 27 rows', r.stats.uniqueStudents === 10 && r.rows.length === 27, `${r.stats.uniqueStudents} / ${r.rows.length}`);
  const keyText = r.key.toJSON(Core.isoLocal());
  const key = Core.keyFromJSON(keyText, 'KEY_demo.json').key;
  const rt = Core.tableFromText(ctx.demoResultsCSV(key), 'demo_ai_results.csv');
  const d = Core.decode(rt, Core.detectAnonColumn(rt), key);
  check('demo decode: 6 matched, 1 invalid, 1 no match, 1 missing', d.counts.matched === 6 && d.counts.invalid === 1 && d.counts.noMatch === 1 && d.counts.missing === 1, JSON.stringify(d.counts));
  check('demo decode: HYPERLINK neutralized', d.neutralized >= 1);
  check('demo decode: no few-students warning (6 students)', d.keyCheck && !d.keyCheck.fewStudents, JSON.stringify(d.keyCheck));
}

/* ---------------- P1-1: wrong-key guard ---------------- */
const roster = (n, offset) => H + Array.from({ length: n }, (_, i) => `${String(offset + i).padStart(7, '0')},Last${offset + i},First${offset + i},B`).join('\n') + '\n';
const viaFile = (key, name = 'KEY.json') => Core.keyFromJSON(key.toJSON('2026-12-02T00:00:00-08:00'), name).key;
const results = (ids, header = 'AnonymousID') => Core.toCSV([header, 'Risk'], ids.map(id => [id, 'High']));
const tryDecode = (csv, key, keyName = 'KEY_test.json') => {
  const t = Core.tableFromText(csv, 'ai.csv');
  try { return { res: Core.decode(t, Core.detectAnonColumn(t), key, { keyName }) }; }
  catch (err) { return { err }; }
};

// Wrong key, 1,000 students, 20 independent runs: every run must stop with no student info.
{
  let stopped = 0, falseMatchesAvailable = 0, msg = '';
  for (let run = 0; run < 20; run++) {
    const a = enc(roster(1000, 1000000)).key, b = viaFile(enc(roster(1000, 2000000)).key);
    const { res, err } = tryDecode(results(a.students.map(s => s.AnonymousID)), b);
    if (err instanceof Core.UserError && err.keyCheck && !res) { stopped++; falseMatchesAvailable += err.keyCheck.found; msg = err.message; }
  }
  check('P1-1 wrong key stops every time (20/20)', stopped === 20, `stopped ${stopped}/20; chance overlaps blocked: ${falseMatchesAvailable}`);
  check('P1-1 message names the key and says nothing was decoded', /“KEY_test\.json”/.test(msg) && /probably the wrong key/.test(msg) && /Nothing was decoded/.test(msg), msg.split('\n')[0]);
}
// Right key: decodes fully, no few-students warning.
{
  const a = enc(roster(1000, 1000000)).key;
  const { res, err } = tryDecode(results(a.students.map(s => s.AnonymousID)), viaFile(a));
  check('P1-1 right key decodes all 1,000', !err && res.counts.matched === 1000 && !res.keyCheck.fewStudents, err ? err.message : JSON.stringify(res.keyCheck));
}
// AI dropped/renamed the header and extra columns: guard still works from ID values alone.
{
  const a = enc(roster(50, 1000000)).key, b = viaFile(enc(roster(50, 2000000)).key);
  const bare = 'id\n' + a.students.map(s => s.AnonymousID.toLowerCase().replace('-', '')).join('\n') + '\n';
  const right = tryDecode(bare, viaFile(a)), wrong = tryDecode(bare, b);
  check('P1-1 renamed header, ID-only file: right key decodes', !right.err && right.res.counts.matched === 50, right.err && right.err.message);
  check('P1-1 renamed header, ID-only file: wrong key stops', wrong.err instanceof Core.UserError && !!wrong.err.keyCheck);
}
// Outdated copy of the right key: allowed when most students are in it, stopped when few are.
{
  const v1 = enc(roster(300, 1000000)).key;
  const v2 = enc(roster(400, 1000000), v1).key; // same lineage, 100 students added
  const ids = v2.students.map(s => s.AnonymousID);
  const ok = tryDecode(results(ids), viaFile(v1));
  check('P1-1 older key copy (300 of 400) decodes, and its matches are correct', !ok.err && ok.res.counts.matched === 300 && ok.res.counts.noMatch === 100 &&
    ok.res.rows.filter(r => r.at(-1) === Core.STATUS.matched).every(r => v1.byAnon.get(r[0]).RealStudentID === r[1]));
  const tiny = enc(roster(30, 1000000)).key, big = enc(roster(1000, 1000000), tiny).key;
  const stop = tryDecode(results(big.students.map(s => s.AnonymousID)), viaFile(tiny));
  check('P1-1 very old key copy (30 of 1,000) stops, telling you to load the newest copy', stop.err instanceof Core.UserError && /newest copy/.test(stop.err.message));
}
// Threshold boundary: more than half must be found.
{
  const a = enc(roster(3, 1000000)).key, other = enc(roster(3, 2000000)).key;
  const [x, y, z] = a.students.map(s => s.AnonymousID), w = other.students[0].AnonymousID;
  check('P1-1 1 of 2 found → stops', tryDecode(results([x, w]), viaFile(a)).err instanceof Core.UserError);
  const r = tryDecode(results([x, y, w]), viaFile(a));
  check('P1-1 2 of 3 found → decodes', !r.err && r.res.counts.matched === 2, r.err && r.err.message);
  check('P1-1 0 of 1 found → stops with single-ID wording', /The one AnonymousID in this file isn't in/.test(tryDecode(results([w]), viaFile(a)).err?.message || ''));
  check('P1-1 duplicates of one ID count once', tryDecode(results([w, w, w, x]), viaFile(a)).err instanceof Core.UserError);
}
// Only invalid/missing IDs: guard has nothing to judge, decode proceeds and labels them.
{
  const a = enc(roster(3, 1000000)).key;
  const r = tryDecode(Core.toCSV(['AnonymousID', 'Risk'], [['S-1234', 'x'], ['', 'y']]), viaFile(a));
  check('P1-1 no valid IDs: no stop, rows labeled', !r.err && r.res.counts.invalid === 1 && r.res.counts.missing === 1 && !r.res.keyCheck.fewStudents, r.err && r.err.message);
}

/* ---------------- Few-students warning ---------------- */
{
  const a = viaFile(enc(roster(10, 1000000)).key);
  const ids = a.students.map(s => s.AnonymousID);
  for (const [n, expect] of [[1, true], [4, true], [5, false], [10, false]]) {
    const { res, err } = tryDecode(results(ids.slice(0, n)), a);
    check(`few-students: ${n} student${n === 1 ? '' : 's'} → warning ${expect ? 'shown' : 'not shown'}`, !err && res.keyCheck.fewStudents === expect, err ? err.message : JSON.stringify(res.keyCheck));
  }
  // Many rows for few students still counts students, not rows.
  const { res } = tryDecode(results([...Array(40)].map((_, i) => ids[i % 3])), a);
  check('few-students: 40 rows for 3 students → warning shown', res && res.keyCheck.fewStudents && res.keyCheck.distinct === 3);
  // The residual case the warning exists for: a wrong key that contains the one ID by chance.
  const lone = enc(roster(1, 3000000)).key.students[0];
  const forged = Core.keyFromJSON(JSON.stringify({ format: 'chs-student-data-anonymizer-key', formatVersion: 1, students: [{ AnonymousID: lone.AnonymousID, RealStudentID: '9999999', LastName: 'Wrong', FirstName: 'Kid' }] }), 'KEY_other.json').key;
  const r2 = tryDecode(results([lone.AnonymousID]), forged);
  check('few-students: chance match in a wrong key decodes, but with the warning', !r2.err && r2.res.counts.matched === 1 && r2.res.keyCheck.fewStudents);
}

/* ---------------- P2-1: $ sequences survive key serialization ---------------- */
for (const nm of ['Ca$$h', "O$'Neil", 'A$&B', 'Pre$`fix', '$1$<x>']) {
  const r = enc(`${H}1000001,${nm},Te$&st,A\n$$42,Plain,Name,B\n`);
  let back = null, msg = '';
  try { back = Core.keyFromJSON(r.key.toJSON('2026-12-02T00:00:00-08:00'), 'k.json').key; } catch (e) { msg = e.message.split('\n')[0]; }
  check(`P2-1 key round-trips ${JSON.stringify(nm)}`, back && back.students[0].LastName === nm && back.students[0].FirstName === 'Te$&st' && back.students[1].RealStudentID === '$$42', msg || (back && JSON.stringify(back.students)));
}
{
  const r = enc(`${H}1000001,Lee,Ann,A\n`), json = r.key.toJSON('2026-12-02T00:00:00-08:00');
  check('P2-1 key file layout unchanged (one student per line)', /"students": \[\n    \{"AnonymousID":"S-\d{6}","RealStudentID":"1000001","LastName":"Lee","FirstName":"Ann"\}\n  \]/.test(json));
  check('P2-1 empty key serializes as []', /"students": \[\]/.test(new Core.KeyStore().toJSON('x')));
}

/* ---------------- P2-2: delimiter detection ignores quoted content ---------------- */
for (const [label, text, want] of [
  ['comma file, quoted header with semicolons', '"Notes; comments; extra; more",Student ID\n"x",1000001\n', ['Notes; comments; extra; more', 'Student ID']],
  ['comma file, quoted header with tabs', '"Course\tTitle\tLong",ID\nx,1\n', ['Course\tTitle\tLong', 'ID']],
  ['tab file, multiline quoted header', '"Student\nID"\tLast Name\tMark\n1000001\tLee\tA\n', ['Student\nID', 'Last Name', 'Mark']],
  ['semicolon file, multiline quoted header', '"Student\nID";Last Name;Mark\n1000001;Lee;A\n', ['Student\nID', 'Last Name', 'Mark']],
  ['escaped quotes in header', '"He said ""a;b;c""",ID\nx,1\n', ['He said "a;b;c"', 'ID']],
  ['plain comma', 'ID,Name,Mark\n1,Lee,A\n', ['ID', 'Name', 'Mark']],
  ['plain tab', 'ID\tName\tMark\n1\tLee\tA\n', ['ID', 'Name', 'Mark']],
  ['plain semicolon', 'ID;Name;Mark\n1;Lee;A\n', ['ID', 'Name', 'Mark']],
  ['CRLF + BOM', '﻿ID,Name\r\n1,Lee\r\n', ['ID', 'Name']],
]) {
  const t = Core.tableFromText(text, 'x.csv');
  check(`P2-2 ${label}`, JSON.stringify(t.headers) === JSON.stringify(want), JSON.stringify(t.headers));
}
{
  let threw = false;
  try { Core.tableFromText('"never closed,ID\n1,2\n', 'x.csv'); } catch (e) { threw = /never closed/.test(e.message); }
  check('P2-2 unclosed quote still reported as malformed', threw);
}

/* ---------------- P2-3: alternate-ID headers flagged regardless of case ---------------- */
for (const h of ['SSID', 'Ssid', 'ssid', 'State Student Id', 'STATE STUDENT ID', 'State_ID', 'Student Number', 'student #', 'Permanent Id', 'Perm ID', 'Username', 'User Name', 'Login', 'PIN', 'Locker', 'Lunch Number', 'Lunch_ID', 'StudentID', 'SISID', 'Course Id'])
  check(`P2-3 "${h}" flagged as another ID`, Core.flagFor(h) === 'another ID', String(Core.flagFor(h)));
for (const h of ['Grade', 'Midterm', 'Paid', 'Period', 'Course Title', 'Mark', 'Absences', 'Tardies', 'Teacher', 'Valid', 'Spinning'])
  check(`P2-3 "${h}" not flagged`, Core.flagFor(h) === null, String(Core.flagFor(h)));
for (const [h, want] of [['Last Name', 'name'], ['Birthdate', 'birthdate'], ['Parent Email', 'email'], ['Counselor Notes', 'free text']])
  check(`P2-3 "${h}" keeps its "${want}" flag`, Core.flagFor(h) === want, String(Core.flagFor(h)));


/* ---------------- Review 2, finding 1: confirm the key to recover rows ---------------- */
{
  const a = viaFile(enc(roster(3, 1000000)).key);
  const real = a.students[0].AnonymousID;
  let invented; do { invented = Core.makeAnonId(); } while (a.byAnon.has(invented));
  const csv = results([real, invented]);
  const stop = tryDecode(csv, a);
  check('confirm: 1 of 2 found still stops by default', stop.err instanceof Core.UserError && stop.err.keyCheck.found === 1 && stop.err.keyCheck.distinct === 2 && stop.err.keyCheck.canConfirm);
  const t = Core.tableFromText(csv, 'ai.csv');
  const ok = Core.decode(t, 0, a, { confirmed: { found: 1, distinct: 2, keySize: a.size } });
  check('confirm: with the shown numbers, the genuine row decodes and the other is No match', ok.counts.matched === 1 && ok.counts.noMatch === 1 && ok.keyCheck.confirmed && ok.rows[0][1] === a.students[0].RealStudentID, JSON.stringify(ok.counts));
  let threw = false;
  try { Core.decode(t, 0, a, { confirmed: { found: 1, distinct: 3 } }); } catch (e) { threw = e instanceof Core.UserError; }
  check('confirm: numbers that no longer match the data are refused', threw);
  const b = viaFile(enc(roster(3, 2000000)).key);
  const none = tryDecode(results([real]), b);
  let threw0 = false;
  try { Core.decode(Core.tableFromText(results([real]), 'ai.csv'), 0, b, { confirmed: { found: 0, distinct: 1 } }); } catch (e) { threw0 = e instanceof Core.UserError; }
  check('confirm: not offered and not accepted when no IDs are found', none.err && !none.err.keyCheck.canConfirm && threw0);
  const full = Core.decode(Core.tableFromText(results(a.students.map(s => s.AnonymousID)), 'ai.csv'), 0, a, { confirmed: { found: 3, distinct: 3 } });
  check('confirm: has no effect on a normal decode', full.counts.matched === 3 && !full.keyCheck.confirmed && !full.keyCheck.canConfirm);
}

/* ---------------- Review 2, finding 2: per-delimiter quote tracking ---------------- */
for (const [label, text, want] of [
]) {
  const t = Core.tableFromText(text, 'x.csv');
  check(`delimiter: ${label}`, JSON.stringify(t.headers) === JSON.stringify(want), JSON.stringify(t.headers));
}


/* ---------------- Review 3: delimiter by consistent column count ---------------- */
const choicesFor = (text) => { try { Core.tableFromText(text, 'x.csv'); return null; } catch (e) { return e.choices ? e.choices.map(c => c.name) : 'ERR:' + e.message; } };

{
  // Same shape, but every row also splits evenly on semicolons: a true tie, so the user chooses.
  const text = 'ID;"Last, First, Middle";Mark\n1;"Lee, Ann, B";A\n2;"Kim, Bo, C";B\n';
  check('tie: comma and semicolon both consistent → user chooses', JSON.stringify(choicesFor(text)) === '["Comma","Semicolon"]', JSON.stringify(choicesFor(text)));
  const t = Core.tableFromText(text, 'x.csv', { delimiter: ';' });
  check('tie: the chosen separator is used', JSON.stringify(t.headers) === JSON.stringify(['ID', 'Last, First, Middle', 'Mark']) && t.rows[1][1] === 'Kim, Bo, C');
  let msg = ''; try { Core.tableFromText(text, 'grades.csv'); } catch (e) { msg = e.message; }
  check('tie: message names the file', msg === '“grades.csv” can be read more than one way. Choose the separator it uses:', msg);
}
{
  const choices = (() => { try { Core.tableFromText('a,b\tc\n1,2\t3\n', 'x.csv'); } catch (e) { return e.choices; } })();
  check('tie: choices carry column counts and the header as each reads it', choices && choices.length === 2 && choices[0].columns === 2 && JSON.stringify(choices[0].header) === '["a","b\\tc"]' && JSON.stringify(choices[1].header) === '["a,b","c"]');
}

{
  // Only one separator splits the header: used even if rows are ragged (existing ragged-row note still applies).
  const t = Core.tableFromText('ID,Name,Mark\n1,Lee\n2,Kim,B,extra\n', 'x.csv');
  check('ragged comma file with no other candidate still loads', t.delimiter === ',' && t.notes.some(n => /different number of fields/.test(n)));
  // Two separators, neither consistent: user chooses, and choices say rows are uneven.
  const c = (() => { try { Core.tableFromText('a,b;c\n1,2\n3;4\n5,6;7,8\n', 'x.csv'); } catch (e) { return e.choices; } })();
  check('neither consistent → user chooses, marked uneven', c && c.length === 2 && c.every(x => !x.consistent), JSON.stringify(c && c.map(x => [x.name, x.consistent])));
}
{
  // Only the first 20 data rows are checked.
  const rows = Array.from({ length: 30 }, (_, i) => i === 25 ? `${i};x,y` : `${i},y`).join('\n');
  const t = Core.tableFromText('ID,Val\n' + rows + '\n', 'x.csv');
  check('detection reads 20 data rows; a later odd row does not change the choice', t.delimiter === ',' && t.headers.length === 2);
  const big = 'ID,Name,Mark\n' + Array.from({ length: 200000 }, (_, i) => `${i},N${i},B`).join('\n') + '\n';
  const t0 = Date.now(); const tb = Core.tableFromText(big, 'big.csv'); const ms = Date.now() - t0;
  check('200,000-row file still loads quickly', tb.rows.length === 200000 && ms < 3000, `${ms} ms`);
}
{
  let threw = false;
  try { Core.tableFromText('ID,"never closed\n1,2\n', 'x.csv'); } catch (e) { threw = /never closed/.test(e.message) && !e.choices; }
  check('unclosed quote under every reading → malformed-file error, not a choice', threw);
}

/* ---------------- Review 3, P3: unique headers after neutralization ---------------- */
{
  const key = viaFile(enc(roster(3, 1000000)).key);
  const ids = key.students.map(s => s.AnonymousID);
  const csv = Core.toCSV(['AnonymousID', '=Score', "'=Score", 'Note'], ids.map(id => [id, '1', '2', 'x']));
  const t = Core.tableFromText(csv, 'ai.csv');
  check('P3 input headers distinct before neutralizing', new Set(t.headers.map(h => h.toLowerCase())).size === t.headers.length, JSON.stringify(t.headers));
  const res = Core.decode(t, 0, key);
  const lower = res.headers.map(h => h.toLowerCase());
  check('P3 decoded headers are all unique', new Set(lower).size === lower.length, JSON.stringify(res.headers));
  check("P3 clash renamed: '=Score and '=Score (2)", JSON.stringify(res.headers.slice(4, 6)) === JSON.stringify(["'=Score", "'=Score (2)"]) && res.renamedHeaders === 1, JSON.stringify(res.headers));
  check('P3 values stay under the right column', res.rows[0][4] === '1' && res.rows[0][5] === '2');
  const plain = Core.decode(Core.tableFromText(Core.toCSV(['AnonymousID', 'Risk'], ids.map(id => [id, 'x'])), 'ai.csv'), 0, key);
  check('P3 no renames when nothing clashes', plain.renamedHeaders === 0 && plain.headers.join() === 'AnonymousID,RealStudentID,LastName,FirstName,Risk,DecodeStatus');
}


/* ---------------- Review 4: ask whenever two or more separators split the header ---------------- */
const choiceInfo = (text) => { try { Core.tableFromText(text, 'x.csv'); return null; } catch (e) { return e.choices ? e.choices.map(c => `${c.name}:${c.columns}:${c.consistent ? 'even' : 'uneven'}`).join(' ') : 'ERR:' + e.message; } };
const chosen = (text, delimiter) => Core.tableFromText(text, 'x.csv', { delimiter });
for (const [label, text, wantChoices, pick, wantHeaders] of [
  ['Codex review-4 ragged comma file with semicolons in data', 'StudentID,Course;Section,Mark\n123,Math;A,90\n456,English;B\n',
    'Comma:3:uneven Semicolon:2:even', ',', ['StudentID', 'Course;Section', 'Mark']],
  ['Codex review-3 quoted header with ; and ,', 'Student ID,"Attendance, Fall, Spring; A; B"\n1000001,"5, 3, 2"\n1000002,"1, 0, 1"\n',
    'Comma:2:even Semicolon:3:uneven', ',', ['Student ID', 'Attendance, Fall, Spring; A; B']],
  ['semicolons only in the header', 'ID,Notes;x;y,Mark\n1,a,B\n2,b,C\n',
    'Comma:3:even Semicolon:3:uneven', ',', ['ID', 'Notes;x;y', 'Mark']],
  ['inch mark mid-field', 'Screen 5" wide;x,ID,Mark\n1,2,3\n',
    'Comma:3:even Semicolon:2:uneven', ',', ['Screen 5" wide;x', 'ID', 'Mark']],
  ['TSV with a literal quote and quotes in data', 'StudentID\tCourse,"Title\tGrade\n1\tWeb, "Intro"\tA\n2\tArt\tB\n',
    'Comma:2:uneven Tab:3:even', '\t', ['StudentID', 'Course,"Title', 'Grade']],
  ['true tie, both even', 'ID;"Last, First, Middle";Mark\n1;"Lee, Ann, B";A\n2;"Kim, Bo, C";B\n',
    'Comma:3:even Semicolon:3:even', ';', ['ID', 'Last, First, Middle', 'Mark']],
]) {
  const got = choiceInfo(text);
  check(`ask: ${label} → choices ${wantChoices}`, got === wantChoices, String(got));
  const t = chosen(text, pick);
  check(`ask: ${label} → chosen separator reads it right`, JSON.stringify(t.headers) === JSON.stringify(wantHeaders), JSON.stringify(t.headers));
}
{
  const t = chosen('StudentID,Course;Section,Mark\n123,Math;A,90\n456,English;B\n', ',');
  check('ask: ragged file read with comma keeps its ragged-row note and the missing field blank', t.rows[1].join('|') === '456|English;B|' && t.notes.some(n => /different number of fields/.test(n)), JSON.stringify(t.rows));
  check('ask: choices keep a fixed order (Comma, Tab, Semicolon), not evenness first', choiceInfo('a,b\tc;d\n1,2\t3;4\n').startsWith('Comma:'));
}


/* ---------------- Review 5: never switch separators silently after a parse error ---------------- */
const describe = (text) => { try { const t = Core.tableFromText(text, 'x.csv'); return 'IMPORTED ' + JSON.stringify(t.delimiter); } catch (e) {
  return e.choices ? e.choices.map(c => c.broken ? `${c.name}:broken@${c.line}` : `${c.name}:${c.columns}:${c.consistent ? 'even' : 'uneven'}`).join(' ') : 'ERROR ' + e.message; } };
for (const [label, text, want, pick, wantHeaders] of [
  ['Codex example: comma breaks, semicolon would import', 'Student ID,Grade;Term\n123,"A\n',
    'Comma:broken@2 Semicolon:2:uneven', ';', ['Student ID,Grade', 'Term']],
  ['unclosed quote in data row 3', 'Student ID,Grade;Term,Mark\n1,A;1,B\n2,B;2,C\n3,"C;3,D\n4,D;4,E\n',
    'Comma:broken@4 Semicolon:2:even', ';', null],
  ['Codex review-2 TSV case: comma reading never closes its quote', 'StudentID\tCourse,"Title\tGrade\n1000001\tWeb\tA\n',
    'Comma:broken@1 Tab:3:even', '\t', ['StudentID', 'Course,"Title', 'Grade']],
  ['comma file, literal quote after a semicolon', 'ID,Notes;"x,Mark\n1,a,B\n',
    'Comma:3:even Semicolon:broken@1', ',', ['ID', 'Notes;"x', 'Mark']],
  ['semicolon file, literal quote after a tab', 'ID;Course\t"Title;Mark\n1;a;B\n',
    'Tab:broken@1 Semicolon:3:even', ';', ['ID', 'Course\t"Title', 'Mark']],
]) {
  const got = describe(text);
  check(`R5: ${label} → asks: ${want}`, got === want, got);
  if (wantHeaders) {
    const t = Core.tableFromText(text, 'x.csv', { delimiter: pick });
    check(`R5: ${label} → explicit choice reads it`, JSON.stringify(t.headers) === JSON.stringify(wantHeaders), JSON.stringify(t.headers));
  }
}
{
  // Choosing the broken reading reports the damage, exactly as the original parser did.
  let msg = ''; try { Core.tableFromText('Student ID,Grade;Term\n123,"A\n', 'x.csv', { delimiter: ',' }); } catch (e) { msg = e.message; }
  check('R5: choosing the broken separator gives the original "never closed" error', msg === 'This file looks malformed: a quoted value starting on line 2 is never closed.', msg);
  // Only the broken reading splits the header: no choice to offer, so the original error is shown.
  check('R5: comma file with an unclosed quote and no other candidate → original error', describe('Student ID,Grade\n123,"A\n') === 'ERROR This file looks malformed: a quoted value starting on line 2 is never closed.', describe('Student ID,Grade\n123,"A\n'));
  // A quote that opens the header for every reading still gives the original error.
  check('R5: quote unclosed from the first character → original error', describe('"never closed,ID\n1,2\n').startsWith('ERROR This file looks malformed'));
  // Ordinary files are unaffected.
  check('R5: ordinary comma file still imports without asking', describe('ID,Name,Mark\n1,Lee,A\n2,"Kim, Bo",B\n') === 'IMPORTED ","');
  check('R5: quoted multiline note in data still imports without asking', describe('ID,Note\n1,"line one\nline two"\n2,ok\n') === 'IMPORTED ","');
}


/* ---------------- Review 6, finding 1: header one cell, data rows split ---------------- */
{
  const tsv = '"Student ID\tand Grade"\n1000001\tA\n1000002\tB\n';
  let ch = null; try { Core.tableFromText(tsv, 'x.tsv'); } catch (e) { ch = e.choices; }
  check('R6-1: one-cell header, tab-split rows → asks, offering Tab', ch && ch.length === 1 && ch[0].name === 'Tab' && ch[0].columns === 1 && ch[0].maxColumns === 2, JSON.stringify(ch));
  const t = Core.tableFromText(tsv, 'x.tsv', { delimiter: '\t' });
  check('R6-1: choosing Tab reads it as before this branch', JSON.stringify(t.headers) === JSON.stringify(['Student ID\tand Grade', 'Column 2']) && t.rows[0].join('|') === '1000001|A');
  let ch2 = null; try { Core.tableFromText('"ID;Grade"\n1;A\n2;B\n', 'x.csv'); } catch (e) { ch2 = e.choices; }
  check('R6-1: same with semicolons', ch2 && ch2.map(c => c.name).join() === 'Semicolon');
  check('R6-1: a true one-column file still imports without asking', Core.tableFromText('ID\n1000001\n1000002\n', 'x.csv').headers.join() === 'ID');
  check('R6-1: header splits under one separator → still automatic', Core.tableFromText('ID,Grade\n1,A\n', 'x.csv').delimiter === ',');
}

/* ---------------- Review 6, finding 2: account for key size ---------------- */
{
  const near = (a, b) => Math.abs(a - b) / b < 1e-6;
  check('R6-2: odds math: 1 ID, 1,000-student key = 1 in 100', near(Core.chanceOfMatches(1, 1, 1000), 0.01));
  check('R6-2: odds math: 2 of 2, 2,000-student key = 1 in 2,500', near(Core.chanceOfMatches(2, 2, 2000), 0.0004));
  check('R6-2: odds math: 5 of 5, 50,000-student key = 1 in 32', near(Core.chanceOfMatches(5, 5, 50000), 1 / 32));
  check('R6-2: odds math: at least 3 of 5, 50,000-student key = 1 in 2', near(Core.chanceOfMatches(5, 3, 50000), 0.5));
  check('R6-2: odds math: huge files do not underflow', Core.chanceOfMatches(20000, 20000, 2000) === 0 && Core.chanceOfMatches(20000, 300, 2000) > 0.9);
  const rosterN = (n, off) => H + Array.from({ length: n }, (_, i) => `${off + i},L${i},F${i},B`).join('\n') + '\n';
  const k2000 = viaFile(enc(rosterN(2000, 4000000)).key);
  const k50k = viaFile(enc(rosterN(50000, 5000000)).key);
  const ids = (k, n) => k.students.slice(0, n).map(s => s.AnonymousID);
  const one = tryDecode(results(ids(k2000, 1)), k2000, 'KEY_school.json');
  check('R6-2: 1 student, right 2,000-student key → stops (1 in 50 by luck)', one.err && one.err.keyCheck.reason === 'chance' && one.err.keyCheck.canConfirm && /about 1 time in 50/.test(one.err.message), one.err ? one.err.message.split('\n')[0] : 'decoded');
  const two = tryDecode(results(ids(k2000, 2)), k2000);
  check('R6-2: 2 students, 2,000-student key → decodes, with the few-students warning', !two.err && two.res.keyCheck.fewStudents && two.res.counts.matched === 2);
  const five = tryDecode(results(ids(k50k, 5)), k50k, 'KEY_district.json');
  check('R6-2: 5 students, right 50,000-student key → stops (1 in 32)', five.err && five.err.keyCheck.reason === 'chance' && /All 5 different AnonymousIDs in this file are in “KEY_district\.json”, but with 50,000 students in that key, IDs from an unrelated key would match this many by chance about 1 time in 32/.test(five.err.message), five.err && five.err.message.split('\n')[0]);
  const t5 = Core.tableFromText(results(ids(k50k, 5)), 'ai.csv');
  const conf = Core.decode(t5, 0, k50k, { confirmed: { found: 5, distinct: 5, keySize: 50000 } });
  check('R6-2: confirming with the shown numbers decodes', conf.counts.matched === 5 && conf.keyCheck.confirmed && conf.keyCheck.reason === 'chance');
  let refused = false; try { Core.decode(t5, 0, k50k, { confirmed: { found: 5, distinct: 5, keySize: 2000 } }); } catch (e) { refused = e instanceof Core.UserError; }
  check('R6-2: a confirmation made for a different key size is refused', refused);
  const ten = tryDecode(results(ids(k50k, 10)), k50k);
  check('R6-2: 10 students, 50,000-student key → decodes (1 in 1,024)', !ten.err && ten.res.counts.matched === 10 && !ten.res.keyCheck.fewStudents, ten.err && ten.err.message.split('\n')[0]);
  const k30 = viaFile(enc(rosterN(30, 6000000)).key);
  const s1 = tryDecode(results(ids(k30, 1)), k30);
  check('R6-2: 1 student, 30-student class key → decodes with the warning (1 in 3,333)', !s1.err && s1.res.keyCheck.fewStudents, s1.err && s1.err.message.split('\n')[0]);
  // Low overlap still takes priority and keeps its own message.
  let inv; do { inv = Core.makeAnonId(); } while (k2000.byAnon.has(inv));
  const low = tryDecode(results([ids(k2000, 1)[0], inv]), k2000);
  check('R6-2: low overlap keeps the "probably the wrong key" message', low.err && low.err.keyCheck.reason === 'low-overlap' && /probably the wrong key/.test(low.err.message));
}

/* ---------------- Review 7, finding 1: UTF-16 and other non-text files ---------------- */
{
  const tsv = 'Student ID\tLast Name\tMark\r\n0041872\tGarcía\tB+\r\n0038215\tNguyen\tC\r\n';
  const le = Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(tsv, 'utf16le')]);
  const tLE = Core.tableFromText(Core.decodeBytes(new Uint8Array(le).buffer), 'u16.txt');
  check('R7-1: Excel "Unicode Text" (UTF-16LE with mark) reads cleanly', JSON.stringify(tLE.headers) === '["Student ID","Last Name","Mark"]' && tLE.rows[0].join('|') === '0041872|García|B+', JSON.stringify(tLE.headers));
  const swapped = Buffer.from(tsv, 'utf16le'); swapped.swap16();
  const be = Buffer.concat([Buffer.from([0xFE, 0xFF]), swapped]);
  const tBE = Core.tableFromText(Core.decodeBytes(new Uint8Array(be).buffer), 'u16be.txt');
  check('R7-1: UTF-16BE with mark reads cleanly', tBE.rows[1].join('|') === '0038215|Nguyen|C');
  const binErr = (bytes) => { try { Core.decodeBytes(new Uint8Array(bytes).buffer); return null; } catch (e) { return e; } };
  const noMark = binErr(Buffer.from(tsv, 'utf16le'));
  check('R7-1: UTF-16 without its mark is refused, not garbled', noMark instanceof Core.UserError && /isn’t a plain-text CSV/.test(noMark.message), noMark && noMark.message);
  const xlsx = binErr(Buffer.from([0x50, 0x4B, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00, 0x08, 0x00]));
  check('R7-1: an .xlsx renamed to .csv is refused', xlsx instanceof Core.UserError && /Save As/.test(xlsx.message));
  check('R7-1: plain UTF-8 still reads', Core.decodeBytes(new TextEncoder().encode('ID,Name\n1,José\n').buffer) === 'ID,Name\n1,José\n');
  check('R7-1: Windows-1252 still reads', Core.decodeBytes(new Uint8Array([0x4A, 0x6F, 0x73, 0xE9]).buffer) === 'José');
}

/* ---------------- Review 7, finding 2: a report title above the header ---------------- */
{
  const titled = 'Coalinga High School - Grade Report\nStudent ID,Last Name,Mark\n0041872,García,B+\n0038215,Nguyen,C\n';
  let ch = null; try { Core.tableFromText(titled, 'x.csv'); } catch (e) { ch = e.choices; }
  check('R7-2: title line → asks instead of importing', !!ch, JSON.stringify(ch));
  const skipChoice = ch && ch.find(c => c.skip);
  check('R7-2: offers Comma skipping the title line, 3 even columns', skipChoice && skipChoice.name === 'Comma' && skipChoice.skip === 1 && skipChoice.columns === 3 && skipChoice.consistent && skipChoice.title === 'Coalinga High School - Grade Report', JSON.stringify(skipChoice));
  check('R7-2: the reading without skipping is offered too, listed first', ch && ch.length === 2 && !ch[0].skip && ch[0].name === 'Comma');
  const t = Core.tableFromText(titled, 'x.csv', { delimiter: ',', skip: 1 });
  check('R7-2: choosing it uses the real header', JSON.stringify(t.headers) === '["Student ID","Last Name","Mark"]' && t.rows.length === 2 && t.rows[0][0] === '0041872', JSON.stringify(t.headers));
  check('R7-2: and says which line was skipped', t.notes.some(n => /Skipped the title line above the header: “Coalinga High School - Grade Report”/.test(n)), t.notes.join(' '));
  const r = Core.encode(t, { idCol: 0, shareCols: [2], lastCol: 1, sort: false });
  check('R7-2: the header row is not encoded as a student', r.key.size === 2 && !r.key.byReal.has('Student ID'));

  let pad = null; try { Core.tableFromText('Grade Report,,\nStudent ID,Last Name,Mark\n0041872,García,B+\n', 'x.csv'); } catch (e) { pad = e.choices; }
  check('R7-2: Excel-padded title ("Grade Report,,") no longer imports silently', pad && pad.length === 2 && pad[0].columns === 3 && pad[1].skip === 1, JSON.stringify(pad && pad.map(c => c.name + ':' + (c.skip || 0))));
  let two = null; try { Core.tableFromText('Coalinga High\nRun on 12/02/2026\nStudent ID,Mark\n1,A\n2,B\n', 'x.csv'); } catch (e) { two = e.choices; }
  check('R7-2: two title lines → skip 2', two && two.some(c => c.skip === 2 && c.title === 'Coalinga High / Run on 12/02/2026'), JSON.stringify(two && two.map(c => c.skip)));
  check('R7-2: two title lines, chosen → note says 2', /Skipped 2 title lines/.test(Core.tableFromText('Coalinga High\nRun on 12/02/2026\nStudent ID,Mark\n1,A\n2,B\n', 'x.csv', { delimiter: ',', skip: 2 }).notes.join(' ')));
  check('R7-2: ordinary file still imports without asking', Core.tableFromText('Student ID,Last Name,Mark\n1,Lee,A\n2,Kim,B\n', 'x.csv').delimiter === ',');
  check('R7-2: a one-column header over number rows is not taken for a title', (() => { try { Core.tableFromText('Roster\n1000001,A\n1000002,B\n', 'x.csv'); } catch (e) { return !e.choices.some(c => c.skip); } return false; })());
  check('R7-2: comma file with a stray semicolon in a note still imports without asking',
    Core.tableFromText('AnonymousID,Risk,Reason\nS-482719,High,Failing 2 courses; 9 absences\nS-123450,Low,ok\n', 'x.csv').delimiter === ',');
}

/* ---------------- Review 7, finding 4: spaces around quoted values ---------------- */
{
  check('R7-4: space before a quoted value keeps its comma inside', JSON.stringify(Core.parseCSV('a, "b,c",d\n')) === '[["a","b,c","d"]]', JSON.stringify(Core.parseCSV('a, "b,c",d\n')));
  check('R7-4: space after the closing quote is dropped', JSON.stringify(Core.parseCSV('a,"b,c" ,d\n')) === '[["a","b,c","d"]]', JSON.stringify(Core.parseCSV('a,"b,c" ,d\n')));
  check('R7-4: spaces inside the quotes are kept', JSON.stringify(Core.parseCSV('" b ",c\n')) === '[[" b ","c"]]');
  check('R7-4: a quote in the middle of a value stays literal', JSON.stringify(Core.parseCSV('ab "c",d\n')) === '[["ab \\"c\\"","d"]]', JSON.stringify(Core.parseCSV('ab "c",d\n')));
  check('R7-4: tab files: space before a quoted value', JSON.stringify(Core.parseCSV('a\t "b\tc"\n', '\t')) === '[["a","b\\tc"]]');
  const ai = 'AnonymousID, Reason, Action\nS-482719, "Failing 2 courses, 9 absences", "Refer, then check in"\n';
  const t = Core.tableFromText(ai, 'ai.csv');
  check('R7-4: AI-style results read as 3 even columns, no ragged-row note', t.headers.length === 3 && !t.notes.length && t.rows[0][1] === 'Failing 2 courses, 9 absences', JSON.stringify(t.rows[0]));
  const rt = Core.toCSV(['ID', 'Note'], [['1', ' leading space'], ['2', 'a, "q" b']]);
  check('R7-4: files this app writes still read back exactly', JSON.stringify(Core.parseCSV(rt.slice(1)).slice(1)) === JSON.stringify([['1', ' leading space'], ['2', 'a, "q" b']]));
}

/* ---------------- Review 7, finding 3: AnonymousIDs inside other columns ---------------- */
{
  const rosterN = (n, off) => H + Array.from({ length: n }, (_, i) => `${off + i},L${i},F${i},B`).join('\n') + '\n';
  const ids = (k, n) => k.students.slice(0, n).map(s => s.AnonymousID);
  const k = viaFile(enc(rosterN(12, 6100000)).key);
  const [a, b] = ids(k, 2);
  let outside; do { outside = Core.makeAnonId(); } while (k.byAnon.has(outside));
  const bad = a.slice(0, 7) + ((+a[7] + 1) % 10); // check digit no longer matches
  const rows = ids(k, 12).map((id, i) => [id, i === 0 ? `Similar to ${b} and ${outside.replace('-', '')}` : i === 1 ? `Typo ${bad}; also ${b}` : 'ok']);
  const res = Core.decode(Core.tableFromText(Core.toCSV(['AnonymousID', 'Summary'], rows), 'ai.csv'), 0, k, {});
  check('R7-3: valid IDs in text are found, once each', res.mentions.size === 2 && res.mentions.has(b) && res.mentions.has(outside), JSON.stringify([...res.mentions.keys()]));
  check('R7-3: says which are in the key', res.mentions.get(b).inKey === true && res.mentions.get(outside).inKey === false);
  check('R7-3: names the column', [...res.mentions.get(b).columns].join() === 'Summary');
  check('R7-3: an ID failing its check digit is not counted', !res.mentions.has(bad) && ![...res.mentions.keys()].some(id => id.endsWith(bad.slice(-6))));
  check('R7-3: the AI text itself is unchanged', res.rows[0].includes(`Similar to ${b} and ${outside.replace('-', '')}`));
  check('R7-3: the AnonymousID column is not counted as a mention', !res.mentions.has(a));
  const none = Core.decode(Core.tableFromText(results(ids(k, 12)), 'ai.csv'), 0, k, {});
  check('R7-3: no mentions when the text has none', none.mentions.size === 0);
  check('R7-3: a 7-digit number is not read as an ID', Core.decode(Core.tableFromText(Core.toCSV(['AnonymousID', 'N'], ids(k, 12).map(id => [id, 'S1234567'])), 'x.csv'), 0, k, {}).mentions.size === 0);
}

console.log(fails ? `\n${fails} FAILED` : '\nAll passed');
process.exitCode = fails ? 1 : 0;
