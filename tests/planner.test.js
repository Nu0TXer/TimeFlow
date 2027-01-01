const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/planner.js');

const legacy = { id: 17, title: '评审', startDate: '2028-02-29', endDate: '2028-02-29',
  color: 'bg-blue-500', icon: '📝', milestones: [{ label: '提交', date: '2028-02-29' }] };
const state = () => ({ ...P.defaults(), tasks: [{ ...legacy, isCompleted: false, progress: 0 }] });

function memory(initial = {}) {
  const values = new Map(Object.entries(initial));
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)
  };
  return { values, storage, store: P.openStore(() => storage) };
}

test('calendar dates reject rollover and invalid formats', () => {
  for (const date of ['2025-02-29', '2028-04-31', '2028-2-9', '2028-00-00', '0000-01-01', null]) {
    assert.equal(P.validDate(date), false);
  }
  assert.ok(P.validDate('2028-02-29'));
  assert.equal(P.localDate(new Date(2027, 11, 31, 23, 59, 59)), '2027-12-31');
});

test('inclusive dates and completion take precedence', () => {
  assert.equal(P.status(legacy, '2028-02-28'), 'future');
  assert.equal(P.status(legacy, '2028-02-29'), 'active');
  assert.equal(P.status(legacy, '2028-03-01'), 'late');
  assert.equal(P.status({ ...legacy, isCompleted: true }, '2028-02-29'), 'done');
});

test('shifts keep dates and milestones aligned across leap days, DST and year boundaries', () => {
  assert.equal(P.shiftTask(legacy, 1).milestones[0].date, '2028-03-01');
  for (const [from, to] of [['2027-03-14', '2027-03-15'], ['2027-11-07', '2027-11-08'], ['2027-12-31', '2028-01-01']]) {
    assert.equal(P.dayOf(to) - P.dayOf(from), 1);
    assert.equal(P.shiftTask({ ...legacy, endDate: from }, 1).endDate, to);
  }
  assert.throws(() => P.shiftTask(legacy, P.lastDay));
  assert.equal(legacy.milestones[0].date, '2028-02-29');
});

test('search includes milestones, respects status and puts completed tasks last', () => {
  const tasks = [{ ...legacy, id: 2, isCompleted: true }, legacy];
  assert.deepEqual(P.selectTasks(tasks, legacy.endDate, 'all', ' 提交 ').map(t => t.id), [17, 2]);
  assert.deepEqual(P.selectTasks(tasks, legacy.endDate, 'active', '评审'), [legacy]);
  assert.equal(tasks[0].id, 2);
});

test('fit covers single-day tasks and both ends of a multi-year range', () => {
  const start = P.dayOf(legacy.startDate);
  assert.deepEqual(P.fit([legacy], 300, start), { center: start + 0.5, zoom: 100 });
  const { zoom, center } = P.fit([{ ...legacy, endDate: '2040-01-01' }], 240, start);
  assert.ok((P.dayOf('2040-01-01') + 1 - center) * zoom <= 120);
  assert.ok((center - start) * zoom <= 120);
});

test('reads old fields without rewriting and scopes reset to the five owned keys', () => {
  const { store, values } = memory({ 'gantt-tasks': JSON.stringify([legacy]), 'other-app': 'one', 'gantt-extra': 'two' });
  assert.deepEqual(store.state, state());
  store.save({ ...store.state, zoom: 50 });
  assert.equal(values.get('gantt-tasks'), JSON.stringify([legacy]));
  store.save(P.defaults(), 'reset');
  assert.deepEqual([...values], [['other-app', 'one'], ['gantt-extra', 'two']]);
});

test('malformed storage stays recoverable until explicit replacement', () => {
  const { store, values } = memory({ 'gantt-tasks': 'broken', 'gantt-title': '"原标题"' });
  assert.equal(store.state.title, '原标题');
  assert.ok(store.damaged);
  assert.throws(() => store.save(state()));
  assert.equal(JSON.parse(store.original())['gantt-tasks'], 'broken');
  store.save(state(), 'import');
  assert.equal(store.damaged, false);
  assert.deepEqual(JSON.parse(values.get('gantt-tasks')), state().tasks);
});

test('storage disabled, quota failure and concurrent tabs are not reported as saved', () => {
  const unavailable = P.openStore(() => { throw new Error('denied'); });
  assert.ok(unavailable.warning());
  assert.throws(() => unavailable.save(state()));
  const { store, values, storage } = memory({ 'gantt-title': '"before"' });
  const write = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === 'gantt-zoom') throw new Error('quota');
    write(key, value);
  };
  assert.throws(() => store.save(state(), 'import'), /写入失败/);
  assert.deepEqual([...values], [['gantt-title', '"before"']]);
  values.set('gantt-tasks', '[]');
  assert.throws(() => store.save(state()), /其他页面/);
  assert.equal(values.get('gantt-tasks'), '[]');
});

test('valid backups round-trip, invalid records fail before import', () => {
  assert.deepEqual(P.parseBackup(P.backup(state())), state());
  for (const invalid of [{ zoom: 0 }, { bg: { type: 'image', val: 'javascript:0' } },
    { tasks: [legacy, legacy] }, { tasks: [{ ...legacy, progress: 110 }] },
    { tasks: [{ ...legacy, endDate: '2028-02-28' }] }, { tasks: [{ ...legacy, milestones: [{}] }] }]) {
    assert.throws(() => P.parseBackup(P.backup({ ...state(), ...invalid })));
  }
  assert.throws(() => P.parseBackup('[]'));
  assert.throws(() => P.parseBackup('{'));
});
