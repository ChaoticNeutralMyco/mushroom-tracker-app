// tests/unit/growRecipeChoices.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { GROW_CATEGORIES, STANDARD_GROW_FORMATS, fixedCategoryForFormat, classifyGrowRecipe, growRecipeChoices, canonicalGrowFormat, availableGrowFormats, getGrowDisplayType, recipeMatchesFormat, categoryForFormat, changeGrowFormat, changeGrowRecipe } from "../../src/lib/growRecipeChoices.mjs";
import { growAllocation } from "../../src/lib/growCost.mjs";
import { allowedStagesForType } from "../../src/lib/growFilters.js";

test("sandbox cultivation recipes become choices with the original lifecycle categories", () => {
  const recipes = [
    {id:"1",name:"Demo agar batch"}, {id:"2",name:"Demo culture batch"},
    {id:"3",name:"Demo grain batch"}, {id:"4",name:"Demo bulk recipe 1"},
  ];
  const choices = growRecipeChoices(recipes);
  assert.deepEqual(Object.fromEntries(choices.map(c => [c.id,c.category])), {"1":"Agar","2":"LC","3":"Grain Jar","4":"Bulk"});
  for (const c of choices) assert.ok(GROW_CATEGORIES.includes(c.category));
});

test("grain recipes share one Grain Jar format but retain separate recipe IDs", () => {
  const choices = growRecipeChoices(["Oats", "Popcorn", "Rye", "Millet"].map(name => ({id:name,name:name+" grain jars"})));
  assert.equal(availableGrowFormats(choices).filter(f => f === "Grain Jar").length, 1);
  assert.equal(choices.filter(c => recipeMatchesFormat(c,"Grain Jar")).length, 4);
  assert.equal(new Set(choices.map(c => c.id)).size, 4);
  assert.ok(choices.every(c => c.category === "Grain Jar" && c.format === "Grain Jar"));
});

test("post-production and explicitly excluded recipes never appear in new grow list", () => {
  const recipes = [
    {id:"p",name:"Agar-based product",recipeScope:"post-production",growCategory:"Agar"},
    {id:"n",name:"Rye grain",growCategory:"none"},
    {id:"a",name:"Demo package assembly"},
    {id:"c",name:"House blend",servingLabel:"capsules"},
    {id:"b",name:"Demo product assembly",recipeScope:"post-production"},
    {id:"g",name:"Malt extract agar"},
  ];
  assert.deepEqual(growRecipeChoices(recipes).map(c => c.id),["g"]);
});

test("explicit user-assigned category takes precedence over name, tags and linked records", () => {
  assert.deepEqual(classifyGrowRecipe({id:"a",name:"Agar",tags:["grain"],growCategory:"Bulk"},[{recipeId:"a",type:"LC"}]),{eligible:true,category:"Bulk",source:"assigned"});
});

test("SOP categories and legacy aliases normalize without altering stored recipes", () => {
  for (const [category,expected] of [["Grain","Grain Jar"],["Liquid Culture","LC"],["Agar","Agar"],["Bulk","Bulk"],["Other","Other"]]) {
    const recipe = Object.freeze({id:"sop",name:"House recipe",category,recipeScope:"production"});
    assert.equal(classifyGrowRecipe(recipe).category,expected);
    assert.equal(recipe.category,category);
  }
});

test("legacy linked grow category works even for recipes with generic names", () => {
  const recipe={id:"r",name:"House recipe"};
  assert.deepEqual(classifyGrowRecipe(recipe,[{recipeId:"r",type:"Grain"},{recipeId:"r",type:"Grain Jar"},{recipeId:"different",type:"LC"}]),{eligible:true,category:"Grain Jar",source:"history"});
});

test("conflicting linked history and ambiguous names require an explicit category", () => {
  const recipe={id:"r",name:"Agar and liquid culture",servingLabel:"jars"};
  assert.equal(classifyGrowRecipe(recipe,[{recipeId:"r",type:"Agar"},{recipeId:"r",type:"LC"}]).category,null);
  assert.equal(classifyGrowRecipe(recipe).category,null);
  assert.equal(growRecipeChoices([recipe])[0].format,"");
});

test("generic containers alone must not guess the lifecycle category", () => {
  for (const name of ["Jar mix","Bag blend","House blend"]) {
    assert.equal(classifyGrowRecipe({name,servingLabel:"jars"}).category,null);
  }
  assert.equal(classifyGrowRecipe({name:"House blend",servingLabel:"agar dishes"}).category,"Agar");
  assert.equal(classifyGrowRecipe({name:"House blend",servingLabel:"tubs"}).category,"Bulk");
});

