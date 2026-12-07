// src/lib/growCost.mjs
import { roundRecipeQuantity } from "./units.js";
import { normalizeType } from "./growFilters.js";
// Recorded costs are historical facts, not estimates from today's supply prices.
export function recordedGrowCost(grow = {}) {
  return money(grow?.costSnapshot?.amount) ?? money(grow?.cost);
}
export function money(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
const round = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const unitKey = (v) => String(v || "").trim().toLowerCase();
export function growAllocation(grow = {}) {
  grow = grow || {};
  const type = normalizeType(grow.type || grow.growType || "").toLowerCase();
  return {
    type,
    recipeId: grow.recipeId || "",
    quantity: money(grow.amountTotal ?? (type === "bulk" ? grow.bulkVolume : grow.initialVolume)) ?? 0,
    unit: unitKey(grow.amountUnit || (type === "bulk" ? grow.bulkVolumeUnit : grow.volumeUnit) || (type === "bulk" ? "g" : "ml")),
  };
}
export function growAllocationChanged(previous, next) {
  const a = growAllocation(previous), b = growAllocation(next);
  return a.type !== b.type || a.recipeId !== b.recipeId || a.quantity !== b.quantity || a.unit !== b.unit;
}
export function quoteGrowCost(recipe, supplies, allocation = {}) {
  if (!recipe) return null;
  if (!Array.isArray(recipe.items) || !recipe.items.length) return null;
  let batchCost = 0;
  const items = [];
  for (const item of recipe.items) {
    const supply = supplies.get(item.supplyId || item.id);
    const price = money(supply?.cost);
    const amount = money(item.amount);
    if (price === null || amount === null) return null;
    batchCost += price * amount;
    items.push({ supplyId: item.supplyId || "", name: supply?.name || item.name || "", amount, unitCost: price, unit: supply?.unit || item.unit || item.amountUnit || "" });
  }
  const yieldQty = money(recipe.yieldQty ?? recipe.yield ?? recipe.yieldAmount ?? recipe.yieldVolume ?? recipe.totalVolume ?? recipe.batchVolume ?? recipe.outputQty ?? recipe.batchQty ?? recipe.portions ?? recipe.servings) ?? 0;
  const yieldUnit = unitKey(recipe.yieldUnit || recipe.unit || recipe.volumeUnit || recipe.outputUnit || recipe.batchUnit);
  const qty = money(allocation.quantity) ?? 0;
  const unit = unitKey(allocation.unit);
  const fraction = yieldQty > 0 ? ((qty > 0 && unit && unit === yieldUnit) ? qty / yieldQty : 1 / yieldQty) : 1;
  return { amount: round(items.reduce((sum,item)=>sum + roundRecipeQuantity(item.amount * fraction,item.unit)*item.unitCost,0)), recipeId: recipe.id || allocation.recipeId || "", recipeName: recipe.name || "", batchCost: round(batchCost), yieldQty, yieldUnit, quantity: qty, unit, basis: "recipe_at_allocation", items, version: 1 };
}
export function summarizeGrowCosts(grows = []) {
  let total = 0, missing = 0, recorded = 0;
  for (const grow of grows) {
    const cost = recordedGrowCost(grow);
    if (cost === null) missing++;
    else { total += cost; recorded++; }
  }
  return { total: round(total), missing, recorded };
}
