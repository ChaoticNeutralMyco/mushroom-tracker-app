// src/components/Grow/GrowForm.jsx
import { recordedGrowCost, growAllocation, growAllocationChanged, quoteGrowCost } from "../../lib/growCost.mjs";
import { growSpecies } from "../../lib/harvestTrace.mjs";
// sop-v52-reconnect-workflow-toolkit
/* Storage & Parent Source upgrade (pure form)
   - Parent Source options trimmed to: Active Grow / Storage Item (no "None")
   - Default selection: Active Grow
   - Keep all previous behavior (Active Grow consumption, Storage deduction,
     recipe warnings, cost math, stage options, etc.)
   - Parent (Active Grow) UI:
     * Dropdown shows ABBR — Strain · Type · Stage (date removed)
     * Availability shown below input as helper text (less cramped)
     * Auto-fill strain from selected parent so abbreviation preview populates
   - Parent choices: Only Colonized parents are allowed (Bulk is excluded).
   - Over-consumption guard: if input > available, show red warning and clamp to max.
   - Auto-unit switching by grow type:
     * Agar/LC → ml
     * Grain Jar/Bulk → g (Bulk uses bulkUnit)

   NEW:
   - Allow consuming from MULTIPLE parent grows when creating a new grow.
   - Primary parent behaves exactly as before (stored as parentId for lineage).
   - Additional parents are tracked only for inventory (amountUsed / amountAvailable)
     using the same deduction logic as the primary parent.

   SAFEGUARDS:
   - Clamp extra-parent amounts to each parent's remaining volume.
   - Block submit if:
     * Any selected parent has 0 / negative / NaN consumption.
     * Batch consumption from any parent would exceed that parent's remaining volume.
     * In "Active Grow" mode, total parent consumption across all parents is 0.
*/

import { useEffect, useMemo, useState, useRef } from "react";
import {
  doc,
  getDoc,
  updateDoc,
  collection,
  addDoc,
  getDocs,
  serverTimestamp,
} from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { db, auth } from "../../firebase-config";
import { allowedStagesForType, normalizeType } from "../../lib/growFilters";
import { GROW_CATEGORIES, growRecipeChoices, availableGrowFormats, getGrowDisplayType, growFormatKey, recipeMatchesFormat, categoryForFormat, fixedCategoryForFormat, changeGrowFormat, changeGrowRecipe } from "../../lib/growRecipeChoices.mjs";
import { prepareStagePatch, localStageDate } from "../../lib/stageDates.js";
import {
  consumeRecipeForBatch,
  reconcileRecipeChangeForGrow,
} from "../../lib/consume-supplies";
import RecipeConsumptionPreview from "./RecipeConsumptionPreview";
import { useConfirm } from "../ui/ConfirmDialog";
import { SUBSCRIPTION_FEATURE_KEYS } from "../../lib/subscriptionPlans.js";

/* ---------- Constants ---------- */
const GROW_TYPES = GROW_CATEGORIES;
const DEFAULT_STATUS = "Active";
const DEFAULT_STAGE = "Inoculated";
const VOLUME_UNITS = ["ml", "g", "pcs"];

const PARENT_SOURCES = [
  { key: "grow", label: "Active Grow" },
  { key: "library", label: "Storage Item" },
];

function normalizeSopChecklistItems(template = {}) {
  return (Array.isArray(template?.checklistItems) ? template.checklistItems : []).map(
    (item, index) => ({
      id: item?.id || `sop-check-${index + 1}`,
      label: String(item?.label || `Checklist item ${index + 1}`),
      stage: String(item?.stage || "General"),
      category: String(item?.category || "Workflow"),
      detail: String(item?.detail || ""),
      completed: false,
      completedAt: null,
    })
  );
}

function normalizeSopTaskTemplates(template = {}) {
  return (Array.isArray(template?.taskTemplates) ? template.taskTemplates : []).map(
    (item, index) => ({
      id: item?.id || `sop-task-${index + 1}`,
      title: String(item?.title || `SOP task ${index + 1}`),
      stage: String(item?.stage || "General"),
      dueOffsetDays: Math.max(0, Number(item?.dueOffsetDays) || 0),
      notes: String(item?.notes || ""),
    })
  );
}

function addDaysIso(baseDate, offsetDays = 0) {
  const d = baseDate instanceof Date ? new Date(baseDate.getTime()) : new Date(baseDate || Date.now());
  d.setDate(d.getDate() + Math.max(0, Number(offsetDays) || 0));
  d.setHours(9, 0, 0, 0);
  return d.toISOString();
}

/* ---------- Small utils ---------- */
function pad2(n) {
  return String(n).padStart(2, "0");
}
function toLocalDateInputValue(d) {
  const Y = d.getFullYear();
  const M = pad2(d.getMonth() + 1);
  const D = pad2(d.getDate());
  return `${Y}-${M}-${D}`;
}
function dateFromDateInput(value) {
  return value ? new Date(`${value}T00:00:00`) : new Date();
}
function deriveAbbrFromName(name = "") {
  const words = String(name)
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}
function typeCodeFor(t = "", format = "") {
  if (growFormatKey(format) === "grain bag") return "GB";
  const n = normalizeType(t);
  if (n === "Agar") return "AG";
  if (n === "LC") return "LC";
  if (n === "Grain Jar") return "GJ";
  if (n === "Bulk") return "BK";
  return "OT";
}
function yymmddFromLocalDateInput(localDate) {
  if (!localDate) return "";
  const [Y, M, D] = localDate.split("-").map((x) => parseInt(x, 10));
  if (!Y || !M || !D) return "";
  return `${String(Y).slice(-2)}${pad2(M)}${pad2(D)}`;
}
function abbrPrefix(strainName, growType, localDate, growFormat) {
  const s = deriveAbbrFromName(strainName);
  const code = typeCodeFor(growType, growFormat);
  const date = yymmddFromLocalDateInput(localDate);
  if (!s) return "";
  return date ? `${s}-${code}-${date}` : `${s}-${code}`;
}
function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function maxSuffixForPrefix(existingGrows = [], prefix) {
  if (!prefix) return 0;

  const reBare = new RegExp(`^${escapeRegExp(prefix)}$`);
  const reNum = new RegExp(`^${escapeRegExp(prefix)}-(\\d+)$`);
  let max = 0;

  for (const g of existingGrows) {
    const ab = String(
      g.abbr ||
        g.abbreviation ||
        g.subName ||
        g.subname ||
        g.name ||
        ""
    );

    if (!ab) continue;

    if (reBare.test(ab)) {
      max = Math.max(max, 1);
      continue;
    }

    const m = ab.match(reNum);
    if (m) {
      const suffix = parseInt(m[1], 10);
      if (Number.isFinite(suffix)) {
        max = Math.max(max, suffix);
      }
    }
  }

  return max;
}
function toDateAny(raw) {
  if (!raw) return null;
  try {
    if (raw?.toDate) return raw.toDate();
    if (raw instanceof Date) return raw;
    if (typeof raw === "number") return new Date(raw);
    const d = new Date(String(raw));
    return Number.isNaN(d.getTime()) ? null : d;
  } catch {
    return null;
  }
}

/* ---------- Stage timestamps ---------- */
const stageTimestampField = {
  Inoculated: "inoculatedAt",
  Colonizing: "colonizingAt",
  Colonized: "colonizedAt",
  Fruiting: "fruitingAt",
  Harvested: "harvestedAt",
  Consumed: "consumedAt",
  Contaminated: "contaminatedAt",
};