test("legacy tags and duplicate recipe names retain distinct IDs", () => {
  const choices=growRecipeChoices([{id:"a",name:"Home recipe",tags:"liquid culture, starter"},{id:"b",name:"Home recipe",tags:["grain"]},{name:"no ID"}]);
  assert.deepEqual(choices.map(({id,category})=>({id,category})),[{id:"a",category:"LC"},{id:"b",category:"Grain Jar"}]);
  assert.equal(changeGrowRecipe(choices,{format:"Grain Jar",category:"Grain Jar",recipeId:""},"b").recipeId,"b");
});

test("changing physical grow type never auto-selects an ingredient recipe", () => {
  const choices = growRecipeChoices([{id:"grain",name:"Oats grain jars"},{id:"bag",name:"Bulk Unicorn bag"}]);
  assert.deepEqual(changeGrowFormat(choices,{format:"Grain Jar",category:"Grain Jar",recipeId:"grain"},"Bulk Bag"),{format:"Bulk Bag",category:"Bulk",recipeId:""});
  assert.deepEqual(changeGrowRecipe(choices,{format:"Bulk Bag",category:"Bulk",recipeId:"bag"},""),{format:"Bulk Bag",category:"Bulk",recipeId:""});
  assert.deepEqual(changeGrowRecipe(choices,{format:"Grain Jar",category:"Grain Jar",recipeId:""},"bag"),{format:"Grain Jar",category:"Grain Jar",recipeId:"bag"});
});

test("grain bags, grain jars and fruiting bags are distinct reusable types", () => {
  const choices=growRecipeChoices([{id:"o",name:"Oat grain jars"},{id:"g",name:"Rye Unicorn bag",category:"Grain Jar",tags:["grain jar"]},{id:"p",name:"Popcorn grain bag"},{id:"b",name:"Bulk Unicorn bag"},{id:"m",name:"Masters mix bags"},{id:"t",name:"Fruiting tub"}]);
  const formats=availableGrowFormats(choices);
  for (const format of ["Grain Jar","Grain Bag","Bulk Bag","Bulk Tub"]) assert.equal(formats.filter(f=>f===format).length,1);
  assert.ok(!formats.includes("Bag"));
  assert.deepEqual(choices.filter(c=>recipeMatchesFormat(c,"Grain Bag")).map(c=>c.id),["p","g"]);
  assert.equal(choices.filter(c=>recipeMatchesFormat(c,"Bulk Bag")).length,2);
  assert.equal(choices.find(c=>c.id==="g").category,"Grain Jar");
  assert.equal(choices.find(c=>c.id==="b").category,"Bulk");
  assert.equal(categoryForFormat("Grain Bag",choices),"Grain Jar");
  assert.equal(categoryForFormat("Bulk Bag",choices),"Bulk");
});

test("plain Unicorn bag does not guess whether it contains spawn or substrate", () => {
  const choices=growRecipeChoices([{id:"u",name:"Unicorn Bag"},{id:"old",name:"Bag recipe",growFormat:"Bag"}]);
  assert.ok(choices.every(c=>c.format==="" && c.category===null));
  assert.ok(!availableGrowFormats(choices).includes("Bag"));
});

test("standard types exist before any recipe is created", () => {
  assert.deepEqual(availableGrowFormats(),STANDARD_GROW_FORMATS);
  assert.deepEqual(changeGrowFormat([], {format:"Agar",category:"Agar",recipeId:""},"Grain Bag"),{format:"Grain Bag",category:"Grain Jar",recipeId:""});
});

test("wrong recipe cannot change the fixed grain bag lifecycle", () => {
  const choices=growRecipeChoices([{id:"b",name:"Bulk bag"},{id:"g",name:"Millet grain bag"}]);
  const selection={format:"Grain Bag",category:"Grain Jar",recipeId:""};
  assert.deepEqual(changeGrowRecipe(choices,selection,"b"),{...selection,recipeId:"b"});
  assert.deepEqual(changeGrowRecipe(choices,selection,"g"),{...selection,recipeId:"g"});
});

test("grain bag and grain jar share stage and material allocation logic", () => {
  const grow={recipeId:"r",amountTotal:3,amountUnit:"count"};
  const jar={...grow,type:fixedCategoryForFormat("Grain Jar"),growFormat:"Grain Jar"};
  const bag={...grow,type:fixedCategoryForFormat("Grain Bag"),growFormat:"Grain Bag"};
  assert.deepEqual(growAllocation(jar),growAllocation(bag));
  assert.deepEqual(allowedStagesForType(jar.type),allowedStagesForType(bag.type));
  assert.equal(getGrowDisplayType(jar),"Grain Jar");
  assert.equal(getGrowDisplayType(bag),"Grain Bag");
});

