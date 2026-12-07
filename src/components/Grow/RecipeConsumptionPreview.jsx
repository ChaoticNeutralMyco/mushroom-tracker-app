// src/components/Grow/RecipeConsumptionPreview.jsx
import React, { useEffect, useState } from "react";
import { db, auth } from "../../firebase-config";
import { collection, doc, onSnapshot } from "firebase/firestore";
import { roundRecipeQuantity } from "../../lib/units";

function norm(v) { return String(v || "").trim().toLowerCase(); }
function formatAmount(value) {
  return Number(value).toLocaleString(undefined, { maximumFractionDigits: 4 });
}

function getRecipeYield(recipe = {}) {
  const qty =
    Number(
      recipe?.yieldQty ??
      recipe?.yield ??
      recipe?.yieldAmount ??
      recipe?.yieldVolume ??
      recipe?.totalVolume ??
      recipe?.batchVolume ??
      recipe?.outputQty ??
      recipe?.batchQty ?? recipe?.portions ?? recipe?.servings
    ) || 0;
  const unit = String(
    recipe?.yieldUnit || recipe?.unit || recipe?.volumeUnit || recipe?.outputUnit || recipe?.batchUnit
  ) || "";
  return { qty, unit };
}

export default function RecipeConsumptionPreview({
  recipeId,
  batchCount = 1,
  perChildQty = null,
  perChildUnit = "",
}) {
  const [recipe, setRecipe] = useState(null);
  const [inventory, setInventory] = useState(null);
  const [nestedItems, setNestedItems] = useState(null);
  const [error, setError] = useState("");
  const uid = auth.currentUser?.uid;

  useEffect(() => {
    setRecipe(null);
    setInventory(null);
    setNestedItems(null);
    setError("");
    if (!uid || !recipeId) return;
    const fail = (err) => setError(err?.message || "Could not load inventory.");
    const stopRecipe = onSnapshot(doc(db, "users", uid, "recipes", recipeId), snap => {
      if (!snap.exists()) { setError("Recipe not found."); return; }
      setRecipe({ ...snap.data(), id: snap.id });
    }, fail);
    const stopInventory = onSnapshot(collection(db, "users", uid, "supplies"), snap => {
      setInventory(new Map(snap.docs.map(d => [d.id, d.data()])));
    }, fail);
    const stopItems = onSnapshot(collection(db, "users", uid, "recipes", recipeId, "items"), snap => {
      setNestedItems(snap.docs.map(d => ({ ...d.data(), id: d.id })));
    }, fail);
    return () => { stopRecipe(); stopInventory(); stopItems(); };
  }, [uid, recipeId]);

  const { qty: yieldQty, unit: yieldUnit } = getRecipeYield(recipe || {});
  const count = Number(batchCount) || 1;
  let scale = count;
  let scaleExplain = `× batches (${count})`;
  if (yieldQty > 0) {
    if (perChildQty != null && perChildUnit && yieldUnit && norm(perChildUnit) === norm(yieldUnit)) {
      scale = Number(perChildQty) * count / yieldQty;
      scaleExplain = `(${formatAmount(perChildQty)} ${yieldUnit} × ${count}) ÷ yield ${formatAmount(yieldQty)} ${yieldUnit}`;
    } else {
      scale = count / yieldQty;
      scaleExplain = `${count} ÷ yield ${formatAmount(yieldQty)} ${yieldUnit}`;
    }
  }
  const items = recipe?.items?.length ? recipe.items : nestedItems || [];
  const grouped = new Map();
  for (const item of items) {
    const supplyId = item.supplyId || item.id;
    const base = Number(item.amount);
    if (!supplyId || !Number.isFinite(base) || base <= 0) continue;
    const supply = inventory?.get(supplyId);
    const unit = supply?.unit || item.unit || item.amountUnit || "";
    const rawStock = supply?.quantity ?? supply?.qty ?? supply?.q;
    const stock = rawStock == null || rawStock === "" ? null : Number(rawStock);
    const existing = grouped.get(supplyId);
    // RecipeManager stores amount in stock units, not the display unit.
    const need = roundRecipeQuantity(base * scale, unit);
    grouped.set(supplyId, {
      supplyId, name: supply?.name || item.name || supplyId, unit,
      perBatch: (existing?.perBatch || 0) + base,
      need: (existing?.need || 0) + need,
      inStock: Number.isFinite(stock) ? stock : null,
      missing: !supply,
    });
  }
  const rows = Array.from(grouped.values());
  const recipeName = recipe?.name || "Recipe";
  if (!recipeId) return null;
  return (
    <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4">
      <div className="text-sm font-medium mb-2">Recipe Consumption Preview — <span className="accent-text">{recipeName}</span></div>
      <div className="text-xs opacity-75 mb-2">Scale: {scaleExplain}</div>
      {error ? (
        <div role="alert" className="text-sm text-red-500">{error}</div>
      ) : !recipe || recipe.id !== recipeId || !inventory || (!recipe.items?.length && !nestedItems) ? (
        <div role="status" className="text-xs opacity-70">Loading recipe and inventory…</div>
      ) : rows.length === 0 ? (
        <div className="text-xs opacity-70">No consumable items in this recipe.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left opacity-80">
                <th className="py-1 pr-2">Supply</th>
                <th className="py-1 pr-2">Per batch</th>
                <th className="py-1 pr-2">Total need</th>
                <th className="py-1 pr-2">In stock</th>
                <th className="py-1 pr-2">Remaining</th>
                <th className="py-1 pr-2">Short</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const stockForNeedUnit = r.inStock;
                const shortage = stockForNeedUnit === null ? null : Math.max(0, r.need - stockForNeedUnit);
                return (
                  <tr key={r.supplyId} className="border-t border-zinc-200 dark:border-zinc-800">
                    <td className="py-1 pr-2">{r.name}</td>
                    <td className="py-1 pr-2">{formatAmount(r.perBatch)} {r.unit}</td>
                    <td className="py-1 pr-2">{formatAmount(r.need)} {r.unit}</td>
                    <td className="py-1 pr-2">{r.missing ? "Missing supply" : stockForNeedUnit === null ? "Unknown" : `${formatAmount(stockForNeedUnit)} ${r.unit}`}</td>
                    <td className="py-1 pr-2">{stockForNeedUnit === null ? "—" : `${formatAmount(stockForNeedUnit - r.need)} ${r.unit}`}</td>
                    <td className={"py-1 pr-2 " + (shortage > 0 ? "text-amber-600 dark:text-amber-300" : "opacity-70")}>
                      {shortage === null ? "Unknown" : shortage > 0 ? `${formatAmount(shortage)} ${r.unit}` : "OK"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="text-[11px] mt-2 opacity-60">
        Preview only — final consumption uses the same math at create time.
      </div>
    </div>
  );
}
