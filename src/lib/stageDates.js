// src/lib/stageDates.js
// Canonical local-calendar stage dates. Legacy *At fields are read, never invented.
import { normalizeStage } from './growFilters.js';

export const STAGE_SEQUENCE = ['Inoculated', 'Colonizing', 'Colonized', 'Fruiting', 'Harvesting', 'Harvested'];
const TERMINAL = ['Consumed', 'Contaminated'];
const STAGES = [...STAGE_SEQUENCE, ...TERMINAL];
const legacyField = (stage) => `${stage[0].toLowerCase()}${stage.slice(1)}At`;
export function localStageDate(value) {
  if (arguments.length === 0) value = new Date();
  if (value == null || value === '') return '';
  if (typeof value === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (match) {
      const [, y, m, d] = match;
      const date = new Date(`${y}-${m}-${d}T12:00:00`);
      return Number.isFinite(date.getTime()) && date.getFullYear() === +y && date.getMonth() + 1 === +m && date.getDate() === +d ? value : '';
    }
    const legacy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
    if (legacy) return localStageDate(`${legacy[3]}-${legacy[1].padStart(2, '0')}-${legacy[2].padStart(2, '0')}`);
    // ISO timestamps are instants, not date-only strings.
    if (!/^\d{4}-\d{2}-\d{2}T/.test(value)) return '';
  }
  try {
    const date = typeof value?.toDate === 'function' ? value.toDate() : value instanceof Date ? value : new Date(typeof value === 'number' && Math.abs(value) < 100000000000 ? value * 1000 : value);
    if (!Number.isFinite(date.getTime())) return '';
    return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  } catch { return ''; }
}
export function readStageDate(grow = {}, stage) {
  const values = [grow.stageDates?.[stage], grow.stageDates?.[stage.toLowerCase()], grow[legacyField(stage)]];
  if (stage === 'Inoculated') values.push(grow.inoculationDate, grow.inoc, grow.createdDate, grow.createdAt);
  for (const value of values) {
    const date = localStageDate(value);
    if (date) return date;
  }
  return '';
}
function knownDates(grow) {
  return Object.fromEntries(STAGES.map(stage => [stage, readStageDate(grow, stage)]).filter(([, date]) => date));
}
export function reachedStages(grow, target = normalizeStage(grow.stage)) {
  const current = normalizeStage(grow.stage);
  let last = Math.max(STAGE_SEQUENCE.indexOf(current), STAGE_SEQUENCE.indexOf(target));
  if (TERMINAL.includes(current)) last = Math.max(last, STAGE_SEQUENCE.indexOf(normalizeStage(grow.stageBeforeDisposition)));
  // Preserve known history when a terminal record is reactivated or corrected.
  for (const [i, stage] of STAGE_SEQUENCE.entries()) if (readStageDate(grow, stage)) last = Math.max(last, i);
  const stages = STAGE_SEQUENCE.slice(0, Math.max(last, 0) + 1);
  if (TERMINAL.includes(target)) stages.push(target);
  return stages;
}
export function stageHistoryErrors(dates, required, today = localStageDate(), { allowMissing = false } = {}) {
  const errors = [];
  let previous = '';
  for (const stage of required) {
    const raw = dates[stage];
    const date = localStageDate(raw);
    if (!date) {
      if (!allowMissing || raw) errors.push(`${stage}: enter a valid date.`);
      continue;
    }
    if (date > today) errors.push(`${stage}: date cannot be in the future.`);
    if (previous && date < previous) errors.push(`${stage}: date precedes an earlier stage.`);
    previous = date;
  }
  return errors;
}
export function getStageHistoryIssues(grow) {
  return stageHistoryErrors(knownDates(grow), reachedStages(grow));
}
export class StageDateCancelled extends Error {
  constructor() { super('Stage change cancelled. No stage or date was saved.'); this.name = 'StageDateCancelled'; }
}
// Native HTML dialog, using the same local date input as Timeline. No browser prompt dependency.
export function requestStageDates({ grow, required, dates, today, errors }) {
  if (typeof document === 'undefined') throw new Error('Stage date entry requires the application UI.');
  return new Promise(resolve => {
    if (document.querySelector('dialog[data-cnm-stage-dates]')) { resolve(null); return; }
    const dialog = document.createElement('dialog');
    dialog.setAttribute('data-cnm-stage-dates', '');
    dialog.className = 'm-auto backdrop:bg-black/60 rounded-2xl p-0 w-[min(92vw,32rem)] max-h-[85vh] overflow-y-auto bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-xl border border-zinc-300 dark:border-zinc-700';
    dialog.setAttribute('aria-label', 'Review stage dates');
    dialog.style.zIndex = '10000';
    const form = document.createElement('form');
    form.className = 'p-5 space-y-3';
    const heading = document.createElement('h2'); heading.className = 'text-lg font-semibold'; heading.textContent = 'Review stage dates'; form.append(heading);
    const message = document.createElement('p'); message.className = 'text-sm'; message.textContent = `${grow.strain || 'Grow'}: enter the actual dates for all reached stages. Unknown historical dates must be confirmed manually. Nothing is saved until you confirm.`; form.append(message);
    const notice = document.createElement('p'); notice.className = 'text-sm text-red-600 dark:text-red-300 whitespace-pre-wrap'; notice.setAttribute('role', 'alert'); notice.textContent = errors.join('\n'); form.append(notice);
    const inputs = {};
    for (const stage of required) {
      const label = document.createElement('label'); label.className = 'block text-sm'; label.textContent = `${stage} date`;
      const input = document.createElement('input'); input.type = 'date'; input.required = true; input.max = today; input.value = dates[stage] || ''; input.className = 'block w-full mt-1 rounded-lg px-3 py-2 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800';
      inputs[stage] = input; label.append(input); form.append(label);
    }
    const buttons = document.createElement('div'); buttons.className = 'flex justify-end gap-2 pt-2';
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'chip'; cancel.textContent = 'Cancel';
    const save = document.createElement('button'); save.type = 'submit'; save.className = 'chip chip--active'; save.textContent = 'Save dates'; buttons.append(cancel, save); form.append(buttons); dialog.append(form);
    let result = null;
    dialog.addEventListener('close', () => { dialog.remove(); resolve(result); }, { once: true });
    cancel.addEventListener('click', () => dialog.close());
    form.addEventListener('submit', event => {
      event.preventDefault(); const next = Object.fromEntries(Object.entries(inputs).map(([stage, input]) => [stage, input.value]));
      const issues = stageHistoryErrors(next, required, today); if (issues.length) { notice.textContent = issues.join('\n'); return; }
      result = next; dialog.close();
    });
    document.body.append(dialog);
    try { dialog.showModal(); } catch (error) { dialog.remove(); resolve(null); }
  });
}
// Build a single patch so stage and all required dates are written together.
// Automatic dates apply to NEW stage entry only, not undocumented history.
export async function prepareStagePatch(grow = {}, patch = {}, { autoStamp = true, creating = false, today = localStageDate(), requestDates = requestStageDates } = {}) {
  const target = normalizeStage(patch.stage ?? grow.stage);
  if (!STAGES.includes(target)) throw new Error('Select a recognized grow stage.');
  const original = knownDates(grow);
  const dates = { ...original };
  for (const [stage, raw] of Object.entries(patch.stageDates || {})) {
    if (STAGES.includes(stage)) { const d = localStageDate(raw); if (!d) throw new Error(`${stage}: invalid date.`); dates[stage] = d; }
  }
  const current = normalizeStage(grow.stage);
  const dateSource = { ...grow, ...patch, stageDates: dates };
  if (!dates.Inoculated) dates.Inoculated = readStageDate(dateSource, 'Inoculated');
  const required = reachedStages({ ...grow, stageDates: dates }, target);
  if (!creating && target !== current && !dates[target] && autoStamp && !grow.stageLocks?.[target]) dates[target] = today;
  // On creation the entered Created Date is already the inoculation date. Later stages need explicit history.
  const issues = stageHistoryErrors(dates, required, today);
  if (issues.length) {
    const result = await requestDates({ grow: dateSource, required, dates, today, errors: issues });
    if (!result) throw new StageDateCancelled();
    Object.assign(dates, result);
  }
  const invalid = stageHistoryErrors(dates, required, today);
  if (invalid.length) throw new Error(invalid.join('\n'));
  const stageDates = { ...(grow.stageDates || {}), ...(patch.stageDates || {}) };
  const stageLocks = { ...(grow.stageLocks || {}), ...(patch.stageLocks || {}) };
  for (const stage of required) {
    stageDates[stage] = dates[stage];
    if (Object.hasOwn(patch.stageDates || {}, stage) || (issues.length && dates[stage] !== original[stage] && !(stage === target && autoStamp && dates[stage] === today))) stageLocks[stage] = true;
  }
  const dispositionHistory = TERMINAL.includes(target) && STAGE_SEQUENCE.includes(current) ? { stageBeforeDisposition: current } : {};
  return { ...patch, ...dispositionHistory, stage: target, stageDates, stageLocks };
}
// Date-only corrections may be saved incrementally for older incomplete histories.
export function prepareStageDateCorrection(grow, stage, value, today = localStageDate()) {
  if (!STAGES.includes(stage)) throw new Error('Unknown stage.');
  const date = localStageDate(value);
  if (!date) throw new Error('A valid stage date is required.');
  const dates = { ...knownDates(grow), [stage]: date };
  const required = reachedStages(grow);
  if (!required.includes(stage)) throw new Error('This stage has not been reached.');
  const errors = stageHistoryErrors(dates, required, today, { allowMissing: true });
  if (errors.length) throw new Error(errors.join('\n'));
  return { stageDates: { ...(grow.stageDates || {}), [stage]: date }, stageLocks: { ...(grow.stageLocks || {}), [stage]: true } };
}