/* ---------- Storage availability ---------- */
const firstFinite = (...vals) => {
  for (const v of vals) {
    if (v === undefined || v === null) continue;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return NaN;
};
function storageAvailabilityOf(docData = {}) {
  const typeName = String(
    docData.type || docData.form || docData.itemType || docData.kind || ""
  ).toLowerCase();
  const unitHint = String(docData.unit || docData.qtyUnit || "").toLowerCase();

  const isSyringe =
    /syringe|mss|lc|liquid/.test(typeName) || unitHint === "ml";
  if (isSyringe) {
    const avail = firstFinite(
      docData.volumeMl,
      docData.ml,
      unitHint === "ml" ? docData.qty : undefined
    );
    const ok = Number.isFinite(avail);
    return {
      ok,
      mode: "volume",
      available: ok ? Math.max(0, avail) : 0,
      unit: "ml",
      typeLabel: docData.type || "Syringe",
      fieldPref: ["volumeMl", "ml", "qty"],
    };
  }

  const isCount =
    /swab|print|plate|slant|agar/.test(typeName) ||
    !unitHint ||
    unitHint === "count" ||
    unitHint === "plate";
  if (isCount) {
    const raw = firstFinite(
      docData.count,
      docData.qty,
      docData.quantity,
      docData.plates,
      docData.items
    );
    const ok = Number.isFinite(raw);
    const whole = ok ? Math.max(0, Math.floor(raw)) : 0;
    return {
      ok,
      mode: "count",
      available: whole,
      unit: unitHint || "count",
      typeLabel: docData.type || "Stored Item",
      fieldPref: ["count", "qty", "quantity"],
    };
  }
  return {
    ok: false,
    mode: "unknown",
    available: 0,
    unit: "",
    typeLabel: docData.type || "Item",
    fieldPref: [],
  };
}

/* ==================== COMPONENT ==================== */
export default function GrowForm(props) {
  const {
    editingGrow = null,
    onSaveComplete = () => {},
    onClose = () => {},
    strains = [],
    grows = [],
    recipes,
    supplies,
    onCreateGrow,
    onCreateGrowBatch,
    onValidateCreateBatch,
    onUpdateGrow,
    autoStampStageDates = true,
    canUseSopWorkflows = true,
    canGenerateSopTasks = true,
    onSubscriptionFeatureBlocked = () => false,
  } = props;

  const confirm = useConfirm();
  const hasRecipesProp = Object.prototype.hasOwnProperty.call(props || {}, "recipes");
  const hasSuppliesProp = Object.prototype.hasOwnProperty.call(props || {}, "supplies");

  const [uid, setUid] = useState(() => auth.currentUser?.uid || null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => setUid(u?.uid || null));
    return () => {
      try {
        unsub?.();
      } catch {}
    };
  }, []);

  const mode = editingGrow && editingGrow.id ? "edit" : "create";
  const sopTemplate =
    editingGrow?.sopTemplate ||
    editingGrow?.workflowTemplate ||
    null;
  const sopDefaults =
    sopTemplate && typeof sopTemplate.growDefaults === "object"
      ? sopTemplate.growDefaults
      : {};
  const isSopStart = mode === "create" && Boolean(sopTemplate?.id);

  /* ---- Parent Source ---- */
  const cameFromLibrary =
    editingGrow?.parentSource === "Library" && editingGrow?.parentId;
  const [parentSource, setParentSource] = useState(
    isSopStart ? "direct" : cameFromLibrary ? "library" : "grow"
  );
  const isSubmittingRef = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formNotice, setFormNotice] = useState(null);
  const effectiveParentSource = parentSource;

  /* ---- Basics ---- */
  const [growType, setGrowType] = useState(
    editingGrow?.type ||
      editingGrow?.growType ||
      sopDefaults?.type ||
      sopTemplate?.category ||
      "Agar"
  );
  const [growFormat, setGrowFormat] = useState(() => editingGrow?.growFormat
    ? getGrowDisplayType(editingGrow)
    : getGrowDisplayType({ type: editingGrow?.type || editingGrow?.growType || sopDefaults?.type || sopTemplate?.category || "Agar" }));
  const [strainId, setStrainId] = useState(editingGrow?.strainId || "");
  const [strain, setStrain] = useState(
    editingGrow?.strain || editingGrow?.strainName || ""
  );

  const strainNameById = useMemo(() => {
    const map = new Map();
    (Array.isArray(strains) ? strains : []).forEach((s) =>
      map.set(s.id, s.name || s.strain || "Unnamed Strain")
    );
    return map;
  }, [strains]);

  const [batchCount, setBatchCount] = useState(1);
  const [stage, setStage] = useState(
    editingGrow?.stage || sopDefaults?.stage || DEFAULT_STAGE
  );
  const [status, setStatus] = useState(
    editingGrow?.status || sopDefaults?.status || DEFAULT_STATUS
  );
  const [generateSopTasks, setGenerateSopTasks] = useState(
    isSopStart && canGenerateSopTasks
  );

  useEffect(() => {
    if (!canGenerateSopTasks) setGenerateSopTasks(false);
  }, [canGenerateSopTasks]);

  const [created, setCreated] = useState(() => {
    const d = toDateAny(editingGrow?.createdAt) || new Date();
    return toLocalDateInputValue(d);
  });

  /* ---- Recipes & Supplies ---- */
  const [localRecipes, setLocalRecipes] = useState(() =>
    hasRecipesProp && Array.isArray(recipes) ? recipes : []
  );
  const [localSupplies, setLocalSupplies] = useState(() =>
    hasSuppliesProp && Array.isArray(supplies) ? supplies : []
  );

  useEffect(() => {
    if (hasRecipesProp) {
      setLocalRecipes(Array.isArray(recipes) ? recipes : []);
    }
  }, [hasRecipesProp, recipes]);

  useEffect(() => {
    if (hasSuppliesProp) {
      setLocalSupplies(Array.isArray(supplies) ? supplies : []);
    }
  }, [hasSuppliesProp, supplies]);

  useEffect(() => {
    if (!uid) return undefined;
    if (hasRecipesProp && hasSuppliesProp) return undefined;

    let cancelled = false;

    (async () => {
      try {
        if (!hasRecipesProp && !localRecipes.length) {
          const snap = await getDocs(collection(db, "users", uid, "recipes"));
          if (!cancelled) {
            setLocalRecipes(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
          }
        }

        if (!hasSuppliesProp && !localSupplies.length) {
          const snap = await getDocs(collection(db, "users", uid, "supplies"));
          if (!cancelled) {
            setLocalSupplies(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
          }
        }
      } catch (err) {
        if (!cancelled) {
          console.error("Failed to load GrowForm recipes/supplies:", err);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    uid,
    hasRecipesProp,
    hasSuppliesProp,
    localRecipes.length,
    localSupplies.length,
  ]);

  const suppliesMap = useMemo(() => {
    const m = new Map();
    for (const s of localSupplies) m.set(s.id, s);
    return m;
  }, [localSupplies]);

  const [recipeId, setRecipeId] = useState(editingGrow?.recipeId || "");
  const [recipeName, setRecipeName] = useState(
    editingGrow?.recipe || editingGrow?.recipeName || ""
  );
  /* ---- Volumes ---- */
  const [ivalue, setIValue] = useState(
    editingGrow?.amountTotal ??
      editingGrow?.initialVolume ??
      sopDefaults?.amountTotal ??
      ""
  );
  const [ivUnit, setIvUnit] = useState(
    editingGrow?.amountUnit ||
      editingGrow?.volumeUnit ||
      (normalizeType(growType) === "Bulk" ? "g" : "ml")
  );
  const [amountAvailableEdit, setAmountAvailableEdit] = useState(
    editingGrow?.amountAvailable ?? ""
  );
  const [bulkGrainParts, setBulkGrainParts] = useState(
    editingGrow?.bulkGrainParts ?? sopDefaults?.bulkGrainParts ?? 1
  );
  const [bulkSubstrateParts, setBulkSubstrateParts] = useState(
    editingGrow?.bulkSubstrateParts ?? sopDefaults?.bulkSubstrateParts ?? 5
  );
  const [bulkVolume, setBulkVolume] = useState(
    editingGrow?.bulkVolume ?? sopDefaults?.bulkVolume ?? ""
  );
  const [bulkUnit, setBulkUnit] = useState(
    editingGrow?.bulkVolumeUnit || sopDefaults?.bulkVolumeUnit || "g"
  );

  /* ---- Parent grow (Active Grow) ---- */
  const [parentGrowId, setParentGrowId] = useState("");
  const [consumeFromParent, setConsumeFromParent] = useState("");
  const [consumeUnit, setConsumeUnit] = useState("ml");
  const [parentList, setParentList] = useState([]);
  const [extraParents, setExtraParents] = useState([]);
  const [extraParentErrors, setExtraParentErrors] = useState([]);

  const [parentRemaining, setParentRemaining] = useState(0);
  const [parentTotal, setParentTotal] = useState(null);
  const [consumeWarn, setConsumeWarn] = useState("");

  /* ---- Library/Storage picker ---- */
  const [libraryItems, setLibraryItems] = useState([]);
  const [libId, setLibId] = useState(
    cameFromLibrary ? String(editingGrow.parentId) : ""
  );
  const [storageDoc, setStorageDoc] = useState(null);
  const [storageMode, setStorageMode] = useState({
    ok: false,
    mode: "unknown",
    available: 0,
    unit: "",
    typeLabel: "",
    fieldPref: [],
  });
  const [useFromStorageAmount, setUseFromStorageAmount] = useState("");

  const strainLockedByRecord =
    Boolean(editingGrow?.fromStorage) ||
    Boolean(editingGrow?.lockStrain) ||
    cameFromLibrary;

  const sourceLocksStrain =
    effectiveParentSource === "grow"
      ? Boolean(parentGrowId) || extraParents.some((p) => p?.parentId)
      : effectiveParentSource === "library"
      ? Boolean(libId)
      : false;

  useEffect(() => {
    if (strainLockedByRecord || sourceLocksStrain) return;
    setStrain(strainId ? strainNameById.get(strainId) || "" : "");
  }, [strainId, strainNameById, strainLockedByRecord, sourceLocksStrain]);

  useEffect(() => {
    if (mode !== "create") return;

    if (effectiveParentSource === "grow") {
      setLibId("");
      setStorageDoc(null);
      setStorageMode({
        ok: false,
        mode: "unknown",
        available: 0,
        unit: "",
        typeLabel: "",
        fieldPref: [],
      });
      setUseFromStorageAmount("");
    } else if (effectiveParentSource === "library") {
      setParentGrowId("");
      setConsumeFromParent("");
      setConsumeWarn("");
      setExtraParents([]);
      setExtraParentErrors([]);
      setParentRemaining(0);
      setParentTotal(null);
    } else if (effectiveParentSource === "direct") {
      setParentGrowId("");
      setConsumeFromParent("");
      setConsumeWarn("");
      setExtraParents([]);
      setExtraParentErrors([]);
      setParentRemaining(0);
      setParentTotal(null);
      setLibId("");
      setStorageDoc(null);
      setStorageMode({
        ok: false,
        mode: "unknown",
        available: 0,
        unit: "",
        typeLabel: "",
        fieldPref: [],
      });
      setUseFromStorageAmount("");
    }
  }, [mode, effectiveParentSource]);

  useEffect(() => {
    if (effectiveParentSource !== "library" || !uid) {
      if (effectiveParentSource !== "library") {
        setLibraryItems([]);
        setStorageDoc(null);
        setStorageMode({
          ok: false,
          mode: "unknown",
          available: 0,
          unit: "",
          typeLabel: "",
          fieldPref: [],
        });
      }
      return undefined;
    }

    let cancelled = false;

    (async () => {
      try {
        const snap = await getDocs(collection(db, "users", uid, "library"));
        if (cancelled) return;
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        const active = rows.filter((it) => {
          const qty = Number(it?.qty || 0);
          const archivedish =
            !!it?.archived ||
            String(it?.status || "").toLowerCase() === "archived";
          return qty > 0 && !archivedish;
        });
        setLibraryItems(active);
        if (cameFromLibrary && editingGrow?.parentId) {
          setLibId(String(editingGrow.parentId));
        }
      } catch (err) {
        if (!cancelled) {
          console.error("Failed to load library items:", err);
          setLibraryItems([]);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [effectiveParentSource, uid, cameFromLibrary, editingGrow]);

  useEffect(() => {
    if (effectiveParentSource !== "library" || !libId) {
      setStorageDoc(null);
      setStorageMode({ ok: false, mode: "unknown", available: 0, unit: "" });
      return;
    }
    const it = (libraryItems || []).find(
      (i) => String(i.id) === String(libId)
    );
    if (!it) {
      setStorageDoc(null);
      setStorageMode({ ok: false, mode: "unknown", available: 0, unit: "" });
      return;
    }
    setStorageDoc(it);
    const modeInfo = storageAvailabilityOf({
      ...it,
      qty: it.qty,
      unit: it.unit,
      type: it.type,
    });
    setStorageMode(modeInfo);
    setUseFromStorageAmount("1");
    if (it.strainName) setStrain(it.strainName);
  }, [libId, libraryItems, effectiveParentSource]);

  const lockStrain = strainLockedByRecord || sourceLocksStrain;

  const stageOptions = allowedStagesForType(growType);

  useEffect(() => {
    const isBulk = normalizeType(growType) === "Bulk";
    if (isBulk) setIValue("");
    if (!stageOptions.includes(stage)) setStage(DEFAULT_STAGE);
  }, [growType]); // eslint-disable-line

  useEffect(() => {
    const t = normalizeType(growType);
    if (t === "Bulk") {
      setBulkUnit("g");
    } else if (t === "Grain Jar") {
      setIvUnit("g");
    } else if (t === "Agar" || t === "LC") {
      setIvUnit("ml");
    }
  }, [growType]);

  const recipeChoices = useMemo(() => growRecipeChoices(localRecipes, grows), [localRecipes, grows]);
  const chosenRecipe = recipeChoices.find(choice => choice.id === recipeId) || null;
  const selectedRecipe = useMemo(
    () => (recipeId ? localRecipes.find(r => r.id === recipeId) : null),
    [localRecipes, recipeId]
  );
  const typeOptions = availableGrowFormats(recipeChoices, growFormat);
  const matchingRecipes = recipeChoices.filter(choice => recipeMatchesFormat(choice, growFormat));
  const otherRecipes = recipeChoices.filter(choice => !recipeMatchesFormat(choice, growFormat));
  const selectedRecipeScore = chosenRecipe && recipeMatchesFormat(chosenRecipe, growFormat)
    && (!chosenRecipe.category || chosenRecipe.category === normalizeType(growType)) ? 3 : 0;
  const inferredCategory = categoryForFormat(growFormat, recipeChoices, recipeId);
  const fixedCategory = fixedCategoryForFormat(growFormat);
  const lifecycleMismatch = Boolean(fixedCategory && normalizeType(growType) !== fixedCategory);
  const needsLifecycleChoice = !fixedCategory && (!growType || !inferredCategory || normalizeType(growType) !== inferredCategory);

  function chooseGrowType(value) {
    const next = changeGrowFormat(recipeChoices, { format: growFormat, category: growType, recipeId }, value);
    setGrowFormat(next.format);
    setGrowType(next.category);
    setRecipeId(next.recipeId);
  }
  function chooseRecipe(id) {
    const next = changeGrowRecipe(recipeChoices, { format: growFormat, category: growType, recipeId }, id);
    setRecipeId(next.recipeId);
    setGrowType(next.category);
  }

  const allocation = growAllocation({ type: normalizeType(growType), recipeId,
    amountTotal: normalizeType(growType) === "Bulk" ? bulkVolume : ivalue,
    amountUnit: normalizeType(growType) === "Bulk" ? bulkUnit : ivUnit });
  const allocationChanged = mode !== "edit" || growAllocationChanged(editingGrow || {}, { type: allocation.type, recipeId: allocation.recipeId, amountTotal: allocation.quantity, amountUnit: allocation.unit });
  const costQuote = quoteGrowCost(selectedRecipe, suppliesMap, allocation);
  const cost = allocationChanged ? costQuote?.amount ?? null : recordedGrowCost(editingGrow);
  const scientificName = growSpecies({
    strainId, strain,
    ...(mode === "edit" && editingGrow?.strainId === strainId && editingGrow?.strain === strain
      ? { scientificName: editingGrow?.scientificName, species: editingGrow?.species }
      : {}),
  }, strains);

  useEffect(() => {
    if (mode === "edit" && recipeId === (editingGrow?.recipeId || "")) {
      setRecipeName(editingGrow?.recipe || editingGrow?.recipeName || selectedRecipe?.name || "");
    } else setRecipeName(selectedRecipe?.name || "");
  }, [selectedRecipe, recipeId, editingGrow, mode]);

  const abbrPreview = useMemo(() => {
    const prefix = abbrPrefix(strain, growType, created, growFormat);
    if (!prefix) return "";
    const maxExisting = maxSuffixForPrefix(grows, prefix);
    return maxExisting === 0 ? prefix : `${prefix}-${maxExisting + 1}`;
  }, [strain, growType, created, grows, growFormat]);

  /* ---- Persist helpers ---- */
  const createGrow = async (payload) => {
    if (typeof onCreateGrow === "function") return await onCreateGrow(payload);
    const user = auth.currentUser;
    if (!user) throw new Error("Missing user");
    const ref = await addDoc(
      collection(db, "users", user.uid, "grows"),
      payload
    );
    return ref.id;
  };
  const patchGrow = async (id, patch) => {
    if (!id) return;
    if (typeof onUpdateGrow === "function")
      return await onUpdateGrow(id, patch);
    const user = auth.currentUser;
    if (!user) throw new Error("Missing user");
    await updateDoc(doc(db, "users", user.uid, "grows", id), patch);
  };

  /* ---- Compute parent stats + set strain from parent ---- */
  useEffect(() => {
    const p = (parentList || []).find((g) => g.id === parentGrowId);
    if (!p) {
      setParentRemaining(0);
      setParentTotal(null);
      setConsumeUnit("ml");
      return;
    }
    if (p.strain) setStrain(p.strain);

    const total = Number(p.amountTotal);
    const used = Number(p.amountUsed);
    let remaining;
    const unit = p.amountUnit || p.volumeUnit || "ml";

    if (Number.isFinite(total) && total > 0) {
      remaining = Math.max(0, total - (Number.isFinite(used) ? used : 0));
      setParentTotal(total);
    } else {
      const avail = Number(p.amountAvailable);
      remaining = Number.isFinite(avail) ? Math.max(0, avail) : 0;
      setParentTotal(null);
    }
    setParentRemaining(remaining);
    setConsumeUnit(unit);
  }, [parentGrowId, parentList]);

  /* ---- Submit ---- */
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      setFormNotice(null);

      if (isSopStart && !canUseSopWorkflows) {
        const actionLabel = "Start a new grow from an SOP template";
        onSubscriptionFeatureBlocked?.({
          featureKey: SUBSCRIPTION_FEATURE_KEYS.SOP_WORKFLOWS,
          actionLabel,
        });
        setFormNotice({
          tone: "error",
          message: `${actionLabel} requires Cultivator or Lab.`,
        });
        return;
      }

      if (!growType) throw new Error("Please choose a lifecycle category for this grow.");
      if (lifecycleMismatch) throw new Error("The selected grow type and lifecycle differ. Apply the correct lifecycle before saving.");
      if (!strain) throw new Error("Please choose a strain.");
      if (!stage) throw new Error("Please choose a stage.");

      if (!recipeId || selectedRecipeScore === 0) {
        const t = growFormat || normalizeType(growType);
        const msg = !recipeId
          ? `No recipe is selected for ${t}. Continue anyway?`
          : `The selected recipe doesn’t look like a ${t} recipe. Continue anyway?`;
        if (!(await confirm({ message: msg, confirmLabel: "Continue", cancelLabel: "Go back" }))) return;
      }

      let storageUsageTotal = 0;
      if (mode === "create" && effectiveParentSource === "library") {
        if (!libId) throw new Error("Select a storage item.");
        if (!storageMode?.ok)
          throw new Error("Selected storage item is invalid.");
        const available = Number(storageMode.available || 0);
        if (storageMode.mode === "count") {
          const maxCount = Math.floor(available);
          let v = parseInt(String(useFromStorageAmount), 10);
          if (!Number.isFinite(v)) v = 0;
          if (v < 1)
            throw new Error("Items to consume must be a whole number ≥ 1.");
          if (v > maxCount)
            throw new Error(`You only have ${maxCount} in storage.`);
          storageUsageTotal = v;
        } else {
          const v = Number(useFromStorageAmount);
          if (!Number.isFinite(v) || v <= 0)
            throw new Error(
              `Enter how much to use from storage (${storageMode.unit}).`
            );
          if (available > 0 && v > available + 1e-9)
            throw new Error(
              `Requested ${v} ${storageMode.unit} exceeds available ${available} ${storageMode.unit}.`
            );
          storageUsageTotal = v;
        }
      }

      const batch = Math.max(1, Number(batchCount || 1));

      if (mode === "create" && effectiveParentSource === "grow") {
        let totalParentUse = 0;

        const primaryPerChild = parentGrowId
          ? Number(consumeFromParent || 0)
          : 0;

        if (parentGrowId) {
          if (!Number.isFinite(primaryPerChild) || primaryPerChild <= 0) {
            throw new Error(
              "You selected a primary parent but entered 0 to consume. Enter a positive amount or clear the parent."
            );
          }

          const parent =
            (parentList || []).find((p) => p.id === parentGrowId) || null;
          if (!parent) {
            throw new Error(
              "Selected primary parent grow is no longer available."
            );
          }

          const total = Number(parent.amountTotal);
          const used = Number(parent.amountUsed);
          const remNew =
            Number.isFinite(total) && total > 0
              ? Math.max(0, total - (Number.isFinite(used) ? used : 0))
              : null;
          const remLegacy = Number(parent.amountAvailable);
          const remaining = Number.isFinite(remNew)
            ? remNew
            : Number.isFinite(remLegacy)
            ? remLegacy
            : 0;
          const unit = parent.amountUnit || parent.volumeUnit || consumeUnit || "ml";

          if (remaining <= 0) {
            throw new Error(
              "Selected primary parent has no remaining volume to consume."
            );
          }

          const totalUse = primaryPerChild * batch;
          if (totalUse > remaining + 1e-9) {
            throw new Error(
              `Batch would consume ${totalUse.toFixed(
                2
              )} ${unit}, but only ${remaining.toFixed(
                2
              )} ${unit} remain in the primary parent. Lower the per-child amount or batch count.`
            );
          }

          totalParentUse += totalUse;
        }

        const effectiveExtras = (extraParents || []).filter(
          (row) => row.parentId
        );

        for (const row of effectiveExtras) {
          const perChild = Number(row.amount || 0);
          if (!Number.isFinite(perChild) || perChild <= 0) {
            throw new Error(
              "Each additional parent that is selected must consume a positive amount."
            );
          }

          const parent =
            (parentList || []).find((p) => p.id === row.parentId) || null;
          if (!parent) {
            throw new Error(
              "One of the additional parents is no longer available. Refresh and try again."
            );
          }

          const total = Number(parent.amountTotal);
          const used = Number(parent.amountUsed);
          const remNew =
            Number.isFinite(total) && total > 0
              ? Math.max(0, total - (Number.isFinite(used) ? used : 0))
              : null;
          const remLegacy = Number(parent.amountAvailable);
          const remaining = Number.isFinite(remNew)
            ? remNew
            : Number.isFinite(remLegacy)
            ? remLegacy
            : 0;
          const unit = parent.amountUnit || parent.volumeUnit || "ml";

          if (remaining <= 0) {
            throw new Error(
              `Additional parent “${
                parent.abbr || parent.strain || parent.id
              }” has no remaining volume to consume.`
            );
          }

          const totalUse = perChild * batch;
          if (totalUse > remaining + 1e-9) {
            throw new Error(
              `Additional parent “${
                parent.abbr || parent.strain || parent.id
              }” would be over-consumed: batch would use ${totalUse.toFixed(
                2
              )} ${unit}, but only ${remaining.toFixed(
                2
              )} ${unit} remain.`
            );
          }

          totalParentUse += totalUse;
        }

        if (totalParentUse <= 0) {
          throw new Error(
            "No volume is being consumed from any parent. Enter a positive amount from at least one parent, or switch to the Storage source."
          );
        }
      }

      const createdAt = created ? dateFromDateInput(created) : new Date();
      const costNum = cost;
      const isBulkNow = normalizeType(growType) === "Bulk";

      let parentContributions = [];

      if (mode === "create") {
        if (effectiveParentSource === "grow") {
          const primaryPerChild = parentGrowId
            ? Number(consumeFromParent || 0)
            : 0;

          if (
            parentGrowId &&
            Number.isFinite(primaryPerChild) &&
            primaryPerChild > 0
          ) {
            const parent =
              (parentList || []).find((p) => p.id === parentGrowId) || {};
            const unit =
              parent.amountUnit ||
              parent.volumeUnit ||
              consumeUnit ||
              "ml";
            parentContributions.push({
              parentId: parentGrowId,
              amount: primaryPerChild,
              unit,
              source: "Grow",
            });
          }

          const effectiveExtras = (extraParents || []).filter(
            (row) => row && row.parentId
          );
          for (const row of effectiveExtras) {
            const perChild = Number(row.amount || 0);
            if (!Number.isFinite(perChild) || perChild <= 0) continue;
            const parent =
              (parentList || []).find((p) => p.id === row.parentId) || {};
            const unit =
              parent.amountUnit ||
              parent.volumeUnit ||
              consumeUnit ||
              "ml";
            parentContributions.push({
              parentId: row.parentId,
              amount: perChild,
              unit,
              source: "Grow",
            });
          }
        }

        const sopChecklist = isSopStart
          ? normalizeSopChecklistItems(sopTemplate)
          : [];
        const sopTaskTemplates = isSopStart
          ? normalizeSopTaskTemplates(sopTemplate)
          : [];

        const baseCommon = {
          type: growType,
          growFormat,
          strain,
          strainId: strainId || "",
          stage,
          status,
          recipe: recipeName || "",
          recipeId: recipeId || "",
          cost: costNum,
          costSnapshot: costQuote,
          scientificName,
          createdAt,
          parentSource:
            effectiveParentSource === "library"
              ? "Library"
              : effectiveParentSource === "direct"
                ? "SOP"
                : "Grow",
          parentId:
            effectiveParentSource === "library"
              ? libId
              : effectiveParentSource === "grow"
                ? parentGrowId || null
                : null,
          parentType:
            effectiveParentSource === "library"
              ? storageDoc?.type || null
              : null,
          ...(parentContributions.length ? { parentContributions } : {}),
          ...(isSopStart
            ? {
                source: "sop-template",
                workflowSource: "sop-template",
                workflowTemplateId: sopTemplate.id,
                workflowTemplateTitle: sopTemplate.title || "Workflow SOP",
                workflowTemplateCategory:
                  sopTemplate.category || growType || "Workflow",
                sopTemplateId: sopTemplate.id,
                sopTemplateTitle: sopTemplate.title || "Workflow SOP",
                sopTemplateSubtitle: sopTemplate.subtitle || "",
                sopStartedAt: createdAt,
                sopChecklist,
                sopTaskTemplates,
              }
            : {}),
        };

        if (!isBulkNow) {
          const initial = Number(ivalue || 0);
          baseCommon.initialVolume = initial;
          baseCommon.volumeUnit = ivUnit;
          baseCommon.amountTotal = initial;
          baseCommon.amountUnit = ivUnit;
          baseCommon.amountUsed = 0;
        } else {
          const totalBulk = Number(bulkVolume || 0);
          baseCommon.bulkGrainParts = Number(bulkGrainParts || 0);
          baseCommon.bulkSubstrateParts = Number(bulkSubstrateParts || 0);
          baseCommon.bulkVolume = totalBulk;
          baseCommon.bulkVolumeUnit = bulkUnit;
          baseCommon.amountTotal = totalBulk;
          baseCommon.amountUnit = bulkUnit;
          baseCommon.amountUsed = 0;
        }

        const history = await prepareStagePatch({}, baseCommon, { creating: true, autoStamp: autoStampStageDates });
        baseCommon.stageDates = history.stageDates;
        baseCommon.stageLocks = history.stageLocks;
        const tsField = stageTimestampField[stage];
        if (tsField) baseCommon[tsField] = new Date(`${history.stageDates[stage]}T12:00:00`);

        const count = batch;
        const prefix = abbrPrefix(strain, growType, created, growFormat);
        const existingMax = maxSuffixForPrefix(grows, prefix);

        const createPayloads = [];
        for (let i = 0; i < count; i++) {
          const payload = { ...baseCommon };
          payload.abbr =
            existingMax === 0
              ? i === 0
                ? prefix
                : `${prefix}-${i + 1}`
              : `${prefix}-${existingMax + i + 1}`;
          createPayloads.push(payload);
        }
        if (typeof onValidateCreateBatch === "function") {
          await onValidateCreateBatch(createPayloads);
        }

        const createdGrowIds =
          typeof onCreateGrowBatch === "function"
            ? await onCreateGrowBatch(createPayloads)
            : await Promise.all(
                createPayloads.map((payload) => createGrow(payload))
              );

        if (
          isSopStart &&
          canGenerateSopTasks &&
          generateSopTasks &&
          sopTaskTemplates.length > 0
        ) {
          const user = auth.currentUser;
          if (user) {
            const taskWrites = [];
            createdGrowIds.filter(Boolean).forEach((createdGrowId) => {
              sopTaskTemplates.forEach((taskTemplate) => {
                taskWrites.push(
                  addDoc(collection(db, "users", user.uid, "tasks"), {
                    title: taskTemplate.title,
                    dueAt: addDaysIso(createdAt, taskTemplate.dueOffsetDays),
                    growId: createdGrowId,
                    stage: taskTemplate.stage,
                    priority: "normal",
                    tags: ["sop", "workflow", String(sopTemplate.category || growType).toLowerCase()],
                    notes: taskTemplate.notes || null,
                    source: "sop-template",
                    taskSource: "sop-template",
                    workflowTemplateId: sopTemplate.id,
                    workflowTemplateTitle: sopTemplate.title || "Workflow SOP",
                    sopTemplateId: sopTemplate.id,
                    sopTemplateTitle: sopTemplate.title || "Workflow SOP",
                    completedAt: null,
                    createdAt: new Date().toISOString(),
                  })
                );
              });
            });
            await Promise.all(taskWrites);
          }
        }

        if (effectiveParentSource === "grow" && parentGrowId) {
          const consume = Number(consumeFromParent || 0);
          if (consume > 0) {
            const parent =
              (parentList || []).find((p) => p.id === parentGrowId) || {};
            const pTotal = Number(parent.amountTotal);
            const pUsed = Number(parent.amountUsed);
            const hasNewModel =
              Number.isFinite(pTotal) && pTotal > 0;
            const totalParentUse = consume * count;
            if (hasNewModel) {
              const nextUsed = Math.min(
                pTotal,
                (Number.isFinite(pUsed) ? pUsed : 0) + totalParentUse
              );
              await patchGrow(parentGrowId, { amountUsed: nextUsed });
            } else {
              const avail = Number(parent.amountAvailable);
              const nextAvail = Math.max(0, avail - totalParentUse);
              await patchGrow(parentGrowId, { amountAvailable: nextAvail });
            }
          }
        }

        if (effectiveParentSource === "grow" && extraParents.length) {
          for (const row of extraParents) {
            const pId = row.parentId;
            const perChild = Number(row.amount || 0);
            if (!pId || !perChild || perChild <= 0) continue;

            const parent =
              (parentList || []).find((p) => p.id === pId) || {};
            const pTotal = Number(parent.amountTotal);
            const pUsed = Number(parent.amountUsed);
            const hasNewModel =
              Number.isFinite(pTotal) && pTotal > 0;
            const totalParentUse = perChild * count;

            if (hasNewModel) {
              const nextUsed = Math.min(
                pTotal,
                (Number.isFinite(pUsed) ? pUsed : 0) + totalParentUse
              );
              await patchGrow(pId, { amountUsed: nextUsed });
            } else {
              const avail = Number(parent.amountAvailable);
              const nextAvail = Math.max(0, avail - totalParentUse);
              await patchGrow(pId, { amountAvailable: nextAvail });
            }
          }
        }

        try {
          const user = auth.currentUser;
          if (user && recipeId) {
            const perChildQty = !isBulkNow
              ? Number(ivalue || 0)
              : Number(bulkVolume || 0);
            const perChildUnit = !isBulkNow
              ? String(ivUnit || "")
              : String(bulkUnit || "");
            await consumeRecipeForBatch(user.uid, recipeId, {
              batchCount: count,
              perChildQty,
              perChildUnit,
              note: prefix,
            });
          }
        } catch (e2) {
          console.error("Recipe consumption (non-fatal):", e2);
        }

        if (effectiveParentSource === "library" && libId && storageMode?.ok) {
          const user = auth.currentUser;
          if (!user) throw new Error("Missing user");
          const libRef = doc(db, "users", user.uid, "library", libId);
          const snap = await getDoc(libRef);
          if (snap.exists()) {
            const data = snap.data() || {};
            const prevQty = Number(data.qty || 0);
            let deduct = Number(storageUsageTotal || 0);
            const typeName = String(data.type || "").toLowerCase();
            if (
              /print/.test(typeName) &&
              deduct > 1 &&
              deduct <= 100 &&
              storageMode?.mode === "count"
            ) {
              deduct = deduct / 100;
            }
            const nextQty = Math.max(
              0,
              prevQty - (Number.isFinite(deduct) ? deduct : 0)
            );
            await updateDoc(libRef, {
              qty: nextQty,
              updatedAt: serverTimestamp(),
            });
          }
        }

        onSaveComplete?.();
        onClose?.();
        return;
      }

      const user = auth.currentUser;
      if (!user) throw new Error("Missing user");
      const currentRef = doc(db, "users", user.uid, "grows", editingGrow.id);
      const currentSnap = await getDoc(currentRef);
      const currentGrow = currentSnap.exists()
        ? { id: currentSnap.id, ...currentSnap.data() }
        : editingGrow;

      // Validate and collect stage dates before any inventory reconciliation occurs.
      const changedCreated = localStageDate(createdAt) !== localStageDate(currentGrow.createdAt);
      const stageHistory = stage !== currentGrow.stage || changedCreated
        ? await prepareStagePatch(currentGrow, { stage, ...(changedCreated ? { stageDates: { Inoculated: localStageDate(createdAt) } } : {}) }, { autoStamp: autoStampStageDates })
        : null;

      const nextType = normalizeType(growType);

      const prevRecipeId = currentGrow?.recipeId || "";
      const nextRecipeId = recipeId || "";

      const previousAllocation = growAllocation(currentGrow);
      const prevQty = previousAllocation.quantity;
      const prevUnit = previousAllocation.unit;
      const nextQty = allocation.quantity;
      const nextUnit = allocation.unit;
      const shouldReconcile = growAllocationChanged(currentGrow,
        { type: nextType, recipeId: nextRecipeId, amountTotal: nextQty, amountUnit: nextUnit });

      let reconciliationSucceeded = true;
      if (shouldReconcile) {
        try {
          await reconcileRecipeChangeForGrow(user.uid, {
            oldRecipeId: prevRecipeId || null,
            newRecipeId: nextRecipeId || null,
            oldPerChildQty: Number.isFinite(prevQty) ? prevQty : null,
            oldPerChildUnit: prevUnit || null,
            newPerChildQty: Number.isFinite(nextQty) ? nextQty : null,
            newPerChildUnit: nextUnit || null,
            note: `retype ${currentGrow?.abbr || ""}`,
            growId: currentGrow?.id || null,
          });
        } catch (reconErr) {
          reconciliationSucceeded = false;
          console.error("Reconcile failed:", reconErr);
          setFormNotice({ tone: "warning", message: "Inventory reconcile failed. The grow saved, but recipe inventory was not fully reconciled." });
        }
      }

      const patch = {
        type: growType,
        growFormat,
        strain,
        strainId: strainId || "",
        stage,
        status,
        recipe: recipeName || "",
        recipeId: nextRecipeId || "",
        scientificName: currentGrow.strainId === strainId && currentGrow.strain === strain ? growSpecies(currentGrow, strains) : scientificName,
        ...(shouldReconcile && reconciliationSucceeded ? { cost: costQuote?.amount ?? null, costSnapshot: costQuote } : {}),
        createdAt,
        updatedAt: serverTimestamp(),
      };

      if (normalizeType(growType) !== "Bulk") {
        const initial = Number(ivalue || 0);
        patch.initialVolume = initial;
        patch.volumeUnit = ivUnit;
        patch.amountTotal = initial;
        patch.amountUnit = ivUnit;
      } else {
        const totalBulk = Number(bulkVolume || 0);
        patch.bulkGrainParts = Number(bulkGrainParts || 0);
        patch.bulkSubstrateParts = Number(bulkSubstrateParts || 0);
        patch.bulkVolume = totalBulk;
        patch.bulkVolumeUnit = bulkUnit;
        patch.amountTotal = totalBulk;
        patch.amountUnit = bulkUnit;
      }

      if (amountAvailableEdit !== "" && amountAvailableEdit !== null) {
        patch.amountAvailable = Number(amountAvailableEdit);
      }

      if (stageHistory) { patch.stageDates = stageHistory.stageDates; patch.stageLocks = stageHistory.stageLocks; }

      await patchGrow(currentGrow.id, patch);
      onSaveComplete?.();
      onClose?.();
    } catch (err) {
      console.error(err);
      setFormNotice({ tone: "error", message: err?.message || "Failed to save grow." });
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  /* ---- Lists + helpers ---- */
  useEffect(() => {
    const src = Array.isArray(grows) ? grows : [];

    const activeWithRemaining = src.filter((g) => {
      const s = (g.status || "Active").toLowerCase();
      if (s !== "active") return false;

      const total = Number(g.amountTotal);
      const used = Number(g.amountUsed);

      const remNew =
        Number.isFinite(total) && total > 0
          ? Math.max(0, total - (Number.isFinite(used) ? used : 0))
          : null;

      const remLegacy = Number(g.amountAvailable);
      const remaining = Number.isFinite(remNew)
        ? remNew
        : Number.isFinite(remLegacy)
        ? remLegacy
        : 0;

      return remaining > 0;
    });

    const limited = activeWithRemaining.filter((g) => {
      const t = normalizeType(g.type || g.growType || "");
      if (t === "Bulk") return false;
      return String(g.stage) === "Colonized";
    });

    const sorted = [...limited].sort((a, b) => {
      const aStr = String(a.strain || "").toLowerCase();
      const bStr = String(b.strain || "").toLowerCase();
      if (aStr !== bStr) return aStr.localeCompare(bStr);

      const aAbbr = String(a.abbr || a.subName || "").toLowerCase();
      const bAbbr = String(b.abbr || b.subName || "").toLowerCase();
      if (aAbbr !== bAbbr) return aAbbr.localeCompare(bAbbr);

      const aDate = toDateAny(a.createdAt)?.getTime() ?? 0;
      const bDate = toDateAny(b.createdAt)?.getTime() ?? 0;
      return aDate - bDate;
    });

    setParentList(sorted);
  }, [grows]);

  useEffect(() => {
    if (mode !== "edit") return;
    if (!editingGrow) return;
    if (!Array.isArray(editingGrow.parentContributions)) return;
    if (!editingGrow.parentContributions.length) return;
    if (!parentList || !parentList.length) return;
    if (parentGrowId || (extraParents && extraParents.length)) return;

    const contribs = editingGrow.parentContributions.filter(
      (c) => c && c.parentId
    );
    if (!contribs.length) return;

    const hasParentInList = (pid) =>
      !!(parentList || []).find((p) => p.id === pid);

    const primaryIdFromDoc =
      editingGrow.parentGrowId || editingGrow.parentId || null;

    let primaryEntry =
      (primaryIdFromDoc &&
        contribs.find((c) => c.parentId === primaryIdFromDoc)) ||
      null;

    if (!primaryEntry || !hasParentInList(primaryEntry.parentId)) {
      primaryEntry =
        contribs.find((c) => hasParentInList(c.parentId)) || null;
    }

    const usable = contribs.filter((c) => hasParentInList(c.parentId));
    if (!usable.length) return;

    if (primaryEntry) {
      setParentGrowId(primaryEntry.parentId);
      const amt = Number(primaryEntry.amount);
      if (Number.isFinite(amt) && amt > 0) {
        setConsumeFromParent(String(amt));
      }
    }

    const extras = usable
      .filter((c) => !primaryEntry || c.parentId !== primaryEntry.parentId)
      .map((c) => {
        const amtNum = Number(c.amount);
        return {
          parentId: c.parentId,
          amount:
            Number.isFinite(amtNum) && amtNum > 0 ? String(amtNum) : "",
        };
      });

    setExtraParents(extras);
  }, [mode, editingGrow, parentList, parentGrowId, extraParents]);

  const availableCount = Math.floor(Number(storageMode.available || 0));
  const handleStorageChange = (e) => {
    const raw = e.target.value;
    if (storageMode.mode === "count") {
      let v = parseInt(raw, 10);
      if (!Number.isFinite(v)) v = 0;
      if (v < 1) v = 1;
      if (v > availableCount) v = availableCount;
      setUseFromStorageAmount(String(v));
    } else {
      let v = Number(raw);
      if (!Number.isFinite(v) || v < 0) v = 0;
      const max = Number(storageMode.available || 0);
      if (v > max) v = max;
      setUseFromStorageAmount(String(v));
    }
  };
  const totalStorageDeduct = useMemo(() => {
    const total = Number(useFromStorageAmount);
    return Number.isFinite(total) && total > 0
      ? storageMode.mode === "count"
        ? Math.floor(total)
        : total
      : 0;
  }, [useFromStorageAmount, storageMode.mode]);

  const handleConsumeChange = (e) => {
    let v = Number(e.target.value);
    if (!Number.isFinite(v) || v < 0) v = 0;
    if (parentGrowId) {
      const max = Number(parentRemaining || 0);
      if (v > max) {
        setConsumeWarn(
          `Requested ${v} ${consumeUnit} exceeds available ${max} ${consumeUnit}. Using maximum.`
        );
        v = max;
        window.clearTimeout(handleConsumeChange._t);
        handleConsumeChange._t = window.setTimeout(
          () => setConsumeWarn(""),
          1800
        );
      } else {
        setConsumeWarn("");
      }
    }
    setConsumeFromParent(String(v));
  };

  const handleAddExtraParent = () => {
    setExtraParents((rows) => [...rows, { parentId: "", amount: "" }]);
    setExtraParentErrors((errs) => [...errs, ""]);
  };

  const handleExtraParentChange = (index, field, value) => {
    if (field === "amount") {
      setExtraParents((rows) => {
        const next = rows.map((row) => ({ ...row }));
        const row = next[index] || { parentId: "", amount: "" };

        let v = Number(value);
        if (!Number.isFinite(v) || v < 0) v = 0;

        let msg = "";
        const parent =
          (parentList || []).find((g) => g.id === row.parentId) || null;

        if (parent) {
          const total = Number(parent.amountTotal);
          const used = Number(parent.amountUsed);
          const remNew =
            Number.isFinite(total) && total > 0
              ? Math.max(0, total - (Number.isFinite(used) ? used : 0))
              : null;
          const remLegacy = Number(parent.amountAvailable);
          const remaining = Number.isFinite(remNew)
            ? remNew
            : Number.isFinite(remLegacy)
            ? remLegacy
            : 0;
          const unit =
            parent.amountUnit ||
            parent.volumeUnit ||
            "ml";

          if (remaining > 0 && v > remaining) {
            v = remaining;
            msg = `Requested amount exceeds available ${remaining} ${unit}. Using maximum.`;
          }
        }

        row.amount = v === 0 ? "" : String(v);
        next[index] = row;

        setExtraParentErrors((errs) => {
          const out = [...errs];
          out[index] = msg;
          return out;
        });

        return next;
      });
    } else if (field === "parentId") {
      setExtraParents((rows) =>
        rows.map((row, i) =>
          i === index ? { ...row, parentId: value } : row
        )
      );
      setExtraParentErrors((errs) => {
        const out = [...errs];
        out[index] = "";
        return out;
      });
    } else {
      setExtraParents((rows) =>
        rows.map((row, i) =>
          i === index ? { ...row, [field]: value } : row
        )
      );
    }
  };

  const handleRemoveExtraParent = (index) => {
    setExtraParents((rows) => rows.filter((_, i) => i !== index));
    setExtraParentErrors((errs) => errs.filter((_, i) => i !== index));
  };

  /* ==================== RENDER ==================== */
  return (
    <>
      <style>{`
        /* Keep form controls legible and contained inside the mobile modal. */
        .grow-form { box-sizing: border-box; width: 100%; min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
        .grow-form section, .grow-form section > div { min-width: 0; }
        .grow-form .label { color: #334155 !important; font-weight: 600; }
        .dark .grow-form .label { color: #e2e8f0 !important; }
        .grow-form input.input, .grow-form select.input, .grow-form textarea.input {
          box-sizing: border-box; display: block; width: 100% !important; min-width: 0 !important; max-width: 100% !important;
          min-height: 38px; padding: .45rem .65rem; border-radius: .5rem;
          background-color: #ffffff !important; color: #0f172a !important;
          border: 1px solid #94a3b8 !important; outline-offset: 2px;
          color-scheme: light;
        }
        .dark .grow-form input.input, .dark .grow-form select.input, .dark .grow-form textarea.input {
          background-color: #0f172a !important; color: #f8fafc !important;
          border-color: #64748b !important; color-scheme: dark;
        }
        .grow-form input.input:disabled, .grow-form select.input:disabled {
          background-color: #f1f5f9 !important; color: #475569 !important;
        }
        .dark .grow-form input.input:disabled, .dark .grow-form select.input:disabled {
          background-color: #1e293b !important; color: #cbd5e1 !important;
        }
        .grow-form input::placeholder, .grow-form textarea::placeholder { color: #64748b !important; opacity: 1; }
        .dark .grow-form input::placeholder, .dark .grow-form textarea::placeholder { color: #94a3b8 !important; }
        .grow-form select option { background-color: #ffffff; color: #111827; }
        .dark .grow-form select option { background-color: #0f172a; color: #f8fafc; }
        .grow-form .chipset { display: inline-flex; flex-wrap: wrap; gap: .5rem; background: rgba(148,163,184,.1); padding: .25rem; border-radius: 9999px; }
        .grow-form .chipset button { padding: .35rem .75rem; border-radius: 9999px; font-size: .875rem; }
        .grow-form .chipset .active { background: var(--_accent-600); color: var(--_accent-on); }
      `}</style>

      <form className="grow-form rounded-xl bg-white p-3 text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100 sm:p-4" onSubmit={handleSubmit}>
        {isSopStart ? (
          <section
            data-testid="grow-form-sop-banner"
            className="mb-4 rounded-2xl border border-violet-300/60 dark:border-violet-800 bg-violet-50 dark:bg-violet-950/30 p-4"
          >
            <div className="text-xs uppercase tracking-wide text-violet-700 dark:text-violet-300">
              Direct / SOP Start
            </div>
            <div className="mt-1 text-lg font-semibold">
              {sopTemplate.title || "Workflow SOP"}
            </div>
            {sopTemplate.subtitle ? (
              <div className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">
                {sopTemplate.subtitle}
              </div>
            ) : null}
            <label className="mt-3 flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                data-testid="grow-form-generate-sop-tasks"
                checked={generateSopTasks}
                disabled={!canGenerateSopTasks}
                onChange={(event) => setGenerateSopTasks(event.target.checked)}
                className="mt-0.5 disabled:cursor-not-allowed disabled:opacity-50"
              />
              <span>
                <span className="font-medium">Create suggested SOP tasks</span>
                <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                  {canGenerateSopTasks
                    ? "Adds the template inspection and quality-gate tasks to this grow."
                    : "Suggested SOP task generation requires Cultivator or Lab."}
                </span>
              </span>
            </label>
            {!canGenerateSopTasks ? (
              <button
                type="button"
                data-testid="grow-form-sop-tasks-upgrade"
                className="mt-2 text-xs font-semibold accent-text hover:underline"
                onClick={() =>
                  onSubscriptionFeatureBlocked?.({
                    featureKey: SUBSCRIPTION_FEATURE_KEYS.SOP_GENERATED_TASKS,
                    actionLabel: "Generate suggested SOP tasks",
                  })
                }
              >
                View plans for SOP-generated tasks
              </button>
            ) : null}
          </section>
        ) : null}

        {formNotice ? (
          <div
            className={`mb-3 rounded-xl px-4 py-3 text-sm ${formNotice.tone === "error" ? "border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200" : formNotice.tone === "warning" ? "border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200" : "border border-[rgba(var(--_accent-rgb),0.35)] bg-[rgba(var(--_accent-rgb),0.10)]"}` }
          >
            {formNotice.message}
          </div>
        ) : null}
        {mode === "create" && (
          <section className="mb-2">
            <label className="label mb-1 block">Parent Source</label>
            {isSopStart ? (
              <div className="chipset">
                <span className="active px-3 py-1.5 rounded-full text-sm">
                  Direct / SOP Start
                </span>
              </div>
            ) : (
              <div className="chipset">
                {PARENT_SOURCES.map((opt) => (
                  <button
                    type="button"
                    key={opt.key}
                    className={
                      effectiveParentSource === opt.key ? "active" : ""
                    }
                    onClick={() => setParentSource(opt.key)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {mode === "create" && effectiveParentSource === "grow" && (
          <section className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="label">Parent grow</label>
              <select
                value={parentGrowId}
                onChange={(e) => setParentGrowId(e.target.value)}
                className="input"
              >
                <option value="">— Select Parent —</option>
                {parentList.map((p) => {
                  const leftPart = p.abbr ? `${p.abbr} — ` : "";
                  const label = `${leftPart}${
                    p.strain || "(no strain)"
                  } · ${getGrowDisplayType(p)} · ${p.stage}`;
                  return (
                    <option key={p.id} value={p.id}>
                      {label}
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <label className="label">Consume from Parent</label>
              <div className="flex gap-2">
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  className="input flex-1"
                  placeholder="0"
                  value={consumeFromParent}
                  onChange={handleConsumeChange}
                  disabled={!parentGrowId}
                />
                <div className="w-28">
                  <label className="label">Unit</label>
                  <select
                    className="input"
                    value={consumeUnit}
                    onChange={(e) => setConsumeUnit(e.target.value)}
                    disabled
                  >
                    {VOLUME_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="text-xs mt-1 opacity-80">
                {parentGrowId
                  ? `${parentRemaining} ${consumeUnit} left${
                      Number.isFinite(parentTotal)
                        ? ` of ${parentTotal} ${consumeUnit}`
                        : ""
                    }`
                  : "Select a parent to see availability"}
              </div>
              {consumeWarn && (
                <div
                  className="text-xs mt-1"
                  style={{ color: "#f87171" }}
                >
                  {consumeWarn}
                </div>
              )}
            </div>

            <div className="sm:col-span-2 mt-2">
              <div className="flex items-center justify-between mb-1">
                <label className="label">Additional Parents (optional)</label>
                <button
                  type="button"
                  className="text-xs px-2 py-1 rounded-full border border-slate-500/70 bg-slate-800/60 hover:bg-slate-700"
                  onClick={handleAddExtraParent}
                >
                  + Add parent
                </button>
              </div>

              {extraParents.length === 0 && (
                <div className="text-xs opacity-70">
                  Use this when a bulk tub consumes from multiple colonized
                  jars of the same strain.
                </div>
              )}

              <div className="space-y-2 mt-1">
                {extraParents.map((row, idx) => {
                  const parent = parentList.find(
                    (g) => g.id === row.parentId
                  );

                  let unit = consumeUnit || "ml";
                  let remaining = 0;
                  let total = null;

                  if (parent) {
                    const totalNum = Number(parent.amountTotal);
                    const usedNum = Number(parent.amountUsed);

                    if (Number.isFinite(totalNum) && totalNum > 0) {
                      total = totalNum;
                      remaining = Math.max(
                        0,
                        totalNum -
                          (Number.isFinite(usedNum) ? usedNum : 0)
                      );
                    } else {
                      const avail = Number(parent.amountAvailable);
                      remaining = Number.isFinite(avail)
                        ? Math.max(0, avail)
                        : 0;
                    }

                    unit =
                      parent.amountUnit ||
                      parent.volumeUnit ||
                      unit;
                  }

                  const availabilityText = parent
                    ? `${remaining} ${unit} left${
                        total !== null ? ` of ${total} ${unit}` : ""
                      }`
                    : "Select a parent to see availability";

                  return (
                    <div
                      key={idx}
                      className="flex flex-col gap-1 sm:flex-row sm:items-center"
                    >
                      <div className="flex-1">
                        <select
                          className="input"
                          value={row.parentId}
                          onChange={(e) =>
                            handleExtraParentChange(
                              idx,
                              "parentId",
                              e.target.value
                            )
                          }
                        >
                          <option value="">— Select Parent —</option>
                          {parentList
                            .filter(
                              (p) =>
                                p.id !== parentGrowId &&
                                !extraParents.some(
                                  (r, j) =>
                                    j !== idx && r.parentId === p.id
                                )
                            )
                            .map((p) => {
                              const leftPart = p.abbr
                                ? `${p.abbr} — `
                                : "";
                              const label = `${leftPart}${
                                p.strain || "(no strain)"
                              } · ${getGrowDisplayType(p)} · ${
                                p.stage
                              }`;
                              return (
                                <option key={p.id} value={p.id}>
                                  {label}
                                </option>
                              );
                            })}
                        </select>
                      </div>

                      <div className="flex flex-col sm:items-end gap-1 sm:gap-2">
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min="0"
                            step="0.1"
                            className="input w-28"
                            placeholder="0"
                            value={row.amount}
                            onChange={(e) =>
                              handleExtraParentChange(
                                idx,
                                "amount",
                                e.target.value
                              )
                            }
                          />
                          <span className="text-xs opacity-70">
                            {unit}
                          </span>
                          <button
                            type="button"
                            className="text-xs px-2 py-1 rounded-full border border-slate-600 hover:bg-slate-700"
                            onClick={() => handleRemoveExtraParent(idx)}
                          >
                            Remove
                          </button>
                        </div>
                        <div className="text-[11px] opacity-70">
                          {availabilityText}
                        </div>
                        {extraParentErrors[idx] && (
                          <div
                            className="text-[11px] mt-0.5"
                            style={{ color: "#f87171" }}
                          >
                            {extraParentErrors[idx]}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {mode === "create" && effectiveParentSource === "library" && (
          <section className="grid sm:grid-cols-3 gap-2">
            <div className="sm:col-span-3">
              <label className="label">Storage Item</label>
              <select
                className="input"
                value={libId}
                onChange={(e) => setLibId(e.target.value)}
              >
                <option value="">— Select from Storage —</option>
                {libraryItems
                  .slice()
                  .sort((a, b) =>
                    String(a.strainName || "").localeCompare(
                      String(b.strainName || "")
                    )
                  )
                  .map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.type || "Item"} — {it.strainName || "Unknown"} ·{" "}
                      {it.qty ?? 0} {it.unit || "count"} left
                    </option>
                  ))}
              </select>
            </div>

            {libId && storageMode?.ok && (
              <>
                <div>
                  <label className="label">
                    {storageMode.mode === "count"
                      ? "Items to consume (count)"
                      : "Total to use (ml)"}
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={storageMode.mode === "count" ? 1 : 0}
                    step={storageMode.mode === "count" ? 1 : 0.1}
                    max={
                      storageMode.mode === "count"
                        ? Math.floor(
                            Number(storageMode.available || 0)
                          )
                        : Number(storageMode.available || 0)
                    }
                    className="input"
                    value={useFromStorageAmount}
                    onChange={handleStorageChange}
                  />
                </div>
                <div className="flex items-end text-sm opacity-80">
                  Available:{" "}
                  <span className="ml-1 font-semibold">
                    {storageMode.available}
                  </span>{" "}
                  {storageMode.unit}
                </div>
                <div className="flex items-end text-sm opacity-80">
                  Deducting:{" "}
                  <span className="ml-1 font-semibold">
                    {totalStorageDeduct}
                  </span>{" "}
                  {storageMode.unit}
                </div>
              </>
            )}
          </section>
        )}

        <section className="grid sm:grid-cols-3 gap-2 mt-3">
          <div>
            <label className="label" htmlFor="grow-type-choice">Grow Type</label>
            <select
              id="grow-type-choice"
              className="input"
              value={typeOptions.find(t => growFormatKey(t) === growFormatKey(growFormat)) || growFormat}
              onChange={(e) => chooseGrowType(e.target.value)}
            >
              {typeOptions.map(t => <option key={growFormatKey(t)} value={t}>{t}</option>)}
            </select>
            <p className="text-xs mt-1 opacity-70">Grain Jar and Grain Bag are spawn; Bulk types are fruiting grows. Choose a recipe separately for materials.</p>
            {lifecycleMismatch && (
              <div className="text-sm text-amber-700 dark:text-amber-300 mt-2">
                This record's lifecycle differs from its grow type.
                <button type="button" className="chip ml-1" onClick={() => setGrowType(fixedCategory)}>Apply correct lifecycle</button>
              </div>
            )}
            {needsLifecycleChoice && (
              <div className="mt-2">
                <label className="label" htmlFor="grow-recipe-category">Lifecycle category (required)</label>
                <select id="grow-recipe-category" className="input" value={growType ? normalizeType(growType) : ""} onChange={e => setGrowType(e.target.value)}>
                  <option value="">Select category</option>
                  {GROW_TYPES.map(t => <option key={t} value={t}>{t === "Grain Jar" ? "Grain spawn (jar or bag)" : t === "Bulk" ? "Bulk / fruiting" : t}</option>)}
                </select>
                <p className="text-xs mt-1 opacity-70">Select the recipe or lifecycle category to keep inventory and stages correct.</p>
              </div>
            )}

          </div>

          <div>
            <label className="label">Strain</label>
            {lockStrain ? (
              <input className="input" value={strain} disabled readOnly />
            ) : (
              <select
                className="input"
                value={strainId}
                onChange={(e) => setStrainId(e.target.value)}
              >
                <option value="">— Select Strain —</option>
                {(Array.isArray(strains) ? strains : [])
                  .map((s) => ({
                    id: s.id,
                    label:
                      s.name || s.strain || "Unnamed Strain",
                  }))
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
              </select>
            )}
          </div>

          <div>
            <label className="label">Abbreviation</label>
            <input
              className="input"
              value={abbrPreview}
              readOnly
              disabled
            />
          </div>
        </section>

        {normalizeType(growType) !== "Bulk" && (
          <section className="grid sm:grid-cols-3 gap-2 mt-3">
            <div className="sm:col-span-2">
              <label className="label">Initial Volume (each child)</label>
              <input
                type="number"
                min="0"
                step="0.1"
                className="input"
                placeholder="0"
                value={ivalue}
                onChange={(e) => setIValue(e.target.value)}
              />
            </div>
            <div>
              <label className="label">Unit</label>
              <select
                className="input"
                value={ivUnit}
                onChange={(e) => setIvUnit(e.target.value)}
              >
                {VOLUME_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
          </section>
        )}

        {normalizeType(growType) === "Bulk" && (
          <section className="grid sm:grid-cols-3 gap-2 mt-3">
            <div className="sm:col-span-2">
              <label className="label">Grain : Substrate Ratio</label>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  className="input"
                  value={bulkGrainParts}
                  onChange={(e) =>
                    setBulkGrainParts(e.target.value)
                  }
                  placeholder="Grain (e.g., 1)"
                />
                <div className="flex items-center justify-center text-sm opacity-70">
                  :
                </div>
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  className="input"
                  value={bulkSubstrateParts}
                  onChange={(e) =>
                    setBulkSubstrateParts(e.target.value)
                  }
                  placeholder="Substrate (e.g., 5)"
                />
              </div>
            </div>
            <div>
              <label className="label">Bulk Volume (each child)</label>
              <input
                type="number"
                min="0"
                step="0.1"
                className="input"
                value={bulkVolume}
                onChange={(e) => setBulkVolume(e.target.value)}
                placeholder="e.g., 3000"
              />
            </div>
            <div>
              <label className="label">Unit</label>
              <select
                className="input"
                value={bulkUnit}
                onChange={(e) => setBulkUnit(e.target.value)}
              >
                {VOLUME_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
          </section>
        )}

        <section className="grid sm:grid-cols-3 gap-2 mt-3">
          {mode === "create" && (
            <div>
              <label className="label">Batch Count</label>
              <input
                type="number"
                min="1"
                step="1"
                className="input"
                value={batchCount}
                onChange={(e) =>
                  setBatchCount(e.target.value)
                }
              />
            </div>
          )}
          <div>
            <label className="label">Stage</label>
            <select
              className="input"
              value={stage}
              onChange={(e) => setStage(e.target.value)}
            >
              {allowedStagesForType(growType).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Status</label>
            <select
              className="input"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option>Active</option>
              <option>Archived</option>
              <option>Stored</option>
            </select>
          </div>
        </section>

        <section className="grid sm:grid-cols-3 gap-2 mt-3">
          <div>
            <label className="label">Created Date</label>
            <input
              type="date"
              className="input"
              value={created}
              onChange={(e) => setCreated(e.target.value)}
            />
          </div>

          <div>
            <label className="label">Recipe</label>
            <select
              className="input"
              value={recipeId}
              onChange={(e) => chooseRecipe(e.target.value)}
            >
              <option value="">Optional</option>
              {recipeId && !chosenRecipe && (
                <option value={recipeId}>{selectedRecipe?.name || recipeName || "Previously linked recipe"} (existing record)</option>
              )}
              {matchingRecipes.length > 0 && <optgroup label={`${growFormat} recipes`}>
                {matchingRecipes.map(choice => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
              </optgroup>}
              {otherRecipes.length > 0 && <optgroup label="Other cultivation recipes">
                {otherRecipes.map(choice => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
              </optgroup>}
            </select>

            {recipeId ? (
              selectedRecipeScore >= 2 ? (
                <div className="text-xs mt-1 accent-text">
                  ✓ Recipe selected for material tracking
                </div>
              ) : selectedRecipeScore === 0 ? (
                <div className="text-xs mt-1 text-amber-300">
                  ⚠ Check that this recipe matches the selected grow type
                </div>
              ) : null
            ) : (
              <div className="text-xs mt-1 text-amber-300">
                No recipe selected
              </div>
            )}

            {recipeId && (
              <div className="mt-2">
                <RecipeConsumptionPreview
                  recipeId={recipeId}
                  batchCount={Number(batchCount) || 1}
                  perChildQty={
                    normalizeType(growType) !== "Bulk"
                      ? Number(ivalue || 0)
                      : Number(bulkVolume || 0)
                  }
                  perChildUnit={
                    normalizeType(growType) !== "Bulk"
                      ? String(ivUnit || "")
                      : String(bulkUnit || "")
                  }
                />
              </div>
            )}
          </div>

          <div>
            <label className="label">{allocationChanged ? "Recipe cost at allocation" : "Recorded cost"}</label>
            <input
              type="number"
              min="0"
              step="0.01"
              className="input"
              value={cost === null ? "" : Number(cost).toFixed(2)}
              placeholder="Not recorded"
              readOnly
              disabled
            />
          </div>
        </section>

        {mode === "edit" &&
          normalizeType(growType) !== "Bulk" && (
            <section className="grid sm:grid-cols-3 gap-2 mt-3">
              <div>
                <label className="label">
                  Amount Available (legacy) — {ivUnit}
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  className="input"
                  value={amountAvailableEdit}
                  onChange={(e) =>
                    setAmountAvailableEdit(e.target.value)
                  }
                />
              </div>
              <div className="sm:col-span-2 flex items-end text-sm opacity-70">
                For older grows that still use{" "}
                <code>amountAvailable</code>.
              </div>
            </section>
          )}

        <div className="mt-4 flex gap-2">
          <button
            className="btn btn-accent"
            type="submit"
            disabled={isSubmitting}
          >
            {mode === "edit"
              ? "Save"
              : isSubmitting
              ? "Creating…"
              : "Create"}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => onClose?.()}
          >
            Cancel
          </button>
        </div>
      </form>
    </>
  );
}