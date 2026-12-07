// src/lib/recipeValidation.js
import { canonicalUnit, areCompatible, isWholeCountUnit, roundRecipeQuantity } from "./units.js";

const finite = value => value !== null && value !== undefined && String(value).trim() !== "" && Number.isFinite(Number(value));
const family = value => {
  const match = String(value || "").toLowerCase().match(/\b(bags?|jars?|dishes?|plates?|bottles?|vials?|tubes?|tubs?|containers?|capsules?|gummies?|boxes?)\b/);
  if (!match) return "";
  return ({dishes:"dish",boxes:"box",gummies:"gummy"})[match[0]] || match[0].replace(/s$/, "");
};
const outputCount = label => isWholeCountUnit(label) || Boolean(family(label));

export function validateRecipe(recipe, supplies) {
  const errors = [], warnings = [], rows = [];
  const yieldQty = Number(recipe.yieldQty ?? recipe.yield);
  const label = recipe.servingLabel || recipe.yieldUnit || "";
  const countOutput = outputCount(label);
  const validYield = Number.isFinite(yieldQty) && yieldQty > 0 && (!countOutput || Number.isInteger(yieldQty));
  if (!String(recipe.name || "").trim()) errors.push("Enter a recipe name.");
  if (!validYield) errors.push("Enter a positive yield; counted outputs require whole numbers.");
  if (!String(recipe.instructions || "").trim()) warnings.push("No instructions saved.");
  if (!String(label).trim()) warnings.push("No output unit specified.");
  const items = Array.isArray(recipe.items) ? recipe.items : [];
  if (!items.length) errors.push("Add at least one ingredient.");
  const index = new Map(supplies.map(s => [s.id,s]));
  const seen = new Set(), totals = new Map();
  let matchingContainers = 0, matches = 0;
  for (const item of items) {
    const id = item.supplyId || item.id;
    const supply = index.get(id);
    const name = supply?.name || item.name || id || "Unlinked ingredient";
    const unit = supply?.unit || item.unit || item.amountUnit || "";
    const amount = Number(item.amount);
    if (!finite(item.amount) || amount <= 0) { errors.push(name + ": enter a positive quantity."); continue; }
    if (isWholeCountUnit(unit) && !Number.isInteger(amount)) errors.push(name + ": physical supplies require whole quantities.");
    if (supply && item.unit && unit && !areCompatible(item.unit,unit)) errors.push(name + ": incompatible units.");
    if (!supply) warnings.push(name + ": inventory reference missing.");
    if (seen.has(id)) warnings.push(name + ": duplicate ingredient.");
    seen.add(id);
    if (!finite(supply?.cost) || Number(supply.cost)<0) warnings.push(name + ": cost missing or invalid.");
    const previous = totals.get(id);
    totals.set(id,{name,unit,amount:(previous?.amount || 0)+amount,supply});
    const outputFamily = family(label);
    if (outputFamily && isWholeCountUnit(unit) && (family(unit) === outputFamily || (!family(unit) && family(name) === outputFamily))) {
      matchingContainers += amount; matches++;
    }
    rows.push({name,unit,amount});
  }
  for (const row of totals.values()) {
    const stock = row.supply?.quantity ?? row.supply?.qty ?? row.supply?.q;
    if (finite(stock) && Number(stock)<row.amount) warnings.push(row.name + ": insufficient stock for the base batch.");
  }
  if (validYield && matches && matchingContainers !== yieldQty) warnings.push("Potential yield mismatch: " + matchingContainers + " matching physical supplies for " + yieldQty + " " + label + ". Review the quantity; shared supplies may be intentional.");
  return {errors,warnings,rows,yieldQty,label,countOutput,validYield};
}

export function previewRecipe(result,target) {
  const n = Number(target);
  if (!result.validYield || !Number.isFinite(n) || n<=0 || (result.countOutput && !Number.isInteger(n))) return [];
  return result.rows.map(row=>({...row,need:roundRecipeQuantity(row.amount*n/result.yieldQty,row.unit)}));
}
