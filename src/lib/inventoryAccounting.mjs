// src/lib/inventoryAccounting.mjs
import { money } from "./growCost.mjs";
export function lockedLotUnitCost(lot = {}) {
  for (const value of [lot.package?.costPerPackage, lot.package?.totalCostPerPackage,
    lot.costs?.unitCost, lot.unitCost, lot.costPerUnit, lot.priceLockedPerUnit, lot.pricing?.unitCost]) {
    const cost = money(value);
    if (cost !== null) return cost;
  }
  const total = money(lot.costs?.batchTotalCost ?? lot.batchTotalCost ?? lot.costs?.totalCost ?? lot.totalCost ?? lot.pricing?.batchTotalCost);
  const quantity = money(lot.initialQuantity ?? lot.quantity ?? lot.count);
  return total !== null && quantity > 0 ? total / quantity : null;
}
export function movementUnitCost(move = {}, lot = {}) {
  for (const value of [move.priceOverride?.packageUnitCost, move.packageUnitCost, move.unitCost]) {
    const cost = money(value);
    if (cost !== null) return cost;
  }
  return lockedLotUnitCost(lot);
}
export function movementRevenue(move = {}) {
  return money(move.revenue) ?? money(move.totalValue) ?? ((money(move.pricePerUnit) ?? 0) * (money(move.quantity) ?? 0));
}
// Ledger is primary; all-history summaries can fill only a positive historical
// residual. Never attribute undated summary values to a filtered period.
export function outboundResidual(summary = {}, movements = []) {
  const result = {};
  const keys = { sell: "sold", sample: "sampled", donate: "donated", destroy: "destroyed", waste: "wasted" };
  const counts = {};
  let revenue = 0;
  for (const move of movements) {
    if (String(move.direction || "out").toLowerCase() !== "out") continue;
    const type = String(move.movementType || "").toLowerCase();
    const key = keys[type];
    if (!key) continue;
    counts[key] = (counts[key] || 0) + (money(move.quantity) ?? 0);
    if (key === "sold") revenue += movementRevenue(move);
  }
  for (const key of Object.values(keys)) result[key] = Math.max(0, (money(summary[key]) ?? 0) - (counts[key] || 0));
  result.revenue = result.sold > 0 ? Math.max(0, (money(summary.revenue) ?? 0) - revenue) : 0;
  return result;
}
