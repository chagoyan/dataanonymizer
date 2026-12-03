// Page tests for student-data-anonymizer.html: loads the real page in jsdom (a simulated
// browser) and drives it like a user: drops files, clicks buttons, reads what's shown.
// Covers file loading races, the separator chooser, the wrong-key stop and its confirm
// button, demo-mode isolation, lookups, Clear all data, the "Reading…" message and drops
// that load nothing. jsdom can't test real downloads,
// drag and drop from the desktop, layout or the page's Content Security Policy.
// Run: npm test (from this folder), or node page.test.mjs [path/to/page.html]
import { fileURLToPath } from 'node:url';
import { openPage } from './lib/page.mjs';
import { loadCore } from './lib/load-core.mjs';
const file = process.argv[2] || fileURLToPath(new URL('../student-data-anonymizer.html', import.meta.url));
const Core = loadCore(file);
let fails = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); if (!cond) fails++; };

// "Real" (test-only) roster: IDs and names that are not in the demo.
const REAL = 'Student ID,Last Name,First Name,Grade,Mark\n7000001,Realname,Rita,10,B\n7000002,Actual,Andre,11,C\n7000003,Genuine,Gail,12,A\n';
const keyFor = (csv) => Core.encode(Core.tableFromText(csv, 'r.csv'), { idCol: 0, shareCols: [3], lastCol: 1, firstCol: 2, sort: false, key: null }).key.toJSON('2026-12-02T00:00:00-08:00');

/* ---- P2-4a: Clear all data while a file read is pending ---- */
{
  const p = openPage(file);
  const f = p.fakeFile('real_roster.csv', REAL, { deferred: true });
  p.drop('drop-enc-src', f.file);
  await p.flush();
  p.click('#clear-all');
  f.release();
  await p.flush();
  check('P2-4 read finishing after "Clear all data" is ignored', p.state('E.table') === null && p.$('#enc-config').hidden && !p.zoneName('drop-enc-src'),
    `E.table=${p.state('E.table && E.table.name')} config hidden=${p.$('#enc-config').hidden} zone=${p.zoneName('drop-enc-src')}`);
}
/* ---- P2-4b: a slower earlier drop must not overwrite a newer one ---- */
{
  const p = openPage(file);
  const slow = p.fakeFile('older.csv', REAL, { deferred: true });
  const fast = p.fakeFile('newer.csv', REAL.replace('Realname', 'Newer'));
  p.drop('drop-enc-src', slow.file);
  p.drop('drop-enc-src', fast.file);
  await p.flush();
  slow.release();
  await p.flush();
  check('P2-4 older slow drop does not replace newer file', p.state('E.table.name') === 'newer.csv' && p.zoneName('drop-enc-src') === 'newer.csv',
    `E.table=${p.state('E.table && E.table.name')} zone=${p.zoneName('drop-enc-src')}`);
}
/* ---- P2-4c: same race on the decode key ---- */
{
  const p = openPage(file);
  const f = p.fakeFile('KEY_real.json', keyFor(REAL), { deferred: true });
  p.drop('drop-dec-key', f.file);
  await p.flush();
  p.click('#clear-all');
  f.release();
  await p.flush();
  check('P2-4 key read finishing after "Clear all data" is ignored', p.state('D.key') === null && p.$('#dec-lookup-card').hidden,
    `D.key=${p.state('D.key && D.key.name')}`);
}

/* ---- P2-5: decode demo must never reuse a key that holds real students ---- */
const demoKeyHasReal = (p) => p.state('D.key.key.students').some(s => s.RealStudentID.startsWith('700000'));
{
  const p = openPage(file);
  p.click('#enc-demo'); await p.flush();
  p.drop('drop-enc-src', p.fakeFile('real_roster.csv', REAL).file); await p.flush();
  p.click('#enc-sel-safe'); p.click('#enc-run'); await p.flush();
  const encoded = p.state('E.lastKey && E.lastKey.students.map(s => s.RealStudentID).join()');
  p.click('#dec-demo'); await p.flush();
  check('P2-5 demo, then real roster encoded → decode demo uses demo students only', !demoKeyHasReal(p), `encoded key: ${encoded}; decode-demo key real IDs: ${p.state('D.key.key.students.map(s => s.RealStudentID).slice(0,4).join()')}`);
  check('P2-5 demo banner hidden once a real file is loaded', p.$('#enc-demo-banner').hidden);
}
{
  const p = openPage(file);
  p.click('#enc-demo'); await p.flush();
  p.drop('drop-enc-key', p.fakeFile('KEY_real.json', keyFor(REAL)).file); await p.flush();
  p.click('#enc-run'); await p.flush();
  p.click('#dec-demo'); await p.flush();
  check('P2-5 demo data encoded with a real key loaded → decode demo uses demo students only', !demoKeyHasReal(p), `decode-demo key real IDs: ${p.state('D.key.key.students.map(s => s.RealStudentID).slice(0,4).join()')}`);
}
{
  const p = openPage(file);
  p.click('#enc-demo'); await p.flush();
  p.click('#enc-run'); await p.flush();
  const demoAnon = p.state('E.lastKey.students[0].AnonymousID');
  p.click('#dec-demo'); await p.flush();
  check('P2-5 plain demo → decode demo still reuses the encode demo key', p.state('D.key.key.students[0].AnonymousID') === demoAnon && !demoKeyHasReal(p));
}

