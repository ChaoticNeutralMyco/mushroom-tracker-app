// src/components/recipes/RecipeManager.jsx
// sop-v52-reconnect-workflow-toolkit
import React, { useEffect, useMemo, useState } from "react";
import {
  Copy,
  Trash2,
  Edit,
  PlusCircle,
  CheckCircle,
  XCircle,
  Tag,
  ChevronDown,
  ChevronRight,
  X,
  Package,
  Factory,
  Beaker,
} from "lucide-react";
import { db, auth } from "../../firebase-config";
import {
  collection,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  onSnapshot,
} from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import {
  canonicalUnit,
  roundRecipeQuantity,
  convert,
  formatAmount,
  MASS_UNITS,
  VOLUME_UNITS,
  COUNT_UNITS,
  areCompatible,
} from "../../lib/units";
import { useConfirm } from "../ui/ConfirmDialog";
import SopWorkflowToolkit from "./SopWorkflowToolkit";
import { GROW_CATEGORIES, STANDARD_GROW_FORMATS, classifyGrowRecipe, uniqueGrowFormats, fixedCategoryForFormat, resolveGrowFormat } from "../../lib/growRecipeChoices.mjs";

import { validateRecipe, previewRecipe } from "../../lib/recipeValidation.js";

function RecipeValidationPanel({ result }) {
  const [target, setTarget] = useState("1");
  const preview = previewRecipe(result, target);
  return <section className="rounded-xl border border-zinc-300 dark:border-zinc-700 p-3 space-y-2 text-sm">
    <h4 className="font-semibold">Recipe verification</h4>
    {result.errors.map((message,i)=><p key={"e"+i} className="text-red-600 dark:text-red-300">{message}</p>)}
    {result.warnings.map((message,i)=><p key={"w"+i} className="text-amber-700 dark:text-amber-300">{message}</p>)}
    {!result.errors.length && !result.warnings.length && <p className="text-emerald-600 dark:text-emerald-300">All checks passed.</p>}
    <label className="block">Preview target ({result.label || "units"}) <input type="number" min={result.countOutput ? 1 : 0.0001} step={result.countOutput ? 1 : "any"} value={target} onChange={e=>setTarget(e.target.value)} className="ml-2 border rounded p-1 w-28 bg-transparent"/></label>
    {preview.length ? <ul>{preview.map((row,i)=><li key={i}>{row.name}: {formatAmount(row.need)} {row.unit}</li>)}</ul> : <p className="opacity-70">Enter a valid yield and target to preview.</p>}
  </section>;
}

const byName = (a, b) =>
  String(a?.name || "").localeCompare(String(b?.name || ""), undefined, {
    sensitivity: "base",
  });

function GrowCategoryField({ value, onChange, format, onFormatChange, options, id }) {
  const [customMode, setCustomMode] = useState(false);
  const displayFormat = resolveGrowFormat(format, value);
  const fixed = fixedCategoryForFormat(displayFormat);
  const types = uniqueGrowFormats([...options, displayFormat]).filter(type => type !== "Bag" || type === displayFormat);
  const selected = value === "none" ? "__non_grow" : customMode ? "__custom" : displayFormat;
  function selectType(type) {
    setCustomMode(type === "__custom");
    if (type === "__non_grow") {
      onFormatChange("");
      onChange("none");
      return;
    }
    if (type === "__custom") {
      onFormatChange("");
      onChange("");
      return;
    }
    onFormatChange(type);
    onChange(fixedCategoryForFormat(type) || "");
  }
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div>
        <label htmlFor={id} className="label block text-sm font-medium mb-1">Grow type</label>
        <select id={id} className="input w-full p-2 border rounded dark:bg-zinc-800" value={selected} onChange={e => selectType(e.target.value)}>
          <option value="">Automatic (from recipe details)</option>
          {types.map(type => <option key={type} value={type}>{type}</option>)}
          <option value="__custom">Add custom grow type…</option>
          <option value="__non_grow">Not a grow recipe</option>
        </select>
        {customMode && value !== "none" && (
          <input aria-label="Custom grow type" className="input w-full p-2 border rounded mt-2 dark:bg-zinc-800" value={format} onChange={e => onFormatChange(e.target.value)} placeholder="Custom type name" maxLength={60} />
        )}
        <span className="block text-xs opacity-70 mt-1">Grain Jar and Grain Bag are spawn. Bulk, Bulk Tub and Bulk Bag are fruiting grows.</span>
      </div>
      {value !== "none" && (fixed ? (
        <div className="text-sm pt-1">
          <span className="block font-medium mb-1">Lifecycle</span>
          <span>{fixed === "Grain Jar" ? "Grain spawn (jar or bag)" : fixed === "Bulk" ? "Bulk / fruiting" : fixed}</span>
          <span className="block text-xs opacity-70 mt-1">Set automatically by the grow type.</span>
        </div>
      ) : (
        <label className="block min-w-0">
          <span className="block text-sm font-medium mb-1">Lifecycle category</span>
          <select className="input w-full p-2 border rounded dark:bg-zinc-800" value={value} onChange={e => onChange(e.target.value)}>
            <option value="">Automatic (from recipe details)</option>
            {GROW_CATEGORIES.map(category => (
              <option key={category} value={category}>{category === "Grain Jar" ? "Grain spawn (jar or bag)" : category === "Bulk" ? "Bulk / fruiting" : category}</option>
            ))}
          </select>
          <span className="block text-xs opacity-70 mt-1">Only needed if automatic detection cannot classify this type.</span>
        </label>
      ))}
    </div>
  );
}

const ALL_UNITS = [...new Set([...MASS_UNITS, ...VOLUME_UNITS, ...COUNT_UNITS])];

function normalizeRecipeTags(value) {
  const source = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[,\n]/)
      : [];

  return Array.from(
    new Set(
      source
        .flatMap((item) => String(item ?? "").split(/[,\n]/))
        .map((item) => item.trim())
        .filter(Boolean)
    )
  );
}

