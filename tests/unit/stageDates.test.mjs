// tests/unit/stageDates.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { localStageDate, readStageDate, getStageHistoryIssues, prepareStagePatch, prepareStageDateCorrection, StageDateCancelled } from '../../src/lib/stageDates.js';
const today = '2026-12-02';
const base = { strain: 'Sample Oyster', type: 'Bulk', stage: 'Inoculated', createdAt: '2026-11-01' };
const noPrompt = () => { throw new Error('Unexpected date prompt'); };
const options = { today, requestDates: noPrompt };
test('missing values are not interpreted as today', () => {
  assert.equal(localStageDate(undefined), ''); assert.equal(localStageDate(null), '');
  assert.equal(readStageDate(base, 'Colonizing'), '');
  assert.equal(localStageDate('2026-02-30'), '');
  assert.equal(localStageDate('2024-02-29'), '2024-02-29');
});
test('initial creation retains explicitly entered start date', async () => {
  const result = await prepareStagePatch({}, base, { ...options, creating: true, autoStamp: false });
  assert.deepEqual(result.stageDates, { Inoculated: '2026-11-01' });
});
test('automatic advance saves one atomic stage/date patch', async () => {
  const result = await prepareStagePatch(base, { stage: 'Colonizing' }, options);
  assert.equal(result.stage, 'Colonizing');
  assert.deepEqual(result.stageDates, { Inoculated: '2026-11-01', Colonizing: today });
});
test('manual mode requires entered date, cancellation stops write', async () => {
  await assert.rejects(prepareStagePatch(base, { stage: 'Colonizing' }, { today, autoStamp: false, requestDates: async ({ dates }) => { assert.equal(dates.Colonizing, undefined); return null; } }), StageDateCancelled);
  const result = await prepareStagePatch(base, { stage: 'Colonizing' }, { today, autoStamp: false, requestDates: async ({ dates }) => ({ ...dates, Colonizing: '2026-11-08' }) });
  assert.equal(result.stageDates.Colonizing, '2026-11-08');
});
test('legacy history is read without inventing dates', async () => {
  const legacy = { ...base, stage: 'Colonized', colonizedAt: '2026-11-18' };
  assert.equal(readStageDate(legacy, 'Colonized'), '2026-11-18');
  assert.ok(getStageHistoryIssues(legacy).some(e => e.includes('Colonizing')));
  const result = await prepareStagePatch(legacy, { stage: 'Fruiting' }, { today, requestDates: async ({ dates }) => { assert.equal(dates.Colonizing, undefined); assert.equal(dates.Fruiting, today); return { ...dates, Colonizing: '2026-11-08' }; } });
  assert.equal(result.stageDates.Colonizing, '2026-11-08');
  assert.equal(result.stageDates.Colonized, '2026-11-18');
});
test('forward jump needs actual skipped stage dates', async () => {
  const result = await prepareStagePatch(base, { stage: 'Colonized' }, { today, requestDates: async ({ required, dates }) => { assert.deepEqual(required, ['Inoculated','Colonizing','Colonized']); assert.equal(dates.Colonizing, undefined); return { ...dates, Colonizing: '2026-11-05' }; } });
  assert.equal(result.stageDates.Colonized, today);
});
test('reject out-of-order and future manual dates', async () => {
  await assert.rejects(prepareStagePatch(base, { stage: 'Colonizing', stageDates: { Colonizing: '2026-10-01' } }, { today, requestDates: async ({ dates }) => dates }), /precedes/);
  await assert.rejects(prepareStagePatch(base, { stage: 'Colonizing', stageDates: { Colonizing: '2026-12-03' } }, { today, requestDates: async ({ dates }) => dates }), /future/);
});
test('date-only repair preserves other history; does not advance stage', () => {
  const grow = { ...base, stage: 'Colonized', stageDates: { Inoculated: '2026-11-01', Colonized: '2026-11-18' } };
  const patch = prepareStageDateCorrection(grow, 'Colonizing', '2026-11-08', today);
  assert.equal(patch.stage, undefined); assert.equal(patch.stageDates.Colonized, '2026-11-18'); assert.equal(patch.stageLocks.Colonizing, true);
  assert.throws(() => prepareStageDateCorrection(grow, 'Colonizing', '2026-11-20', today), /precedes/);
  assert.throws(() => prepareStageDateCorrection(grow, 'Fruiting', '2026-11-20', today), /not been reached/);
  assert.throws(() => prepareStageDateCorrection(grow, 'Colonizing', '', today), /valid stage date/);
});
test('existing target date remains unchanged on re-entry', async () => {
  const grow = { ...base, stageDates: { Inoculated: '2026-11-01', Colonizing: '2026-11-09' }, stageLocks: { Colonizing: true } };
  const result = await prepareStagePatch(grow, { stage: 'Colonizing' }, options);
  assert.equal(result.stageDates.Colonizing, '2026-11-09'); assert.equal(result.stageLocks.Colonizing, true);
});
test('automatic terminal date preserves known progression', async () => {
  const grow = { ...base, stage: 'Colonized', stageDates: { Inoculated: '2026-11-01', Colonizing: '2026-11-09', Colonized: '2026-11-18' } };
  const result = await prepareStagePatch(grow, { stage: 'Consumed' }, options);
  assert.equal(result.stageDates.Consumed, today); assert.equal(result.stageDates.Colonized, '2026-11-18');
});
test('historical creation at a later stage requires manual history', async () => {
  await assert.rejects(prepareStagePatch({}, { ...base, stage: 'Colonized' }, { today, creating: true, requestDates: async ({ dates }) => { assert.equal(dates.Inoculated, '2026-11-01'); assert.equal(dates.Colonizing, undefined); assert.equal(dates.Colonized, undefined); return null; } }), StageDateCancelled);
});
test('same-stage repair does not auto-fill missing historical current date', async () => {
  const grow = { ...base, stage: 'Colonized', stageDates: { Inoculated: '2026-11-01', Colonizing: '2026-11-08' } };
  const result = await prepareStagePatch(grow, { stage: 'Colonized', stageDates: {} }, { today, requestDates: async ({ dates }) => { assert.equal(dates.Colonized, undefined); return { ...dates, Colonized: '2026-11-18' }; } });
  assert.equal(result.stageDates.Colonized, '2026-11-18');
});