/* ---- P2-6: lookup must reflect the loaded key ---- */
{
  const p = openPage(file);
  const keyA = keyFor(REAL);
  const keyB = keyFor(REAL.replace(/Realname,Rita/, 'Other,Olga'));
  p.drop('drop-dec-key', p.fakeFile('KEY_A.json', keyA).file); await p.flush();
  p.type('#dec-lookup', '7000001');
  const before = p.$('#dec-lookup-out').textContent;
  p.drop('drop-dec-key', p.fakeFile('KEY_B.json', keyB).file); await p.flush();
  const after = p.$('#dec-lookup-out').textContent;
  const bAnon = JSON.parse(keyB).students[0].AnonymousID;
  check('P2-6 lookup before swap shows key A student', before.includes('Realname'), before.slice(0, 80));
  check('P2-6 after swapping keys, key A student is gone', !after.includes('Realname') && !after.includes(JSON.parse(keyA).students[0].AnonymousID), after.slice(0, 80));
  check('P2-6 after swap, lookup reruns against key B', after.includes('Other') && after.includes(bAnon), after.slice(0, 80));
}

/* ---- Page health ---- */
{
  const p = openPage(file);
  p.click('#enc-demo'); await p.flush();
  p.click('#enc-run'); await p.flush();
  p.click('#dec-demo'); await p.flush();
  p.click('#dec-run'); await p.flush();
  check('page: demo encode → decode runs without script errors', p.errors.length === 0 && !p.$('#dec-results').hidden && p.$('#dec-err').hidden, p.errors.join(' | ') || p.$('#dec-err').textContent);
}


/* ---- Page checks for the P1 fixes ---- */
const ROSTER = (n, off) => 'Student ID,Last Name,First Name,Grade,Mark\n' + Array.from({ length: n }, (_, i) => `${off + i},L${off + i},F${off + i},10,B`).join('\n') + '\n';
const keyJSON = (csv) => keyFor(csv);
const resultsFor = (json, n) => 'AnonymousID,Risk\n' + JSON.parse(json).students.slice(0, n).map(s => `${s.AnonymousID},High`).join('\n') + '\n';
{
  const p = openPage(file);
  const kA = keyJSON(ROSTER(20, 7100000)), kB = keyJSON(ROSTER(20, 7200000));
  p.drop('drop-dec-res', p.fakeFile('ai_results.csv', resultsFor(kA, 20)).file);
  p.drop('drop-dec-key', p.fakeFile('KEY_B.json', kB).file); await p.flush();
  p.click('#dec-run'); await p.flush();
  check('page P1-1: wrong key shows the stop message and no download', !p.$('#dec-err').hidden && /probably the wrong key/.test(p.$('#dec-err').textContent) && p.$('#dec-results').hidden && p.state('D.result') === null, p.$('#dec-err').textContent.split('\n')[0]);
  p.drop('drop-dec-key', p.fakeFile('KEY_A.json', kA).file); await p.flush();
  p.click('#dec-run'); await p.flush();
  check('page P1-1: right key then decodes', p.$('#dec-err').hidden && !p.$('#dec-results').hidden && /Every row was matched/.test(p.$('#dec-notes').textContent));
  check('page: 20 students → no few-students warning', !/too few/.test(p.$('#dec-notes').textContent));
}
{
  const p = openPage(file);
  const kA = keyJSON(ROSTER(20, 7100000));
  p.drop('drop-dec-res', p.fakeFile('ai_results.csv', resultsFor(kA, 3)).file);
  p.drop('drop-dec-key', p.fakeFile('KEY_A.json', kA).file); await p.flush();
  p.click('#dec-run'); await p.flush();
  const notes = p.$('#dec-notes').textContent;
  check('page few-students: 3 students → warning shown, naming the key', /only 3 students, too few/.test(notes) && /“KEY_A\.json”/.test(notes), notes.slice(0, 140));
}
{
  const p = openPage(file);
  p.drop('drop-enc-src', p.fakeFile('roster.csv', 'Student ID,Last Name,First Name,Grade\n00123,Alvarez,Maria,10\n123,Brown,Kevin,11\n').file); await p.flush();
  p.click('#enc-sel-safe'); p.click('#enc-run'); await p.flush();
  const notes = p.$('#enc-notes').textContent;
  check('page P1-2: leading-zero conflict note shown', /differ only by leading zeros/.test(notes) && /00123 and 123/.test(notes), notes.slice(0, 160));
}
{
  const p = openPage(file);
  const kA = keyJSON(ROSTER(6, 7100000));
  const ids = JSON.parse(kA).students.map(s => s.AnonymousID);
  const csv = 'AnonymousID,=cmd|x,Note\n' + ids.map((id, i) => `${id},a,${i === 0 ? '=1+1' : 'ok'}`).join('\n') + '\n';
  p.drop('drop-dec-res', p.fakeFile('ai.csv', csv).file);
  p.drop('drop-dec-key', p.fakeFile('KEY_A.json', kA).file); await p.flush();
  p.click('#dec-run'); await p.flush();
  check('page P1-3: note counts the cell and the column name', /1 cell and 1 column name starting with/.test(p.$('#dec-notes').textContent), p.$('#dec-notes').textContent.match(/\d+ cell[^.]*/)?.[0]);
  check('page P1-3: downloaded CSV has the header neutralized', p.state('D.result.csv').includes("'=cmd|x"));
}
{
  const p = openPage(file);
  p.click('#dec-demo'); await p.flush();
  const shown = !p.$('#dec-demo-banner').hidden;
  p.drop('drop-dec-res', p.fakeFile('real_results.csv', 'AnonymousID,Risk\nS-000000,High\n').file); await p.flush();
  check('page: decode demo banner hides when a real results file is loaded', shown && p.$('#dec-demo-banner').hidden);
}
{
  const p = openPage(file);
  check('page: instruction line is visible in decode step 1', /One results file, one key\./.test(p.$('#panel-decode .card').textContent));
}