function money(value) {
  const n = Number(value) || 0;
  return n.toLocaleString(undefined, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function numberOrZero(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function RecipeSummaryCard({ icon: Icon, label, value, hint }) {
  return (
    <div className="rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-3">
      <div className="flex items-center gap-2 text-xs uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
        <Icon size={14} />
        <span>{label}</span>
      </div>
      <div className="mt-2 text-lg font-semibold">{value}</div>
      {hint ? (
        <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{hint}</div>
      ) : null}
    </div>
  );
}

export default function RecipeManager({
  onStartGrowFromTemplate,
  canUseSopWorkflows = true,
  canGenerateSopTasks = true,
  onSubscriptionFeatureBlocked = () => false,
}) {
  const [supplies, setSupplies] = useState([]);
  const [recipes, setRecipes] = useState([]);
  const growFormatOptions = useMemo(() => uniqueGrowFormats([...STANDARD_GROW_FORMATS, "Slant", ...recipes.map(recipe => resolveGrowFormat(recipe.growFormat, classifyGrowRecipe(recipe).category))]).filter(type => type !== "Bag"), [recipes]);
  const [selected, setSelected] = useState([]);
  const [batchEdit, setBatchEdit] = useState({ appendName: "", addTags: "" });

  const [showCreate, setShowCreate] = useState(false);
  const [newRecipeName, setNewRecipeName] = useState("");
  const [newRecipeTags, setNewRecipeTags] = useState("");
  const [newGrowCategory, setNewGrowCategory] = useState("");
  const [newGrowFormat, setNewGrowFormat] = useState("");
  const [newRecipeItems, setNewRecipeItems] = useState([]);
  const [newRecipeInstructions, setNewRecipeInstructions] = useState("");
  const [newRecipeYield, setNewRecipeYield] = useState(0);
  const [newRecipeYieldDraft, setNewRecipeYieldDraft] = useState("0");
  const [newRecipeYieldFocused, setNewRecipeYieldFocused] = useState(false);
  const [newRecipeServingLabel, setNewRecipeServingLabel] = useState("");
  const [selectedSupplyId, setSelectedSupplyId] = useState("");
  const [selectedAmount, setSelectedAmount] = useState("");
  const [selectedUnit, setSelectedUnit] = useState("");
  const [newRecipeTemplateMeta, setNewRecipeTemplateMeta] = useState(null);

  const [editingId, setEditingId] = useState(null);
  const [editData, setEditData] = useState({
    name: "",
    tags: "",
    items: [],
    instructions: "",
    yield: 1,
    servingLabel: "",
    growCategory: "",
    growFormat: "",
  });
  const [editYieldDraft, setEditYieldDraft] = useState("0");
  const [editYieldFocused, setEditYieldFocused] = useState(false);

  const [expandedId, setExpandedId] = useState(null);
  const [servings, setServings] = useState(1);

  const [startGrow, setStartGrow] = useState({
    show: false,
    recipe: null,
    targetServings: 1,
  });

  const confirm = useConfirm();
  const [showValidationReport, setShowValidationReport] = useState(false);
  const createValidation = validateRecipe({name:newRecipeName,items:newRecipeItems,yield:newRecipeYieldFocused ? newRecipeYieldDraft : newRecipeYield,servingLabel:newRecipeServingLabel,instructions:newRecipeInstructions},supplies);
  const editValidation = validateRecipe({...editData,yield:editYieldFocused ? editYieldDraft : editData.yield},supplies);
  const report = showValidationReport ? recipes.map(recipe=>({recipe,result:validateRecipe(recipe,supplies)})) : [];
  const approveValidation = async result => !result.errors.length && (!result.warnings.length || await confirm("Recipe warnings:\n"+result.warnings.join("\n")+"\nSave anyway?"));


  useEffect(() => {
    if (!editYieldFocused) {
      setEditYieldDraft(String(editData?.yield ?? 0));
    }
  }, [editData, editYieldFocused]);

  useEffect(() => {
    let unsubs = [];

    const unsubAuth = onAuthStateChanged(auth, (u) => {
      unsubs.forEach((fn) => fn && fn());
      unsubs = [];

      if (!u) {
        setSupplies([]);
        setRecipes([]);
        return;
      }

      const supRef = collection(db, "users", u.uid, "supplies");
      const recRef = collection(db, "users", u.uid, "recipes");

      const unsub1 = onSnapshot(supRef, (snap) => {
        setSupplies(snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort(byName));
      });

      const unsub2 = onSnapshot(recRef, (snap) => {
        setRecipes(snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort(byName));
      });

      unsubs.push(unsub1, unsub2);
    });

    return () => {
      unsubAuth();
      unsubs.forEach((fn) => fn && fn());
    };
  }, []);

  const supplyById = (id) => supplies.find((s) => s.id === id) || null;

  const isReusable = (s) =>
    s &&
    (String(s.type || "").toLowerCase() === "container" ||
      String(s.type || "").toLowerCase() === "tool") &&
    canonicalUnit(s.unit || "") === "count";

  const costForItems = (items) =>
    (items || []).reduce((sum, item) => {
      const s = supplyById(item.supplyId);
      if (!s) return sum;
      const normalized = Number(item.amount || 0);
      return sum + Number(s.cost || 0) * normalized;
    }, 0);

  const costPerServing = (recipe) => {
    const baseYield = Number(recipe.yield) > 0 ? Number(recipe.yield) : 1;
    if (!baseYield) return 0;

    const consumableCost = (recipe.items || []).reduce((sum, item) => {
      const s = supplyById(item.supplyId);
      if (!s || isReusable(s)) return sum;
      return sum + Number(s.cost || 0) * Number(item.amount || 0);
    }, 0);

    return consumableCost / baseYield;
  };

  const reusableItemCount = (recipe) =>
    (recipe?.items || []).reduce((sum, item) => {
      const s = supplyById(item.supplyId);
      return sum + (isReusable(s) ? 1 : 0);
    }, 0);

  const computeConsumption = (recipe, targetServings) => {
    const baseYield = Number(recipe.yield) > 0 ? Number(recipe.yield) : 1;
    const factor =
      (Number(targetServings) > 0 ? Number(targetServings) : baseYield) / baseYield;

    return (recipe.items || [])
      .map((it) => {
        const s = supplyById(it.supplyId);
        if (!s) return null;

        const stockUnit = canonicalUnit(s.unit || "");
        const need = roundRecipeQuantity(Number(it.amount || 0) * factor, stockUnit);

        const onHandRaw = Number(s.quantity ?? s.qty ?? s.q ?? 0);

        return {
          supplyId: s.id,
          name: s.name,
          unit: s.unit || "",
          need,
          onHand: Number.isFinite(onHandRaw) ? onHandRaw : 0,
          reusable: isReusable(s),
          unitCost: Number(s.cost || 0) || 0,
        };
      })
      .filter(Boolean);
  };

  const recipeStats = useMemo(() => {
    const totalRecipes = recipes.length;
    const totalItems = recipes.reduce(
      (sum, recipe) => sum + (Array.isArray(recipe.items) ? recipe.items.length : 0),
      0
    );
    const avgItems = totalRecipes > 0 ? totalItems / totalRecipes : 0;
    const recipesWithInstructions = recipes.filter((recipe) =>
      String(recipe.instructions || "").trim()
    ).length;

    return {
      totalRecipes,
      avgItems,
      recipesWithInstructions,
    };
  }, [recipes]);

  const resetCreateForm = () => {
    setNewRecipeName("");
    setNewRecipeTags("");
    setNewGrowCategory("");
    setNewGrowFormat("");
    setNewRecipeItems([]);
    setNewRecipeInstructions("");
    setNewRecipeYield(0);
    setNewRecipeYieldDraft("0");
    setNewRecipeYieldFocused(false);
    setNewRecipeServingLabel("");
    setSelectedSupplyId("");
    setSelectedAmount("");
    setSelectedUnit("");
    setNewRecipeTemplateMeta(null);
  };

  const useWorkflowTemplateInNewRecipe = (template) => {
    if (!template) return;

    const nextYield = Number(template.yield) > 0 ? Number(template.yield) : 1;

    setNewRecipeName(template.recipeName || template.title || "");
    setNewRecipeTags(normalizeRecipeTags(template.tags).join(", "));
    const classification = classifyGrowRecipe({ ...template, name: template.recipeName || template.title });
    setNewGrowCategory(classification.eligible ? classification.category || "" : "none");
    setNewGrowFormat("");
    setNewRecipeItems([]);
    setNewRecipeInstructions(template.instructions || "");
    setNewRecipeYield(nextYield);
    setNewRecipeYieldDraft(String(nextYield));
    setNewRecipeYieldFocused(false);
    setNewRecipeServingLabel(template.servingLabel || "");
    setSelectedSupplyId("");
    setSelectedAmount("");
    setSelectedUnit("");
    setNewRecipeTemplateMeta({
      id: template.id || "",
      title: template.title || template.recipeName || "Workflow SOP",
      category: template.category || "",
      recipeScope: template.recipeScope || "production",
    });
    setShowCreate(true);
  };

  const addItemToRecipe = () => {
    const amountEntered = parseFloat(selectedAmount);
    if (!selectedSupplyId || !Number.isFinite(amountEntered) || amountEntered <= 0) return;

    const s = supplyById(selectedSupplyId);
    if (!s) return;

    const unitEntered = canonicalUnit(selectedUnit || s.unit || "");
    const stockUnit = canonicalUnit(s.unit || "");

    if (!areCompatible(unitEntered, stockUnit)) return;
    const normalized = areCompatible(unitEntered, stockUnit)
      ? convert(amountEntered, unitEntered, stockUnit)
      : amountEntered;

    const newIt = {
      supplyId: selectedSupplyId,
      amount: Number(normalized) || 0,
      unit: unitEntered || stockUnit,
      amountDisplay: amountEntered,
    };

    setNewRecipeItems((prev) => [...prev, newIt]);
    setSelectedSupplyId("");
    setSelectedAmount("");
    setSelectedUnit("");
  };

  const createRecipe = async () => {
    const user = auth.currentUser;
    if (!user || !(await approveValidation(createValidation))) return;

    const tags = newRecipeTags
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);

    await addDoc(collection(db, "users", user.uid, "recipes"), {
      name: newRecipeName.trim(),
      tags,
      items: newRecipeItems,
      instructions: newRecipeInstructions || "",
      yield: createValidation.yieldQty,
      servingLabel: (newRecipeServingLabel || "").trim(),
      growCategory: newGrowCategory === "none" ? "none" : fixedCategoryForFormat(newGrowFormat) || newGrowCategory,
      growFormat: resolveGrowFormat(newGrowFormat, newGrowCategory),
      createdAt: new Date().toISOString(),
      ...(newRecipeTemplateMeta?.id
        ? {
            source: "sop-template",
            workflowTemplateId: newRecipeTemplateMeta.id,
            workflowTemplateTitle: newRecipeTemplateMeta.title,
            category: newRecipeTemplateMeta.category,
            recipeScope: newRecipeTemplateMeta.recipeScope,
          }
        : {}),
    });

    resetCreateForm();
    setShowCreate(false);
  };

  const deleteRecipe = async (id) => {
    const user = auth.currentUser;
    if (!user) return;

    const recipe = recipes.find((r) => r.id === id);
    const ok = await confirm(`Delete "${recipe?.name || "this recipe"}"?`);
    if (!ok) return;

    await deleteDoc(doc(db, "users", user.uid, "recipes", id));
    setSelected((prev) => prev.filter((rid) => rid !== id));
  };

  const cloneRecipe = async (recipe) => {
    const user = auth.currentUser;
    if (!user) return;

    const clone = {
      ...recipe,
      name: `${recipe.name} (Copy)`,
      createdAt: new Date().toISOString(),
    };
    delete clone.id;

    await addDoc(collection(db, "users", user.uid, "recipes"), clone);
  };

  const startEditing = (recipe) => {
    setEditingId(recipe.id);
    setEditData({
      name: recipe.name,
      tags: normalizeRecipeTags(recipe.tags).join(", "),
      items: [...(recipe.items || [])],
      instructions: recipe.instructions || "",
      yield: recipe.yield || 1,
      servingLabel: recipe.servingLabel || "",
      growCategory: recipe.growCategory || "",
      growFormat: resolveGrowFormat(recipe.growFormat, classifyGrowRecipe(recipe).category),
    });
  };

  const updateEditItem = (supplyId, amountDisplay, unitDisplay) => {
    const s = supplyById(supplyId);
    if (!s) return;

    const stockUnit = canonicalUnit(s.unit || "");
    const unit = canonicalUnit(unitDisplay || stockUnit);

    const normalized = areCompatible(unit, stockUnit)
      ? convert(Number(amountDisplay || 0), unit, stockUnit)
      : Number(amountDisplay || 0);

    const idx = editData.items.findIndex((i) => i.supplyId === supplyId);
    const nextItem = {
      supplyId,
      amount: Number(normalized) || 0,
      unit,
      amountDisplay: Number(amountDisplay || 0),
    };

    let items;
    if (idx >= 0) {
      items = [...editData.items];
      items[idx] = nextItem;
    } else {
      items = [...editData.items, nextItem];
    }

    setEditData({ ...editData, items: Number(amountDisplay) === 0 ? items.filter(i=>i.supplyId !== supplyId) : items });
  };

  const saveEdit = async () => {
    const user = auth.currentUser;
    if (!user || !editingId || !(await approveValidation(editValidation))) return;

    const tags = editData.tags
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);

    await updateDoc(doc(db, "users", user.uid, "recipes", editingId), {
      name: editData.name.trim(),
      tags,
      items: editData.items.filter(i=>Number(i.amount)>0),
      instructions: editData.instructions || "",
      yield: editValidation.yieldQty,
      servingLabel: (editData.servingLabel || "").trim(),
      growCategory: editData.growCategory === "none" ? "none" : fixedCategoryForFormat(editData.growFormat) || editData.growCategory || "",
      growFormat: resolveGrowFormat(editData.growFormat, editData.growCategory),
      updatedAt: new Date().toISOString(),
    });

    setEditingId(null);
  };

  const handleBatchDelete = async () => {
    if (!selected.length) return;
    const ok = await confirm(`Delete ${selected.length} selected recipes?`);
    if (!ok) return;

    await Promise.all(selected.map((id) => deleteDoc(doc(db, "users", auth.currentUser.uid, "recipes", id))));
    setSelected([]);
  };

  const handleBatchEdit = async () => {
    const user = auth.currentUser;
    if (!user) return;

    const tagList = batchEdit.addTags
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);

    await Promise.all(
      selected.map(async (id) => {
        const recipe = recipes.find((r) => r.id === id);
        if (!recipe) return;

        const updatedName = batchEdit.appendName
          ? `${recipe.name}${batchEdit.appendName}`
          : recipe.name;

        const updatedTags = Array.from(new Set([...normalizeRecipeTags(recipe.tags), ...tagList]));

        await updateDoc(doc(db, "users", user.uid, "recipes", id), {
          name: updatedName,
          tags: updatedTags,
        });
      })
    );

    setBatchEdit({ appendName: "", addTags: "" });
    setSelected([]);
  };

  const renderScaledTable = (recipe) => {
    const baseYield = Number(recipe.yield) > 0 ? Number(recipe.yield) : 1;
    const targetServings = Number(servings) > 0 ? Number(servings) : baseYield;
    const factor = targetServings / baseYield;

    const label = (recipe.servingLabel || "").trim();
    const labelText =
      targetServings === 1 ? label || "serving" : label ? label : "servings";

    const rows = computeConsumption(recipe, targetServings);

    return (
      <table className="w-full text-sm border border-zinc-200 dark:border-zinc-700">
        <thead className="bg-zinc-100 dark:bg-zinc-800">
          <tr>
            <th className="p-2 text-left">Item</th>
            <th className="p-2 text-left">
              Amount for {formatAmount(targetServings)} {labelText}
            </th>
            <th className="p-2 text-left">Stock Unit</th>
            <th className="p-2 text-left">On hand</th>
            <th className="p-2 text-left">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const unitCanonical = canonicalUnit(r.unit);
            const status = r.reusable
              ? "reusable"
              : r.onHand >= r.need
                ? "ok"
                : r.onHand > 0
                  ? "low"
                  : "out";

            const statusChip =
              status === "reusable" ? (
                <span className="px-2 py-0.5 rounded bg-violet-600/20 text-violet-400">
                  ♻ reusable
                </span>
              ) : status === "ok" ? (
                <span className="px-2 py-0.5 rounded bg-emerald-600/20 text-emerald-400">
                  in stock
                </span>
              ) : status === "low" ? (
                <span className="px-2 py-0.5 rounded bg-yellow-600/20 text-yellow-300">
                  short
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded bg-red-600/20 text-red-300">
                  out
                </span>
              );

            const shownNeed =
              unitCanonical === "count"
                ? `${r.need} ${r.unit}`
                : `${formatAmount(r.need)} ${r.unit}`;

            const shownOnHand =
              unitCanonical === "count"
                ? Math.floor(Number(r.onHand || 0))
                : formatAmount(Number(r.onHand || 0));

            return (
              <tr
                key={r.supplyId}
                className="border-t border-zinc-200 dark:border-zinc-700"
              >
                <td className="p-2">{r.name}</td>
                <td className="p-2">{shownNeed}</td>
                <td className="p-2">{r.unit}</td>
                <td className="p-2">{shownOnHand}</td>
                <td className="p-2">{statusChip}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot className="bg-zinc-50 dark:bg-zinc-900/60 border-t border-zinc-200 dark:border-zinc-700">
          <tr>
            <td className="p-2 font-medium" colSpan={5}>
              Scale factor: {formatAmount(factor)}× the base recipe
            </td>
          </tr>
        </tfoot>
      </table>
    );
  };

  return (
    <div className="p-4 max-w-6xl mx-auto space-y-6 text-gray-900 dark:text-white">
      <div className="bg-white dark:bg-zinc-900 p-4 md:p-5 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold">📖 Recipes</h2>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-3xl mt-1">
              Recipes act as BOM-style supply sets for both cultivation and post-processing.
              The Production tab can scale these recipes to a target output count and roll the
              matching COG cost into finished batch costing for capsules, gummies, tinctures,
              and chocolates.
            </p>
          </div>

          <button
            onClick={() => {
              resetCreateForm();
              setShowCreate(true);
            }}
            className="btn btn-accent whitespace-nowrap"
          >
            <PlusCircle size={16} />
            New Recipe
          </button>
        </div>

        <button type="button" className="btn" onClick={()=>setShowValidationReport(v=>!v)}>{showValidationReport ? "Close validation report" : "Validate All Recipes"}</button>
        {showValidationReport && <section className="rounded-xl border p-3 space-y-2"><h3 className="font-semibold">Recipe validation report — read only</h3><p>{report.filter(r=>r.result.errors.length || r.result.warnings.length).length} of {report.length} recipes need review.</p>{report.map(({recipe,result})=><details key={recipe.id}><summary>{recipe.name} — {result.errors.length} errors, {result.warnings.length} warnings</summary>{[...result.errors,...result.warnings].map((m,i)=><p key={i} className="text-sm ml-3">{m}</p>)}</details>)}</section>}
        <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-4 gap-3">
          <RecipeSummaryCard
            icon={Package}
            label="Total recipes"
            value={String(recipeStats.totalRecipes)}
            hint="Saved batch formulas"
          />
          <RecipeSummaryCard
            icon={Beaker}
            label="Avg ingredients"
            value={formatAmount(recipeStats.avgItems)}
            hint="Average items per recipe"
          />
          <RecipeSummaryCard
            icon={Factory}
            label="Production ready"
            value={String(recipeStats.totalRecipes)}
            hint="Available to Post Processing"
          />
          <RecipeSummaryCard
            icon={Tag}
            label="With instructions"
            value={String(recipeStats.recipesWithInstructions)}
            hint="Have written steps"
          />
        </div>
      </div>

      <SopWorkflowToolkit
        recipes={recipes}
        supplies={supplies}
        onUseTemplate={useWorkflowTemplateInNewRecipe}
        onStartGrowFromTemplate={onStartGrowFromTemplate}
        canUseSopWorkflows={canUseSopWorkflows}
        canGenerateSopTasks={canGenerateSopTasks}
        onSubscriptionFeatureBlocked={onSubscriptionFeatureBlocked}
      />

      {selected.length > 0 && (
        <div className="bg-yellow-100 dark:bg-yellow-800 text-yellow-900 dark:text-yellow-100 p-3 rounded flex flex-col md:flex-row items-center justify-between gap-2">
          <div className="text-sm">
            {selected.length} selected
            <button
              className="ml-2 accent-text hover:underline"
              onClick={() => setSelected(recipes.map((r) => r.id))}
            >
              Select All
            </button>
            <button
              className="ml-2 text-red-500 hover:underline"
              onClick={() => setSelected([])}
            >
              Clear
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={batchEdit.appendName}
              onChange={(e) =>
                setBatchEdit({ ...batchEdit, appendName: e.target.value })
              }
              placeholder="Append name"
              className="p-1 border rounded dark:bg-zinc-800"
            />
            <input
              type="text"
              value={batchEdit.addTags}
              onChange={(e) =>
                setBatchEdit({ ...batchEdit, addTags: e.target.value })
              }
              placeholder="Add tags"
              className="p-1 border rounded dark:bg-zinc-800"
            />
            <button
              onClick={handleBatchEdit}
              className="chip chip--active !px-3 !py-1"
            >
              <CheckCircle size={16} /> Apply
            </button>
            <button
              onClick={handleBatchDelete}
              className="btn btn-danger !px-3"
            >
              <Trash2 size={16} /> Delete
            </button>
          </div>
        </div>
      )}

      <div className="space-y-3">
        {recipes.map((recipe) => {
          const recipeTags = normalizeRecipeTags(recipe.tags);
          const isSelected = selected.includes(recipe.id);
          const isEditing = editingId === recipe.id;
          const total = costForItems(recipe.items || []);
          const expanded = expandedId === recipe.id;
          const baseYield = Number(recipe.yield) > 0 ? Number(recipe.yield) : 1;
          const servingLabel = (recipe.servingLabel || "").trim();
          const perServing = costPerServing(recipe);
          const reusables = reusableItemCount(recipe);

          return (
            <div
              key={recipe.id}
              className="p-3 bg-gray-100 dark:bg-zinc-800 rounded shadow"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex gap-3 w-full">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() =>
                      setSelected((prev) =>
                        isSelected
                          ? prev.filter((id) => id !== recipe.id)
                          : [...prev, recipe.id]
                      )
                    }
                    className="mt-1"
                  />

                  <div className="flex-1">
                    <button
                      onClick={() => {
                        const willExpand = expanded ? null : recipe.id;
                        setExpandedId(willExpand);
                        if (!expanded) setServings(baseYield);
                      }}
                      className="flex items-center gap-2 flex-wrap"
                    >
                      {expanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                      <h3 className="text-base font-semibold">{recipe.name}</h3>
                      <span className="text-xs opacity-70">
                        Total Cost: {money(total)}
                      </span>
                      <span
                        className="ml-2 text-xs px-2 py-0.5 rounded-full bg-emerald-600/20 text-emerald-300"
                        title="Consumables cost per serving or per output unit based on recipe yield"
                      >
                        {money(perServing)} / unit
                      </span>
                      {reusables > 0 ? (
                        <span
                          className="text-xs px-2 py-0.5 rounded-full bg-violet-600/20 text-violet-300"
                          title="Reusable items are excluded from per-unit cost"
                        >
                          {reusables} reusable
                        </span>
                      ) : null}
                    </button>

                    {!isEditing && recipeTags.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 mt-1">
                        <Tag size={14} className="opacity-70" />
                        {recipeTags.map((t) => (
                          <span
                            key={t}
                            className="text-xs px-2 py-0.5 rounded bg-zinc-200 dark:bg-zinc-700"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    )}

                    {expanded && !isEditing && (
                      <div className="mt-3 space-y-4">
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
                          <RecipeSummaryCard
                            icon={Package}
                            label="Base yield"
                            value={`${formatAmount(baseYield)} ${
                              servingLabel || (baseYield === 1 ? "unit" : "units")
                            }`}
                            hint="Stored recipe yield"
                          />
                          <RecipeSummaryCard
                            icon={Beaker}
                            label="Batch total"
                            value={money(total)}
                            hint="All items included"
                          />
                          <RecipeSummaryCard
                            icon={Factory}
                            label="Production unit cost"
                            value={money(perServing)}
                            hint="Consumables only"
                          />
                          <RecipeSummaryCard
                            icon={Tag}
                            label="Ingredients"
                            value={String((recipe.items || []).length)}
                            hint="Total recipe items"
                          />
                          <RecipeSummaryCard
                            icon={Package}
                            label="Reusable items"
                            value={String(reusables)}
                            hint="Excluded from per-unit cost"
                          />
                        </div>

                        <div className="rounded-xl border border-blue-200 dark:border-blue-900/50 bg-blue-50 dark:bg-blue-950/20 p-3 text-sm text-blue-900 dark:text-blue-100">
                          <div className="font-medium">Post Processing note</div>
                          <div className="mt-1">
                            This recipe can be selected in the Production tab. The batch there will
                            scale this recipe to the target output count and add the matching supply
                            cost into finished batch costing.
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 mb-2">
                          <span className="text-sm opacity-70">
                            Base yield: {baseYield}{" "}
                            {servingLabel ? servingLabel : baseYield === 1 ? "unit" : "units"}
                          </span>
                          <span className="text-sm opacity-70 ml-2">
                            Target output{servingLabel ? ` (${servingLabel})` : ""}:
                          </span>
                          <input
                            type="number"
                            min="1"
                            step="1"
                            className="w-24 rounded border dark:bg-gray-700 p-1 text-sm"
                            value={servings}
                            onChange={(e) =>
                              setServings(Math.max(1, Math.floor(Number(e.target.value))))
                            }
                          />

                          <button
                            className="chip chip--active !px-3 !py-1 text-sm"
                            title="Check stock and start a grow with this recipe"
                            onClick={() =>
                              setStartGrow({
                                show: true,
                                recipe,
                                targetServings: Math.max(1, Number(servings) || 1),
                              })
                            }
                          >
                            Start Grow
                          </button>
                        </div>

                        {renderScaledTable(recipe)}

                        <div>
                          <h4 className="text-sm font-medium mt-4 mb-1">
                            Recipe Steps / Instructions
                          </h4>
                          <div className="w-full max-h-64 overflow-y-auto rounded border dark:bg-gray-700/60 bg-white/80 dark:border-gray-700 p-2 text-sm whitespace-pre-wrap">
                            {recipe.instructions && recipe.instructions.trim() ? (
                              recipe.instructions
                            ) : (
                              <span className="italic opacity-60">
                                No steps added yet. Click the edit button for this recipe to add
                                step-by-step instructions.
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {isEditing && (
                      <div className="space-y-3 mt-2">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            value={editData.name}
                            onChange={(e) =>
                              setEditData({
                                ...editData,
                                name: e.target.value,
                              })
                            }
                            className="p-1 border rounded w-full dark:bg-gray-700"
                            placeholder="Recipe name"
                          />
                          <input
                            value={editData.tags}
                            onChange={(e) =>
                              setEditData({
                                ...editData,
                                tags: e.target.value,
                              })
                            }
                            className="p-1 border rounded w-full dark:bg-gray-700"
                            placeholder="Tags"
                          />
                          <div className="sm:col-span-2">
                            <GrowCategoryField id="edit-grow-format-options" options={growFormatOptions} value={editData.growCategory} onChange={growCategory => setEditData(prev => ({ ...prev, growCategory }))} format={editData.growFormat} onFormatChange={growFormat => setEditData(prev => ({ ...prev, growFormat }))} />
                          </div>
                          <input
                            type="text"
                            value={editData.servingLabel}
                            onChange={(e) =>
                              setEditData({
                                ...editData,
                                servingLabel: e.target.value,
                              })
                            }
                            className="p-1 border rounded w-full dark:bg-gray-700"
                            placeholder='Serving label (e.g., "agar dishes", "jars", "tubs")'
                            title="What the servings represent"
                          />
                          <input
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="0.01"
                            placeholder="0"
                            value={
                              editYieldFocused
                                ? editYieldDraft
                                : String(editData?.yield ?? 0)
                            }
                            onFocus={() => {
                              setEditYieldFocused(true);
                              const n = Number(editData?.yield ?? 0);
                              setEditYieldDraft(
                                !Number.isFinite(n) || n === 0
                                  ? ""
                                  : String(editData?.yield ?? 0)
                              );
                            }}
                            onChange={(e) => setEditYieldDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.currentTarget.blur();
                              }
                            }}
                            onBlur={() => {
                              const n = parseFloat(editYieldDraft);
                              setEditData({
                                ...editData,
                                yield: Number.isFinite(n) ? n : 0,
                              });
                              setEditYieldFocused(false);
                            }}
                            className="p-1 border rounded w-full dark:bg-gray-700"
                            aria-label="Recipe yield (servings)"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                          {supplies.map((s) => {
                            const it =
                              editData.items.find((x) => x.supplyId === s.id) || {
                                supplyId: s.id,
                                amount: 0,
                                unit: s.unit,
                                amountDisplay: 0,
                              };

                            const unit = it.unit || s.unit;

                            const baseVal =
                              it.amountDisplay != null
                                ? Number(it.amountDisplay)
                                : Number(convert(Number(it.amount || 0), s.unit, unit));

                            const disp = Number.isFinite(baseVal) ? baseVal : 0;

                            const showHint =
                              canonicalUnit(unit) !== canonicalUnit(s.unit || "");

                            const hintVal = showHint
                              ? convert(disp, unit, s.unit || "")
                              : null;

                            return (
                              <div key={s.id} className="flex flex-col gap-1 text-sm">
                                <div className="flex items-center gap-2">
                                  <span className="w-36 truncate">
                                    {s.name} ({s.unit})
                                  </span>
                                  <input
                                    type="number"
                                    value={disp}
                                    onChange={(e) =>
                                      updateEditItem(s.id, e.target.value, unit)
                                    }
                                    className="p-1 border rounded w-24 dark:bg-gray-700"
                                  />
                                  <select
                                    value={unit}
                                    onChange={(e) =>
                                      updateEditItem(s.id, disp, e.target.value)
                                    }
                                    className="p-1 border rounded w-24 dark:bg-gray-700"
                                  >
                                    {ALL_UNITS.map((u) => (
                                      <option key={u} value={u}>
                                        {u}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                {showHint && (
                                  <div className="text-xs opacity-70 ml-36">
                                    ≈ {formatAmount(hintVal)} {s.unit} (stock unit)
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        <div className="mt-1">
                          <h4 className="text-sm font-medium mb-1">
                            Recipe Steps / Instructions
                          </h4>
                          <textarea
                            value={editData.instructions}
                            onChange={(e) =>
                              setEditData({
                                ...editData,
                                instructions: e.target.value,
                              })
                            }
                            className="w-full min-h-[140px] rounded border dark:bg-gray-700 p-2 text-sm"
                            placeholder="Write step-by-step instructions…"
                          />
                        </div>

                        <RecipeValidationPanel result={editValidation}/>
                        <div className="flex gap-2 mt-1">
                          <button
                            onClick={saveEdit}
                            disabled={editValidation.errors.length > 0}
                            className="chip chip--active !px-3 !py-1"
                          >
                            <CheckCircle size={16} /> Save
                          </button>
                          <button
                            onClick={() => setEditingId(null)}
                            className="bg-gray-500 text-white px-3 py-1 rounded flex items-center gap-1"
                          >
                            <XCircle size={16} /> Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {!isEditing && (
                  <div className="flex flex-col items-end gap-1">
                    <button onClick={() => startEditing(recipe)} title="Edit">
                      <Edit size={18} className="accent-text hover:opacity-80" />
                    </button>
                    <button onClick={() => cloneRecipe(recipe)} title="Clone">
                      <Copy size={18} className="text-purple-500 hover:text-purple-700" />
                    </button>
                    <button onClick={() => deleteRecipe(recipe.id)} title="Delete">
                      <Trash2 size={18} className="text-red-500 hover:text-red-700" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          role="dialog"
          aria-modal="true"
        >
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setShowCreate(false)}
          />
          <div className="relative bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-xl w-full max-w-5xl max-h-[90vh] overflow-y-auto p-4 md:p-6">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-semibold">New Recipe</h3>
              <button
                onClick={() => setShowCreate(false)}
                className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            {newRecipeTemplateMeta?.id ? (
              <div className="mb-3 rounded-xl border border-violet-200 dark:border-violet-900/60 bg-violet-50 dark:bg-violet-950/20 p-3 text-sm">
                Starting from <strong>{newRecipeTemplateMeta.title}</strong>. Add the real supplies
                used by this recipe before saving.
              </div>
            ) : null}

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-3">
              <input
                value={newRecipeName}
                onChange={(e) => setNewRecipeName(e.target.value)}
                placeholder="Recipe name"
                className="p-2 border rounded dark:bg-zinc-800"
              />
              <input
                value={newRecipeTags}
                onChange={(e) => setNewRecipeTags(e.target.value)}
                placeholder="Tags (comma-separated)"
                className="p-2 border rounded dark:bg-zinc-800"
              />
              <div className="md:col-span-2">
                <GrowCategoryField id="new-grow-format-options" options={growFormatOptions} value={newGrowCategory} onChange={setNewGrowCategory} format={newGrowFormat} onFormatChange={setNewGrowFormat} />
              </div>
              <input
                type="text"
                value={newRecipeServingLabel}
                onChange={(e) => setNewRecipeServingLabel(e.target.value)}
                className="p-2 border rounded dark:bg-zinc-800 md:col-span-2"
                placeholder='Serving label (e.g., "agar dishes", "jars", "tubs", "capsules", "bottles")'
                title="What the servings represent"
              />
              <input
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                placeholder="0"
                value={
                  newRecipeYieldFocused
                    ? newRecipeYieldDraft
                    : String(newRecipeYield ?? 0)
                }
                onFocus={() => {
                  setNewRecipeYieldFocused(true);
                  const n = Number(newRecipeYield);
                  setNewRecipeYieldDraft(
                    !Number.isFinite(n) || n === 0 ? "" : String(newRecipeYield)
                  );
                }}
                onChange={(e) => setNewRecipeYieldDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.currentTarget.blur();
                  }
                }}
                onBlur={() => {
                  const n = parseFloat(newRecipeYieldDraft);
                  setNewRecipeYield(Number.isFinite(n) ? n : 0);
                  setNewRecipeYieldFocused(false);
                }}
                className="p-2 border rounded dark:bg-zinc-800"
                title="How many units the base recipe makes"
                aria-label="Recipe yield"
              />
            </div>

            <div className="rounded-xl border border-blue-200 dark:border-blue-900/50 bg-blue-50 dark:bg-blue-950/20 p-3 text-sm text-blue-900 dark:text-blue-100 mb-3">
              Set yield and serving label to match the real output for the batch.
              Example: yield 100 and serving label capsules, or yield 24 and serving label gummies.
              The Production tab uses this when scaling recipe cost into finished goods.
            </div>

            <div className="flex gap-2 mb-2">
              <select
                value={selectedSupplyId}
                onChange={(e) => {
                  setSelectedSupplyId(e.target.value);
                  const s = supplies.find((x) => x.id === e.target.value);
                  setSelectedUnit(s?.unit || "");
                }}
                className="p-2 border rounded dark:bg-zinc-800 flex-1"
              >
                <option value="">Select supply</option>
                {supplies.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.unit})
                  </option>
                ))}
              </select>

              <div className="flex-1">
                <div className="flex gap-2">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={selectedAmount}
                    onChange={(e) => setSelectedAmount(e.target.value)}
                    placeholder="Amt"
                    className="p-2 border rounded w-24 dark:bg-zinc-800"
                  />
                  <select
                    value={selectedUnit}
                    onChange={(e) => setSelectedUnit(e.target.value)}
                    className="p-2 border rounded w-28 dark:bg-zinc-800"
                  >
                    <option value="">unit</option>
                    {ALL_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={addItemToRecipe}
                    className="chip chip--active !px-3 !py-1"
                    title="Add item"
                  >
                    <PlusCircle size={16} /> Add
                  </button>
                </div>

                {(() => {
                  const s = supplies.find((x) => x.id === selectedSupplyId);
                  if (!s || !selectedAmount || !selectedUnit) return null;
                  const from = canonicalUnit(selectedUnit);
                  const to = canonicalUnit(s.unit || "");
                  if (from && to && from !== to && areCompatible(from, to)) {
                    const val = convert(Number(selectedAmount || 0), from, to);
                    return (
                      <div className="text-xs opacity-70 mt-1">
                        ≈ {formatAmount(val)} {s.unit} (stock unit)
                      </div>
                    );
                  }
                  return null;
                })()}
              </div>
            </div>

            {!!newRecipeItems.length && (
              <div className="flex flex-wrap gap-2 text-sm mb-3">
                {newRecipeItems.map((it, index) => {
                  const s = supplyById(it.supplyId);
                  return (
                    <span
                      key={index}
                      className="px-2 py-1 rounded bg-zinc-200 dark:bg-zinc-700"
                    >
                      {s?.name || "Unknown"} — {formatAmount(it.amountDisplay)} {it.unit}
                      <button type="button" className="ml-2" aria-label="Remove ingredient" onClick={()=>setNewRecipeItems(prev=>prev.filter((_,i)=>i!==index))}>×</button>
                    </span>
                  );
                })}
              </div>
            )}

            <div className="mb-3">
              <h4 className="text-sm font-medium mb-1">Recipe Steps / Instructions</h4>
              <textarea
                value={newRecipeInstructions}
                onChange={(e) => setNewRecipeInstructions(e.target.value)}
                className="w-full min-h-[140px] rounded border dark:bg-gray-700 p-2 text-sm"
                placeholder="Write step-by-step instructions…"
              />
            </div>

            <RecipeValidationPanel result={createValidation}/>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowCreate(false)}
                className="px-4 py-2 rounded bg-zinc-200 dark:bg-zinc-700"
              >
                Cancel
              </button>
              <button
                onClick={createRecipe}
                disabled={createValidation.errors.length > 0}
                className="btn btn-accent"
              >
                Save Recipe
              </button>
            </div>
          </div>
        </div>
      )}

      {startGrow.show && startGrow.recipe && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          role="dialog"
          aria-modal="true"
        >
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() =>
              setStartGrow({
                show: false,
                recipe: null,
                targetServings: 1,
              })
            }
          />
          <div className="relative bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-xl w-full max-w-4xl p-4 md:p-6">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-semibold">
                Start Grow: {startGrow.recipe.name}
              </h3>
              <button
                onClick={() =>
                  setStartGrow({
                    show: false,
                    recipe: null,
                    targetServings: 1,
                  })
                }
                className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            {renderScaledTable(startGrow.recipe)}

            <div className="mt-3 text-sm opacity-70">
              Proceeding will use 1 grow = {startGrow.targetServings} unit(s) of this recipe.
              Reusables such as containers and tools are not consumed and will remain available.
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => {
                  window.dispatchEvent(
                    new CustomEvent("cnm:start-grow", {
                      detail: {
                        recipeId: startGrow.recipe.id,
                        servings: startGrow.targetServings,
                      },
                    })
                  );
                  setStartGrow({
                    show: false,
                    recipe: null,
                    targetServings: 1,
                  });
                }}
                className="btn btn-accent"
                title="Other screens can listen to cnm:start-grow to open Grow form prefilled."
              >
                Proceed
              </button>
              <button
                onClick={() =>
                  setStartGrow({
                    show: false,
                    recipe: null,
                    targetServings: 1,
                  })
                }
                className="px-4 py-2 rounded bg-zinc-200 dark:bg-zinc-700"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}