import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { listRequired, listRole, listYear, listYears } from '../web/rules.js';

test('the role in the data wins, the name is the fallback', () => {
  assert.equal(listRole({ code: 46901, name: 'לימודי חבררה ורוח', role: 'humanities' }), 'humanities');
  assert.equal(listRole({ code: 11009, name: 'קורסי יחידה ללימודי חברה ורוח' }), 'humanities');
  assert.equal(listRole({ name: 'קורסי חובה לימודי אנגלית' }), 'english');
  assert.equal(listRole({ name: 'פרויקט גמר' }), 'project');
  assert.equal(listRole({ name: "קורסי חובה שנה ג'" }), 'year3');
  assert.equal(listRole({ name: 'קורסי חובה שנה ג׳' }), 'year3', 'a Hebrew geresh too');
  assert.equal(listRole({ name: 'הספק-בחירה' }), null);
  assert.equal(listRole({}), null);
});

test('listYear: the study year of a year list, 0 for any other', () => {
  assert.equal(listYear({ name: "קורסי חובה שנה ג'" }), 3);
  assert.equal(listYear({ name: 'רשימה בשם אחר', role: 'year5' }), 5);
  assert.equal(listYear({ name: 'פרויקט גמר' }), 0);
  assert.equal(listYears([{ name: 'x', role: 'year4' }, { name: "קורסי חובה שנה א'" }]), 4);
});

test('listRequired: lists every student of the program answers for, whatever their names', () => {
  for (const l of [{ name: 'נושא חובה נוסף' }, { name: 'פרויקט גמר' }, { name: 'x', role: 'project' }, { name: 'x', role: 'english' }, { name: 'x', role: 'year1' }])
    assert.equal(listRequired(l), true, JSON.stringify(l));
  for (const l of [{ name: 'קורסי בחירה' }, { name: 'קורסי יחידה ללימודי חברה ורוח' }, { name: 'x', role: 'humanities' }])
    assert.equal(listRequired(l), false, JSON.stringify(l));
});

test('no other file reads what a list is from its name', () => {
  const files = [
    ...readdirSync('web').filter((f) => f.endsWith('.js') && f !== 'rules.js').map((f) => `web/${f}`),
    'scripts/audit.mjs',
    'scripts/check-real.mjs'
  ];
  for (const f of files)
    assert.doesNotMatch(readFileSync(f, 'utf8'), /חובה שנה \(|שנה \$\{[^}]*\}'[`)]|חברה ורוח\/|\^פרויקט גמר\/|includes\('לימודי|startsWith\('קורסי חובה/, f);
});