test("a full fruiting mixture with grain and substrate is bulk, not grain spawn", () => {
  for(const name of ["Grain and substrate bag","All-in-one bag","Fruiting bag","Bulk grain bag","Grain with substrate tub"]) {
    const c=growRecipeChoices([{id:"r",name}])[0];
    assert.equal(c.category,"Bulk",name);
    assert.equal(c.format,name.endsWith("tub")?"Bulk Tub":"Bulk Bag",name);
  }
});

test("explicit format takes precedence over obsolete conflicting recipe category", () => {
  const choices=growRecipeChoices([{id:"bag",name:"Legacy",growFormat:"Grain Bag",growCategory:"Bulk"},{id:"bulk",name:"Legacy bulk",growFormat:"Bulk Bag",growCategory:"Grain Jar"}]);
  assert.equal(choices.find(c=>c.id==="bag").category,"Grain Jar");
  assert.equal(choices.find(c=>c.id==="bulk").category,"Bulk");
});

test("explicit and custom physical types are reusable case-insensitively", () => {
  const choices = growRecipeChoices([{id:"a",name:"Recipe A",growFormat:"Bucket",growCategory:"Bulk"},{id:"b",name:"Recipe B",growFormat:"bucket",growCategory:"Bulk"},{id:"c",name:"Recipe C",growFormat:"Unicorn bags",growCategory:"Grain Jar"}]);
  assert.equal(availableGrowFormats(choices).filter(f=>f==="Bucket").length,1);
  assert.equal(choices.filter(c=>recipeMatchesFormat(c,"BUCKET")).length,2);
  assert.equal(categoryForFormat("Bucket",choices),"Bulk");
  assert.equal(canonicalGrowFormat("unicorn bags"),"Bag");
  assert.equal(choices.find(c=>c.id==="c").format,"Grain Bag");
  assert.equal(classifyGrowRecipe({name:"Recipe",growFormat:"grain jar"}).category,"Grain Jar");
  assert.equal(classifyGrowRecipe({name:"Recipe",growFormat:"Tub"}).category,"Bulk");
});

test("record display uses physical format while preserving stored lifecycle", () => {
  const grow=Object.freeze({type:"Grain Jar",growFormat:"Bag",recipeId:"r"});
  assert.equal(getGrowDisplayType(grow),"Grain Bag");
  assert.equal(getGrowDisplayType({type:"Bulk",growFormat:"Bag"}),"Bulk Bag");
  assert.equal(getGrowDisplayType({type:"Bag"}),"Bag");
  assert.equal(getGrowDisplayType({type:"Grain Bag"}),"Grain Bag");
  assert.equal(getGrowDisplayType({type:"Bulk",growFormat:"Tub"}),"Bulk Tub");
  assert.equal(grow.type,"Grain Jar");
  assert.equal(getGrowDisplayType({type:"Bulk"}),"Bulk");
  assert.equal(getGrowDisplayType({growType:"Grain"}),"Grain Jar");
  assert.deepEqual(GROW_CATEGORIES,["Agar","LC","Grain Jar","Bulk","Other"]);
});

test("post-production cannot create a grow format even when explicitly set", () => {
  const choices=growRecipeChoices([{id:"x",name:"Packaging",growFormat:"Bottle",recipeScope:"post-production"},{id:"s",name:"Agar slant"}]);
  assert.ok(!availableGrowFormats(choices).includes("Bottle"));
  assert.ok(availableGrowFormats(choices).includes("Slant"));
  assert.equal(categoryForFormat("Slant",choices),"Agar");
});

test("other physical containers are discovered without recipe-name duplicates", () => {
  const choices = growRecipeChoices([{id:"a", name:"Bulk bucket recipe"},{id:"b",name:"Substrate buckets"},{id:"c",name:"Fruiting block substrate"}]);
  assert.equal(availableGrowFormats(choices).filter(f => f === "Bucket").length, 1);
  assert.equal(categoryForFormat("Bucket",choices),"Bulk");
  assert.ok(availableGrowFormats(choices).includes("Block"));
});

test("legacy bag recipes resolve by recorded category without rewriting data", () => {
  const spawn=Object.freeze({id:"g",name:"Bag",growFormat:"Bag",growCategory:"Grain Jar"});
  const bulk=Object.freeze({id:"b",name:"Bag",growFormat:"Bag",growCategory:"Bulk"});
  const choices=growRecipeChoices([spawn,bulk]);
  assert.equal(choices.find(c=>c.id==="g").format,"Grain Bag");
  assert.equal(choices.find(c=>c.id==="b").format,"Bulk Bag");
  assert.equal(spawn.growFormat,"Bag");
  assert.equal(bulk.growFormat,"Bag");
});