/* ---- Review 2: confirm button ---- */
{
  const p = openPage(file);
  const kA = keyFor(REAL);
  const real = JSON.parse(kA).students[0].AnonymousID;
  const keyIds = new Set(JSON.parse(kA).students.map(s => s.AnonymousID));
  let invented; do { invented = Core.makeAnonId(); } while (keyIds.has(invented));
  p.drop('drop-dec-res', p.fakeFile('ai.csv', `AnonymousID,Risk\n${real},High\n${invented},Low\n`).file);
  p.drop('drop-dec-key', p.fakeFile('KEY_A.json', kA).file); await p.flush();
  p.click('#dec-run'); await p.flush();
  const btn = p.$('#dec-confirm');
  check('confirm UI: stop is the default (no results, no download)', !p.$('#dec-err').hidden && p.$('#dec-results').hidden && p.state('D.result') === null);
  check('confirm UI: button states the numbers', btn && btn.textContent === 'Decode anyway: 1 of 2 IDs found in this key', btn && btn.textContent);
  check('confirm UI: explains what happens to the other rows', /Rows with the other 1 ID will be labeled “No match in key”/.test(p.$('#dec-err').textContent));
  btn.dispatchEvent(new p.w.MouseEvent('click', { bubbles: true })); await p.flush();
  const notes = p.$('#dec-notes').textContent;
  check('confirm UI: clicking decodes and recovers the genuine row', !p.$('#dec-results').hidden && p.$('#dec-err').hidden && p.state('D.result') !== null && p.state('D.result.csv').includes(',7000001,Realname,Rita,'), p.$('#dec-err').textContent);
  check('confirm UI: results say the key was confirmed, with the numbers', /Decoded because you confirmed the key: only 1 of 2 different IDs were found in “KEY_A\.json”/.test(notes), notes.slice(0, 120));
}
{
  // Stale button: after the stop, the user loads a different results file; the old button must do nothing.
  const p = openPage(file);
  const kA = keyFor(REAL);
  const real = JSON.parse(kA).students[0].AnonymousID;
  let invented; do { invented = Core.makeAnonId(); } while (kA.includes(invented));
  p.drop('drop-dec-res', p.fakeFile('ai.csv', `AnonymousID,Risk\n${real},High\n${invented},Low\n`).file);
  p.drop('drop-dec-key', p.fakeFile('KEY_A.json', kA).file); await p.flush();
  p.click('#dec-run'); await p.flush();
  const stale = p.$('#dec-confirm');
  p.drop('drop-dec-res', p.fakeFile('other.csv', `AnonymousID,Risk\n${invented},Low\n${Core.makeAnonId()},x\n`).file); await p.flush();
  check('confirm UI: changing files removes the stop and its button', p.$('#dec-err').hidden && !p.$('#dec-confirm'));
  stale.dispatchEvent(new p.w.MouseEvent('click', { bubbles: true })); await p.flush();
  check('confirm UI: a stale button does nothing', p.state('D.result') === null && p.$('#dec-results').hidden);
}
{
  const p = openPage(file);
  const kA = keyFor(REAL), kB = keyFor(REAL.replace(/7000/g, '7100'));
  p.drop('drop-dec-res', p.fakeFile('ai.csv', resultsFor(kA, 3)).file);
  p.drop('drop-dec-key', p.fakeFile('KEY_B.json', kB).file); await p.flush();
  p.click('#dec-run'); await p.flush();
  check('confirm UI: no button when no IDs are found', !p.$('#dec-err').hidden && !p.$('#dec-confirm'));
  // A load error shown after a stop must stay visible (it is not a wrong-key stop).
  p.drop('drop-dec-key', p.fakeFile('broken.json', '{ not json').file); await p.flush();
  check('confirm UI: a later file-load error is not hidden', !p.$('#dec-err').hidden && /isn't valid JSON/.test(p.$('#dec-err').textContent), p.$('#dec-err').textContent.slice(0, 80));
}
{
  const p = openPage(file);
  p.drop('drop-enc-src', p.fakeFile('codex_case.tsv', 'StudentID\tCourse,"Title\tGrade\n7000001\tWeb\tA\n').file); await p.flush();
  const broken = p.$('#drop-enc-src-chooser .choice-broken');
  check('delimiter UI: Codex TSV case asks, listing the comma reading as unusable', broken && /Comma: can't be used\. Read this way, a quoted value starting on line 1 is never closed/.test(broken.textContent) && p.w.document.querySelectorAll('#drop-enc-src-chooser button').length === 1, broken && broken.textContent);
  p.$('#drop-enc-src-chooser button[data-delim="tab"]').dispatchEvent(new p.w.MouseEvent('click', { bubbles: true })); await p.flush();
  check('delimiter UI: choosing Tab loads 3 columns', p.state('E.table && E.table.headers.length') === 3, p.state('E.table && JSON.stringify(E.table.headers)'));
}


/* ---- Review 3: separator chooser ---- */
const TIE = 'ID;"Last, First, Middle";Mark\n7000001;"Lee, Ann, B";A\n7000002;"Kim, Bo, C";B\n';
{
  const p = openPage(file);
  p.drop('drop-enc-src', p.fakeFile('tie.csv', TIE).file); await p.flush();
  const btns = [...p.w.document.querySelectorAll('#drop-enc-src-chooser .choice button')];
  check('chooser: shown for a tie, with each choice and its column count', !p.$('#drop-enc-src-chooser').hidden && btns.map(b => b.textContent).join(' / ') === 'Comma: 3 columns (all rows match) / Semicolon: 3 columns (all rows match)', btns.map(b => b.textContent).join(' / '));
  check('chooser: previews how each reads the first row', /ID;"Last  \|  First  \|  Middle";Mark/.test(p.$('#drop-enc-src-chooser').textContent) && /ID  \|  Last, First, Middle  \|  Mark/.test(p.$('#drop-enc-src-chooser').textContent));
  check('chooser: nothing loaded until you choose', p.state('E.table') === null && !p.zoneName('drop-enc-src'));
  p.$('#drop-enc-src-chooser button[data-delim="semicolon"]').dispatchEvent(new p.w.MouseEvent('click', { bubbles: true })); await p.flush();
  check('chooser: choosing semicolon loads the file with it', p.state('JSON.stringify(E.table.headers)') === JSON.stringify(['ID', 'Last, First, Middle', 'Mark']) && p.zoneName('drop-enc-src') === 'tie.csv' && p.$('#drop-enc-src-chooser').hidden);
}
{
  const p = openPage(file);
  p.drop('drop-enc-src', p.fakeFile('tie.csv', TIE).file); await p.flush();
  const stale = p.$('#drop-enc-src-chooser button[data-delim="comma"]');
  p.click('#clear-all'); await p.flush();
  stale.dispatchEvent(new p.w.MouseEvent('click', { bubbles: true })); await p.flush();
  check('chooser: a choice made after "Clear all data" does nothing', p.state('E.table') === null && !p.zoneName('drop-enc-src'));
}
{
  const p = openPage(file);
  const kA = keyFor(REAL);
  const ids = JSON.parse(kA).students.map(s => s.AnonymousID);
  p.drop('drop-dec-res', p.fakeFile('ai_tie.csv', 'AnonymousID;"Risk, Level";Note\n' + ids.map(id => `${id};"High, 2";x`).join('\n') + '\n').file); await p.flush();
  check('chooser: works on the decode results file too', !!p.$('#drop-dec-res-chooser button[data-delim="semicolon"]'));
  p.$('#drop-dec-res-chooser button[data-delim="semicolon"]').dispatchEvent(new p.w.MouseEvent('click', { bubbles: true })); await p.flush();
  p.drop('drop-dec-key', p.fakeFile('KEY_A.json', kA).file); await p.flush();
  p.click('#dec-run'); await p.flush();
  check('chooser: decode then runs on the chosen reading', !p.$('#dec-results').hidden && p.state('D.result.csv').includes('"High, 2"'), p.$('#dec-err').textContent.slice(0, 80));
}
{
  const p = openPage(file);
  p.drop('drop-enc-src', p.fakeFile('plain.csv', REAL).file); await p.flush();
  check('chooser: not shown for an ordinary CSV', p.$('#enc-err').hidden && p.$('#drop-enc-src-chooser').hidden && p.zoneName('drop-enc-src') === 'plain.csv');
}
/* ---- Review 3, P3 on the page ---- */
{
  const p = openPage(file);
  const kA = keyFor(REAL);
  const ids = JSON.parse(kA).students.map(s => s.AnonymousID);
  p.drop('drop-dec-res', p.fakeFile('ai.csv', "AnonymousID,=Score,'=Score\n" + ids.map(id => `${id},1,2`).join('\n') + '\n').file);
  p.drop('drop-dec-key', p.fakeFile('KEY_A.json', kA).file); await p.flush();
  p.click('#dec-run'); await p.flush();
  const header = p.state('D.result.csv').split('\r\n')[0];
  check('P3 page: downloaded CSV header has no duplicates', header === "﻿AnonymousID,RealStudentID,LastName,FirstName,'=Score,'=Score (2),DecodeStatus", header);
  check('P3 page: note explains the rename', /1 column name then matched another column/.test(p.$('#dec-notes').textContent));
}


/* ---- Review 4 ---- */
{
  // Finding 2: loading the key before choosing must not hide or cancel the separator choice.
  const p = openPage(file);
  const kA = keyFor(REAL);
  const ids = JSON.parse(kA).students.map(s => s.AnonymousID);
  p.drop('drop-dec-res', p.fakeFile('ai_tie.csv', 'AnonymousID;"Risk, Level";Note\n' + ids.map(id => `${id};"High, 2";x`).join('\n') + '\n').file); await p.flush();
  p.drop('drop-dec-key', p.fakeFile('KEY_A.json', kA).file); await p.flush();
  const box = p.$('#drop-dec-res-chooser');
  check('R4-2: separator choice stays visible after the key loads', box && !box.hidden && box.querySelectorAll('button[data-delim]').length === 2);
  p.$('#drop-dec-res-chooser button[data-delim="semicolon"]').dispatchEvent(new p.w.MouseEvent('click', { bubbles: true })); await p.flush();
  check('R4-2: choosing then loads the results, and the key stays loaded', p.zoneName('drop-dec-res') === 'ai_tie.csv' && p.zoneName('drop-dec-key') === 'KEY_A.json' && box.hidden);
  p.click('#dec-run'); await p.flush();
  check('R4-2: decode runs', !p.$('#dec-results').hidden && p.state('D.result.csv').includes('"High, 2"'));
}
{
  // Finding 2 (other way round): a key error shown after the prompt doesn't remove the prompt.
  const p = openPage(file);
  p.drop('drop-dec-res', p.fakeFile('ai_tie.csv', TIE).file); await p.flush();
  p.drop('drop-dec-key', p.fakeFile('broken.json', '{ nope').file); await p.flush();
  check('R4-2: key error and separator choice are both visible', !p.$('#dec-err').hidden && !p.$('#drop-dec-res-chooser').hidden);
}
{
  // Finding 3: Clear all data removes the chooser and everything in both error boxes.
  const p = openPage(file);
  p.drop('drop-enc-src', p.fakeFile('tie.csv', TIE).file);
  p.drop('drop-dec-res', p.fakeFile('ai_tie.csv', TIE).file); await p.flush();
  const before = p.w.document.querySelectorAll('button[data-delim]').length;
  p.click('#clear-all'); await p.flush();
  const after = p.w.document.querySelectorAll('button[data-delim]').length;
  check('R4-3: Clear all data removes every separator choice (and the file text they hold)', before === 4 && after === 0, `before ${before}, after ${after}`);
  check('R4-3: both error boxes are emptied', p.$('#enc-err').childNodes.length === 0 && p.$('#dec-err').childNodes.length === 0);
}
{
  // The chooser also goes away when the same zone gets a new file or its Remove link is used.
  const p = openPage(file);
  p.drop('drop-enc-src', p.fakeFile('tie.csv', TIE).file); await p.flush();
  p.drop('drop-enc-src', p.fakeFile('plain.csv', REAL).file); await p.flush();
  check('R4-3: dropping a different file replaces the chooser', p.$('#drop-enc-src-chooser').hidden && p.w.document.querySelectorAll('#drop-enc-src-chooser button').length === 0 && p.zoneName('drop-enc-src') === 'plain.csv');
}
{
  // Finding 1 on the page: the ragged file now asks, and comma reads it as before.
  const p = openPage(file);
  p.drop('drop-enc-src', p.fakeFile('ragged.csv', 'StudentID,Course;Section,Mark\n123,Math;A,90\n456,English;B\n').file); await p.flush();
  const labels = [...p.w.document.querySelectorAll('#drop-enc-src-chooser button')].map(b => b.textContent).join(' / ');
  check('R4-1: ragged file asks, showing which reading is even', labels === 'Comma: 3 columns (uneven rows) / Semicolon: 2 columns (all rows match)', labels);
  p.$('#drop-enc-src-chooser button[data-delim="comma"]').dispatchEvent(new p.w.MouseEvent('click', { bubbles: true })); await p.flush();
  check('R4-1: choosing comma loads 3 columns with the ragged-row note', p.state('E.table.headers.length') === 3 && /different number of fields/.test(p.$('#drop-enc-src .fsub').textContent));
}


/* ---- Review 5 on the page ---- */
{
  const p = openPage(file);
  p.drop('drop-enc-src', p.fakeFile('grades.csv', 'Student ID,Grade;Term\n123,"A\n').file); await p.flush();
  const box = p.$('#drop-enc-src-chooser');
  const buttons = [...box.querySelectorAll('button')].map(b => b.textContent);
  check('R5 page: nothing imported; asks with Semicolon as the only button', p.state('E.table') === null && !box.hidden && buttons.join() === 'Semicolon: 2 columns (uneven rows)', buttons.join(' / '));
  check('R5 page: comma reading listed with its problem', /Comma: can't be used\. Read this way, a quoted value starting on line 2 is never closed, so the file may be damaged\./.test(box.textContent));
}
{
  const p = openPage(file);
  p.drop('drop-enc-src', p.fakeFile('grades.csv', 'Student ID,Grade\n123,"A\n').file); await p.flush();
  check('R5 page: with no other reading, the original error shows and no chooser', !p.$('#enc-err').hidden && /never closed/.test(p.$('#enc-err').textContent) && p.$('#drop-enc-src-chooser').hidden);
}


/* ---- Review 6 on the page ---- */
{
  const p = openPage(file);
  p.drop('drop-enc-src', p.fakeFile('grades.tsv', '"Student ID\tand Grade"\n1000001\tA\n1000002\tB\n').file); await p.flush();
  const b = [...p.w.document.querySelectorAll('#drop-enc-src-chooser button')].map(x => x.textContent);
  check('R6-1 page: one-cell header asks, saying the rows are wider', b.join() === 'Tab: 1 column in the header, up to 2 in the rows', b.join(' / '));
}
{
  const p = openPage(file);
  const big = keyJSON(ROSTER(2000, 7300000));
  const id = JSON.parse(big).students[0].AnonymousID;
  p.drop('drop-dec-res', p.fakeFile('one.csv', `AnonymousID,Risk\n${id},High\n`).file);
  p.drop('drop-dec-key', p.fakeFile('KEY_school.json', big).file); await p.flush();
  p.click('#dec-run'); await p.flush();
  const err = p.$('#dec-err').textContent, btn = p.$('#dec-confirm');
  check('R6-2 page: 1 student with a 2,000-student key stops, stating the odds', /would match it by chance about 1 time in 50/.test(err) && p.$('#dec-results').hidden, err.slice(0, 160));
  check('R6-2 page: button shows the numbers', btn && btn.textContent === 'Decode anyway: 1 of 1 ID found in this key', btn && btn.textContent);
  check('R6-2 page: explanation repeats the odds, no "other 0 IDs"', /A wrong key of this size would match this many about 1 time in 50\./.test(err) && !/other 0/.test(err));
  btn.dispatchEvent(new p.w.MouseEvent('click', { bubbles: true })); await p.flush();
  const notes = p.$('#dec-notes').textContent;
  check('R6-2 page: confirming decodes, and the results note keeps the odds', !p.$('#dec-results').hidden && /Decoded because you confirmed the key: 1 of 1 different ID was found in “KEY_school\.json”, which a wrong key of 2,000 students would match about 1 time in 50\./.test(notes), notes.slice(0, 200));
}

/* ---- "Reading…" shows while a file is read, and always goes away ---- */
{
  const p = openPage(file);
  const zone = p.$('#drop-enc-src');
  const f = p.fakeFile('slow_roster.csv', REAL, { deferred: true });
  p.drop('drop-enc-src', f.file); await p.flush();
  check('reading: shows the file name while it is read', /Reading slow_roster\.csv…/.test(zone.textContent) && zone.classList.contains('reading') && zone.getAttribute('aria-busy') === 'true', zone.textContent.trim());
  check('reading: announced to screen readers', !!zone.querySelector('[role="status"]'));
  f.release(); await p.flush();
  check('reading: replaced by the loaded file', p.zoneName('drop-enc-src') === 'slow_roster.csv' && !zone.classList.contains('reading') && !zone.hasAttribute('aria-busy') && !/Reading/.test(zone.textContent));
}
{
  const p = openPage(file);
  const zone = p.$('#drop-enc-src');
  const f = p.fakeFile('slow_roster.csv', REAL, { deferred: true });
  p.drop('drop-enc-src', f.file); await p.flush();
  p.click('#clear-all'); f.release(); await p.flush();
  check('reading: Clear all data puts the box back', /Drop a CSV here/.test(zone.textContent) && !zone.classList.contains('reading') && !zone.hasAttribute('aria-busy') && p.state('E.table') === null);
}
{
  const p = openPage(file);
  p.drop('drop-enc-src', p.fakeFile('first.csv', REAL).file); await p.flush();
  const f = p.fakeFile('second.csv', REAL.replace('Realname', 'Second'), { deferred: true });
  p.drop('drop-enc-src', f.file); await p.flush();
  check('reading: the file being replaced is dropped at once, so Encode cannot run on it', p.state('E.table') === null && p.$('#enc-config').hidden && /Reading second\.csv…/.test(p.$('#drop-enc-src').textContent));
  f.release(); await p.flush();
  check('reading: then the new file loads', p.state('E.table.name') === 'second.csv' && !p.$('#enc-config').hidden);
}
{
  const p = openPage(file);
  p.drop('drop-dec-key', p.fakeFile('KEY_A.json', keyFor(REAL)).file); await p.flush();
  p.type('#dec-lookup', '7000001');
  const f = p.fakeFile('KEY_B.json', keyFor(REAL.replace(/Realname,Rita/, 'Other,Olga')), { deferred: true });
  p.drop('drop-dec-key', f.file); await p.flush();
  check('reading: while a new key is read, the old key\'s lookup result is gone', !/Realname/.test(p.$('#dec-lookup-out').textContent) && p.$('#dec-lookup-card').hidden && p.state('D.key') === null);
  f.release(); await p.flush();
  check('reading: the typed lookup then reruns against the new key', /Olga/.test(p.$('#dec-lookup-out').textContent));
  p.click('#clear-all'); await p.flush();
  check('reading: Clear all data still erases the typed lookup', p.$('#dec-lookup').value === '');
}
{
  const p = openPage(file);
  const zone = p.$('#drop-dec-key');
  const f = p.fakeFile('broken.json', '{ not json', { deferred: true });
  p.drop('drop-dec-key', f.file); await p.flush();
  check('reading: shown for key files too', /Reading broken\.json…/.test(zone.textContent));
  f.release(); await p.flush();
  check('reading: an unreadable file puts the box back and shows the error', /Drop the key/.test(zone.textContent) && !zone.classList.contains('reading') && !p.$('#dec-err').hidden && /broken\.json/.test(p.$('#dec-err').textContent));
}
{
  const p = openPage(file);
  p.drop('drop-enc-src', p.fakeFile('tie.csv', 'ID,"Last; First";Mark\n1,"A; B";C\n2,"D; E";F\n').file); await p.flush();
  const btn = p.$('#drop-enc-src-chooser button');
  check('reading: separator chooser offered', !!btn);
  btn.dispatchEvent(new p.w.MouseEvent('click', { bubbles: true }));
  check('reading: shown after choosing a separator', /Reading tie\.csv…/.test(p.$('#drop-enc-src').textContent));
  await p.flush();
  check('reading: then the chosen reading loads', p.zoneName('drop-enc-src') === 'tie.csv' && !p.$('#drop-enc-src').classList.contains('reading'));
}
{
  const p = openPage(file);
  const f = p.fakeFile('<img src=x onerror=alert(1)>.csv', REAL, { deferred: true });
  p.drop('drop-enc-src', f.file); await p.flush();
  check('reading: file name is shown as text, never as HTML', !p.$('#drop-enc-src img') && /Reading <img src=x onerror=alert\(1\)>\.csv…/.test(p.$('#drop-enc-src').textContent));
  f.release(); await p.flush();
}

/* ---- Drops that load nothing must say so ---- */
{
  const p = openPage(file);
  const dropWith = (target, dataTransfer) => {
    const ev = new p.w.Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'dataTransfer', { value: dataTransfer });
    target.dispatchEvent(ev);
  };
  // Like an item dragged from VS Code's sidebar: a link to the file, but no file.
  dropWith(p.$('#drop-enc-src'), { files: [], types: ['text/uri-list'] }); await p.flush();
  check('empty drop: says no file arrived', !p.$('#enc-err').hidden && /No file arrived with that drop/.test(p.$('#enc-err').textContent), p.$('#enc-err').textContent);
  check('empty drop: only one message, nothing loaded', p.state('E.table') === null && !p.zoneName('drop-enc-src') && p.$('#enc-err').textContent.match(/Nothing was loaded/g) === null);
  p.drop('drop-enc-src', p.fakeFile('plain.csv', REAL).file); await p.flush();
  check('empty drop: a real drop afterwards loads and clears the message', p.zoneName('drop-enc-src') === 'plain.csv' && p.$('#enc-err').hidden);

  p.click('#clear-all'); await p.flush();
  dropWith(p.$('.lede'), { files: [p.fakeFile('plain.csv', REAL).file], types: ['Files'] }); await p.flush();
  check('drop beside the boxes: says where to drop', !p.$('#enc-err').hidden && /Drop the file onto one of the boxes/.test(p.$('#enc-err').textContent), p.$('#enc-err').textContent);
  check('drop beside the boxes: nothing loaded', p.state('E.table') === null && !p.zoneName('drop-enc-src'));

  p.click('#clear-all'); await p.flush();
  dropWith(p.$('.lede'), { files: [], types: ['text/plain'] }); await p.flush();
  check('dragged text dropped beside the boxes: no message', p.$('#enc-err').hidden);

  p.click('#tab-decode');
  dropWith(p.$('#panel-decode .lede'), { files: [p.fakeFile('ai.csv', 'AnonymousID\n').file], types: ['Files'] }); await p.flush();
  check('drop beside the boxes on Decode: message shows on the Decode tab', !p.$('#dec-err').hidden && p.$('#enc-err').hidden && /Drop the file onto one of the boxes/.test(p.$('#dec-err').textContent));
  check('drop messages: no script errors', p.errors.length === 0, p.errors.join(' | '));
}

/* ---- Review 7 on the page ---- */
{
  const p = openPage(file);
  const bytesFile = (name, buf) => ({ name, arrayBuffer: () => Promise.resolve(new Uint8Array(buf).buffer) });
  const tsv = 'Student ID\tLast Name\tFirst Name\tMark\r\n7000001\tRealname\tRita\tB\r\n7000002\tActual\tAndre\tC\r\n';
  p.drop('drop-enc-src', bytesFile('roster.txt', Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(tsv, 'utf16le')]))); await p.flush();
  check('R7-1 page: Excel "Unicode Text" file loads with clean headers', p.zoneName('drop-enc-src') === 'roster.txt' && p.state('E.table.headers.join("|")') === 'Student ID|Last Name|First Name|Mark', p.state('E.table && E.table.headers.join("|")'));

  p.click('#clear-all'); await p.flush();
  p.drop('drop-enc-src', bytesFile('grades.csv', [0x50, 0x4B, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00])); await p.flush();
  check('R7-1 page: a spreadsheet saved as .csv shows how to fix it, loads nothing', p.state('E.table') === null && !p.$('#enc-err').hidden && /CSV UTF-8/.test(p.$('#enc-err').textContent) && !p.zoneName('drop-enc-src'));

  p.click('#clear-all'); await p.flush();
  p.drop('drop-enc-src', p.fakeFile('report.csv', 'Coalinga High School - Grade Report\n' + REAL).file); await p.flush();
  const btns = [...p.w.document.querySelectorAll('#drop-enc-src-chooser button')];
  check('R7-2 page: titled file asks, with a button that skips the title', p.state('E.table') === null && btns.map(b => b.dataset.delim).join() === 'comma,comma-skip', btns.map(b => b.textContent).join(' / '));
  check('R7-2 page: the button names the title and says the rows match', /Comma, skipping the title line \(“Coalinga High School - Grade Report”\): 5 columns \(all rows match\)/.test(p.$('#drop-enc-src-chooser button[data-delim="comma-skip"]').textContent), p.$('#drop-enc-src-chooser button[data-delim="comma-skip"]').textContent);
  p.$('#drop-enc-src-chooser button[data-delim="comma-skip"]').dispatchEvent(new p.w.MouseEvent('click', { bubbles: true })); await p.flush();
  check('R7-2 page: choosing it loads the real header and 3 students', p.state('E.table.headers[0]') === 'Student ID' && p.state('E.table.rows.length') === 3 && p.$('#enc-id').value === '0');
  check('R7-2 page: the loaded file says the title was skipped', /Skipped the title line/.test(p.$('#drop-enc-src .fsub').textContent), p.$('#drop-enc-src .fsub').textContent);

  p.click('#clear-all'); await p.flush();
  p.click('#tab-decode');
  const kA = keyJSON(ROSTER(20, 7100000));
  const [first, second] = JSON.parse(kA).students.map(s => s.AnonymousID);
  const res = 'AnonymousID, Summary\n' + JSON.parse(kA).students.map((s, i) => `${s.AnonymousID}, "${i === 0 ? `Same pattern as ${second}, watch both` : 'On track, no action'}"`).join('\n') + '\n';
  p.drop('drop-dec-res', p.fakeFile('ai_results.csv', res).file);
  p.drop('drop-dec-key', p.fakeFile('KEY_A.json', kA).file); await p.flush();
  check('R7-4 page: AI-style spaced quotes load as 2 even columns', p.state('D.table.headers.length') === 2 && p.state('D.table.notes.length') === 0 && p.state('D.table.rows[0][1]') === `Same pattern as ${second}, watch both`);
  p.click('#dec-run'); await p.flush();
  const notes = p.$('#dec-notes').textContent;
  check('R7-3 page: decodes and lists the ID found in the text', !p.$('#dec-results').hidden && new RegExp(`1 AnonymousID also appears inside the text of “Summary” and wasn’t decoded there\\.${second}`).test(notes), notes.match(/\d+ AnonymousID[^.]*\./)?.[0]);
  check('R7-3 page: points to Quick lookup', /Quick lookup/.test(notes) && !new RegExp(first + ' \\(').test(notes));
  check('R7 page: no script errors', p.errors.length === 0, p.errors.join(' | '));
}

console.log(fails ? `\n${fails} FAILED` : '\nAll passed');
process.exitCode = fails ? 1 : 0;
