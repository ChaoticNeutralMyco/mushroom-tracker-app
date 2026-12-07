// src/lib/growRecipeChoices.mjs
// Recipe ingredients, physical grow format, and lifecycle category are independent.
// Preserve canonical lifecycle categories for inventory, stages and labels.
// Internal lifecycle IDs remain stable for existing inventory and cost logic.
export const GROW_CATEGORIES = Object.freeze(["Agar", "LC", "Grain Jar", "Bulk", "Other"]);
// User-facing types are distinct even when they use the same lifecycle.
export const STANDARD_GROW_FORMATS = Object.freeze(["Agar", "LC", "Grain Jar", "Grain Bag", "Bulk", "Bulk Tub", "Bulk Bag", "Other"]);
const clean = (v) => typeof v === "string" ? v.trim() : "";
const key = (v) => clean(v).toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
const nonGrow = /\b(post production|post processing|post process|packaging|package assembly|product assembly|extraction|extract|capsules?|gumm(?:y|ies)|chocolates?|tinctures?|cleaning|sanitation)\b/;
const nonGrowName = /\b(post production|post processing|packaging|package assembly|product assembly|extraction|capsules?|gumm(?:y|ies)|chocolates?|tinctures?|sanitation)\b/;
const tagsOf = (r) => Array.isArray(r?.tags) ? r.tags : clean(r?.tags).split(/[,\n]/);
function exactCategory(value) {
  const v = key(value);
  if (["agar", "agar plate", "agar plates", "agar slant", "agar slants"].includes(v)) return "Agar";
  if (["lc", "liquid culture", "liquid cultures", "culture broth"].includes(v)) return "LC";
  if (["grain", "grain jar", "grain jars", "grain bag", "grain bags", "spawn bag", "spawn bags", "grain spawn", "spawn", "grain jar/bag", "grain jar / bag"].includes(v)) return "Grain Jar";
  if (["bulk", "bulk substrate", "substrate", "bulk tub", "bulk bag", "bulk bags", "fruiting bag", "fruiting bags", "fruiting block", "fruiting substrate"].includes(v)) return "Bulk";
  if (v === "other") return "Other";
  return null;
}
function inferCategory(value) {
  const v = key(value);
  // "Agar plate", "liquid culture" etc. are stronger than a generic
  // recipe label ("jar", "bag"), which is deliberately not a category.
  const matches = [
    [/\b(agar|plates?|slants?|mea|pda)\b/, "Agar"],
    [/\b(lc|liquid culture|culture broth|culture batch)\b/, "LC"],
    [/\b(grain|popcorn|oats?|milo|millet|rye|wbs|spawn)\b/, "Grain Jar"],
    [/\b(bulk|substrate|fruiting|all in one|tubs?|monotub|shoebox|masters mix|master's mix|coir|sawdust block)\b/, "Bulk"],
  ].filter(([pattern]) => pattern.test(v)).map(([, category]) => category);
  // Explicit full-fruiting mixture wins over a mention of grain in its name.
  if (matches.includes("Bulk") && matches.includes("Grain Jar") &&
      /\b(bulk|fruiting|all in one|grain (?:and|with) substrate)\b/.test(v) &&
      !/\b(jars?|or)\b|\//.test(v)) return "Bulk";
  return matches.length === 1 ? matches[0] : null;
}
export function classifyGrowRecipe(recipe = {}, grows = []) {
  const explicit = key(recipe.growCategory);
  const scope = key(recipe.recipeScope || recipe.scope);
  const declared = [recipe.growType, recipe.type, recipe.category];
  if (explicit === "none" || explicit === "not a grow recipe" ||
      nonGrow.test(scope) || declared.some(v => nonGrow.test(key(v)))) {
    return { eligible: false, category: null, source: "excluded" };
  }
  const fixed = fixedCategoryForFormat(recipe.growFormat);
  if (fixed) return { eligible: true, category: fixed, source: "format" };
  const chosen = exactCategory(recipe.growCategory);
  if (chosen) return { eligible: true, category: chosen, source: "assigned" };
  for (const value of declared) {
    const category = exactCategory(value) || inferCategory(value);
    if (category) return { eligible: true, category, source: "metadata" };
  }
  if ([recipe.name, recipe.servingLabel, ...tagsOf(recipe)].some(v => nonGrowName.test(key(v)))) {
    return { eligible: false, category: null, source: "excluded" };
  }
  // Existing linked grows are stronger evidence than text heuristics.
  const linked = new Set((Array.isArray(grows) ? grows : []).filter(g => recipe.id && g?.recipeId === recipe.id)
    .map(g => exactCategory(g.type || g.growType) || inferCategory(g.type || g.growType)).filter(Boolean));
  if (linked.size === 1) return { eligible: true, category: [...linked][0], source: "history" };
  if (linked.size > 1) return { eligible: true, category: null, source: "unclassified" };
  const tagged = new Set(tagsOf(recipe).map(exactCategory).filter(Boolean));
  if (tagged.size === 1) return { eligible: true, category: [...tagged][0], source: "tags" };
  if (tagged.size > 1) return { eligible: true, category: null, source: "unclassified" };
  const category = inferCategory(recipe.name) || exactCategory(recipe.servingLabel) || inferCategory(recipe.servingLabel);
  return { eligible: true, category: category || null, source: category ? "inferred" : "unclassified" };
}
export function growRecipeChoices(recipes = [], grows = []) {
  const byId = new Map();
  for (const recipe of recipes) {
    if (!recipe?.id) continue;
    const classification = classifyGrowRecipe(recipe, grows);
    if (!classification.eligible) continue;
    byId.set(recipe.id, {
      id: recipe.id,
      name: clean(recipe.name) || "Untitled recipe",
      category: classification.category,
      format: recipeGrowFormat(recipe, classification.category, grows),
      source: classification.source,
      recipe,
    });
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || String(a.id).localeCompare(String(b.id)));
}
// Standard aliases deduplicate physical grow formats without inventing recipes.
export function canonicalGrowFormat(value) {
  const text = clean(value);
  const v = key(text);
  if (!v) return "";
  if (/^(unicorn )?(grain( spawn)?|spawn) bags?$/.test(v)) return "Grain Bag";
  if (/^(unicorn )?(bulk|fruiting|substrate|all in one) bags?$/.test(v)) return "Bulk Bag";
  if (/^(unicorn )?(grow )?bags?$/.test(v)) return "Bag";
  if (/^(mono)?tubs?$|^shoebox(es)?$|^bulk tubs?$/.test(v)) return "Bulk Tub";
  if (/^(agar )?slants?$/.test(v)) return "Slant";
  if (/^(agar )?plates?$|^petri (dish|dishes|plates?)$/.test(v)) return "Agar";
  if (/^grain (jars?|spawn)$|^grain$|^gj$/.test(v)) return "Grain Jar";
  const category = exactCategory(text);
  return category || text.replace(/\s+/g, " ").replace(/\b[a-z]/g, c => c.toUpperCase()).slice(0, 60);
}
export const growFormatKey = value => key(canonicalGrowFormat(value));

export function fixedCategoryForFormat(format) {
  const f = canonicalGrowFormat(format);
  if (f === "Grain Bag") return "Grain Jar";
  if (f === "Bulk Bag" || f === "Bulk Tub") return "Bulk";
  if (f === "Slant") return "Agar";
  return GROW_CATEGORIES.includes(f) ? f : "";
}

function bagFormatForCategory(category) {
  if (category === "Grain Jar") return "Grain Bag";
  if (category === "Bulk") return "Bulk Bag";
  return "";
}

export function resolveGrowFormat(format, category) {
  const f = canonicalGrowFormat(format);
  return f === "Bag" ? bagFormatForCategory(exactCategory(category) || inferCategory(category)) || "Bag" : f;
}
export function getGrowDisplayType(grow = {}) {
  const raw = grow?.growFormat || grow?.type || grow?.growType || grow?.container;
  // Generic Bag from the preceding version is resolved with its recorded
  // lifecycle, never the current recipe name. Unknown historical bags remain Bag.
  const category = exactCategory(grow?.type || grow?.growType) || inferCategory(grow?.type || grow?.growType);
  return resolveGrowFormat(raw, category) || "Other";
}
export function recipeGrowFormat(recipe, category, grows = []) {
  if (clean(recipe.growFormat)) {
    const format = resolveGrowFormat(recipe.growFormat, category);
    // Unknown bags do not create an ambiguous option for new grows.
    return format === "Bag" ? "" : format;
  }
  // A physical container specified by the recipe name or serving label
  // takes precedence over generic category tags such as "Grain Jar".
  for (const value of [recipe.name, recipe.servingLabel, tagsOf(recipe).join(" ")]) {
    const text = key(value);
    const bag = /\b(bags?|unicorn)\b/.test(text);
    const jar = /\bjars?\b/.test(text);
    // A generic SOP mentioning both jars and bags is not a definite bag recipe.
    if (bag && !jar) return bagFormatForCategory(category);
    if (/\b(tubs?|monotubs?|shoebox(?:es)?)\b/.test(text) && !bag) return "Bulk Tub";
    if (/\bslants?\b/.test(text) && !/\bplates?\b/.test(text)) return "Slant";
    for (const [pattern, format] of [[/\bbuckets?\b/, "Bucket"], [/\bfruiting blocks?\b/, "Block"], [/\btrays?\b/, "Tray"]]) {
      if (pattern.test(text)) return format;
    }
  }
  const historical = new Map();
  for (const grow of (Array.isArray(grows) ? grows : [])) {
    if (grow?.recipeId === recipe.id && grow.growFormat) historical.set(growFormatKey(getGrowDisplayType(grow)), getGrowDisplayType(grow));
  }
  if (historical.size === 1) { const format = [...historical.values()][0]; if (format !== "Bag") return format; }
  const storedFormat = [recipe.growType, recipe.type, recipe.category].map(f => resolveGrowFormat(f, category)).find(f => ["Grain Bag", "Bulk Bag", "Bulk Tub", "Slant"].includes(f));
  return storedFormat || category || "";
}
export function uniqueGrowFormats(formats) {
  const seen = new Map();
  for (const value of formats) {
    const format = canonicalGrowFormat(value);
    if (format && !seen.has(growFormatKey(format))) seen.set(growFormatKey(format), format);
  }
  return [...seen.values()];
}
export function availableGrowFormats(choices = [], currentFormat = "") {
  // Retain the established manual categories; recipes contribute additional distinct formats.
  return uniqueGrowFormats([...STANDARD_GROW_FORMATS, ...choices.map(choice => choice.format).filter(f => f !== "Bag"), currentFormat]);
}
export function recipeMatchesFormat(choice, format) {
  return Boolean(choice?.format && growFormatKey(choice.format) === growFormatKey(format));
}
export function categoryForFormat(format, choices = [], recipeId = "") {
  // The established categories retain their original behavior regardless of recipe.
  const fixed = fixedCategoryForFormat(format);
  if (fixed) return fixed;
  const compatible = choices.filter(c => recipeMatchesFormat(c, format));
  const selected = compatible.find(c => c.id === recipeId);
  if (selected?.category) return selected.category;
  const categories = new Set(compatible.map(c => c.category).filter(Boolean));
  // Do not guess whether an ambiguous bag is grain spawn or a fruiting bag.
  return categories.size === 1 && compatible.every(c => c.category) ? [...categories][0] : "";
}

export function changeGrowFormat(choices, selection, format) {
  format = canonicalGrowFormat(format);
  const selected = choices.find(c => c.id === selection.recipeId);
  const recipeId = recipeMatchesFormat(selected, format) ? selection.recipeId : "";
  return { format, recipeId, category: categoryForFormat(format, choices, recipeId) };
}
export function changeGrowRecipe(choices, selection, recipeId) {
  const selected = choices.find(c => c.id === recipeId);
  // The user has selected a recipe, not a new physical type. In particular,
  // clearing a recipe or choosing an unrelated recipe cannot change the type.
  const category = recipeMatchesFormat(selected, selection.format)
    ? categoryForFormat(selection.format, choices, recipeId) || selection.category
    : selection.category;
  return { ...selection, recipeId, category };
}
