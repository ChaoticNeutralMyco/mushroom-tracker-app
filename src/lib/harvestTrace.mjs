// src/lib/harvestTrace.mjs
import { localStageDate, readStageDate } from "./stageDates.js";
const arr = (x) => Array.isArray(x) ? x : [];
const clean = (x) => typeof x === "string" ? x.trim() : "";
const dateValue = v => localStageDate(typeof v?.seconds === "number" && typeof v.toDate !== "function" ? new Date(v.seconds * 1000) : v);
const unique = (xs) => [...new Set(xs.map(clean).filter(Boolean))];
export function harvestFlushes(grow = {}) {
  return arr(grow.flushes).length ? grow.flushes : arr(grow.harvest?.flushes);
}
export function harvestTotals(grow = {}) {
  const sum = (key) => harvestFlushes(grow).reduce((total, f) => total + Math.max(0, Number(f?.[key]) || 0), 0);
  const weight = (key) => sum(key) || Math.max(0, Number(grow[key + "Yield"]) || 0);
  return { Wet: Math.round(weight("wet") * 1000) / 1000, Dry: Math.round(weight("dry") * 1000) / 1000 };
}
export function actualHarvestDate(grow = {}) {
  return readStageDate(grow, "Harvested") || dateValue(grow.stageDates?.Harvested) || dateValue(grow.harvestedAt) ||
    dateValue(grow.harvestedDate) || dateValue(grow.harvestDate) ||
    harvestFlushes(grow).map(f => dateValue(f?.date ?? f?.createdAt ?? f?.when)).filter(Boolean).sort().at(-1) || "";
}
export function growSpecies(grow = {}, strains = []) {
  const stored = clean(grow.scientificName) || clean(grow.species);
  if (stored) return stored;
  // IDs are authoritative; only accept an unambiguous exact name match for legacy grows.
  const match = grow.strainId ? strains.find(s => s.id === grow.strainId) : (() => {
    const names = strains.filter(s => clean(s.name).toLowerCase() === clean(grow.strain).toLowerCase() && clean(grow.strain));
    return names.length === 1 ? names[0] : null;
  })();
  return clean(match?.scientificName) || clean(match?.species);
}
export function harvestTraceFromGrow(grow = {}) {
  return combineHarvestTrace([{ harvestedDate: actualHarvestDate(grow), species: growSpecies(grow) }]);
}
export function combineHarvestTrace(records = []) {
  const dates = [], species = [];
  for (const row of records.filter(Boolean)) {
    // Prefer individual source dates when present; never infer from dates of processing.
    const rawDates = arr(row.harvestDates).length ? row.harvestDates : [row.harvestedDate, row.harvestDate, row.sourceHarvestDate];
    dates.push(...rawDates.map(dateValue).filter(Boolean));
    const rawSpecies = arr(row.sourceSpecies).length ? row.sourceSpecies : [row.species, row.scientificName];
    species.push(...rawSpecies.flatMap(s => clean(s).split(/\s*;\s*|\s*,\s*/)).filter(Boolean));
  }
  const harvestDates = unique(dates).sort();
  const sourceSpecies = unique(species);
  return { harvestDates, harvestedDate: harvestDates.at(-1) || "", sourceSpecies, species: sourceSpecies.join(", ") };
}
export function traceForExistingLot(lot, grows = [], strains = []) {
  const ids = unique([...arr(lot.originGrowIds), ...arr(lot.sourceGrowIds), lot.sourceGrowId, ...arr(lot.traceability?.originGrowIds), ...arr(lot.traceability?.sourceGrowIds)]);
  const byId = new Map(grows.map(g => [g.id, g]));
  const known = ids.map(id => byId.get(id)).filter(Boolean).map(g => harvestTraceFromGrow({...g, species: growSpecies(g, strains)}));
  const stored = combineHarvestTrace([lot]);
  const recovered = combineHarvestTrace(known);
  // Historical stored multi-source snapshots remain authoritative. Legacy records
  // without snapshots get only directly linked provenance, not name guesses.
  const dates = arr(lot.harvestDates).length ? stored.harvestDates : recovered.harvestDates.length ? recovered.harvestDates : stored.harvestDates;
  const species = arr(lot.sourceSpecies).length ? stored.sourceSpecies : recovered.sourceSpecies.length ? recovered.sourceSpecies : stored.sourceSpecies;
  return { ...lot, ...combineHarvestTrace([{ harvestDates: dates, sourceSpecies: species }]) };
}
