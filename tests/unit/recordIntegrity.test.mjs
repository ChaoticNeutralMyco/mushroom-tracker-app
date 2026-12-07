// tests/unit/recordIntegrity.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { recordedGrowCost, quoteGrowCost, summarizeGrowCosts, growAllocation, growAllocationChanged } from "../../src/lib/growCost.mjs";
import { actualHarvestDate, harvestTotals, harvestTraceFromGrow, combineHarvestTrace, traceForExistingLot, growSpecies } from "../../src/lib/harvestTrace.mjs";
import { lockedLotUnitCost, movementUnitCost, movementRevenue, outboundResidual } from "../../src/lib/inventoryAccounting.mjs";

const recipe = { id: "recipe", name: "Recipe", yieldQty: 1000, yieldUnit: "ml", items: [{ supplyId: "a", amount: 10 }] };
const prices = new Map([["a", { name: "A", cost: 2 }]]);
test("historical recorded cost is retained even if current recipe prices change", () => {
  const snapshot = quoteGrowCost(recipe, prices, {quantity:250, unit:"ml"});
  assert.equal(snapshot.amount, 5);
  prices.set("a", { cost: 10 });
  assert.equal(recordedGrowCost({cost:5,costSnapshot:snapshot}),5);
  assert.equal(quoteGrowCost(recipe, prices,{quantity:250,unit:"ml"}).amount,25);
});
test("zero is recorded and null, empty and invalid are unknown", () => {
  assert.equal(recordedGrowCost({cost:0}),0);
  for (const cost of [undefined,null,"",false,-1,NaN,"missing"]) assert.equal(recordedGrowCost({cost}),null);
  assert.deepEqual(summarizeGrowCosts([{cost:5},{cost:0},{cost:null}]),{total:5, recorded:2, missing:1});
});
test("recipe cost depends on measured volume, not one serving regardless of grow size", () => {
  const map = new Map([["a",{cost:2}]]);
  assert.equal(quoteGrowCost(recipe,map,{quantity:500,unit:"mL"}).amount,10);
  assert.equal(quoteGrowCost({...recipe,yieldQty:4,yieldUnit:"jars"},map,{quantity:500,unit:"ml"}).amount,5);
});
test("unavailable ingredient price does not create a fake zero quote", () => {
  assert.equal(quoteGrowCost(recipe,new Map(),{quantity:500,unit:"ml"}),null);
  assert.equal(quoteGrowCost(recipe,new Map([["a",{cost:0}]]),{quantity:500,unit:"ml"}).amount,0);
});
test("unrelated edits, legacy type aliases and case-insensitive units preserve the same allocation", () => {
  const prev = { type:"Grain",recipeId:"recipe",initialVolume:500,volumeUnit:"mL",stage:"Inoculated" };
  const next = { type:"Grain Jar",recipeId:"recipe",amountTotal:500,amountUnit:"ml",stage:"Colonized" };
  assert.equal(growAllocationChanged(prev,next),false);
  assert.equal(growAllocationChanged(prev,{...next,amountTotal:600}),true);
  assert.equal(growAllocation({type:"Bulk",bulkVolume:450,bulkVolumeUnit:"g"}).quantity,450);
});
test("actual harvest date uses canonical value and never updatedAt or today", () => {
  assert.equal(actualHarvestDate({stage:"Harvested",updatedAt:"2026-12-06"}),"");
  assert.equal(actualHarvestDate({stageDates:{Harvested:"2026-11-01"},harvestedAt:"2026-12-01"}),"2026-11-01");
});
test("legacy nested flushes are not lost behind empty top-level array", () => {
  const g={flushes:[],harvest:{flushes:[{date:"2026-11-01",wet:20,dry:2},{date:"2026-10-28",wet:30,dry:3}]}};
  assert.deepEqual(harvestTotals(g),{Wet:50,Dry:5});
  assert.equal(actualHarvestDate(g),"2026-11-01");
});
test("species resolution respects stored snapshot and exact linked IDs", () => {
  const strains=[{id:"a",name:"Name",scientificName:"Species A"},{id:"b",name:"Name",scientificName:"Species B"}];
  assert.equal(growSpecies({strainId:"a",strain:"Name"},strains),"Species A");
  assert.equal(growSpecies({strainId:"a",scientificName:"Original species"},strains),"Original species");
  assert.equal(growSpecies({strain:"Name"},strains),"");
});
test("mixed-source dates and species survive extraction, production, packaging and merge", () => {
  const a=harvestTraceFromGrow({stageDates:{Harvested:"2026-11-01"},scientificName:"Species A"});
  const b=harvestTraceFromGrow({stageDates:{Harvested:"2026-10-30"},scientificName:"Species B"});
  const combined=combineHarvestTrace([a,b,a]);
  assert.deepEqual(combined.harvestDates,["2026-10-30","2026-11-01"]);
  assert.equal(combined.harvestedDate,"2026-11-01");
  assert.deepEqual(combined.sourceSpecies,["Species A","Species B"]);
  for (let i=0;i<4;i++) assert.deepEqual(combineHarvestTrace([combined]),combined);
});
test("existing lots recover actual dates via linked grow IDs, not labels or modification times", () => {
  const grows=[{id:"a",stageDates:{Harvested:"2026-10-01"},scientificName:"Species A"},{id:"b",stageDates:{Harvested:"2026-10-02"},scientificName:"Species B"}];
  const lot=traceForExistingLot({originGrowIds:["a","b"],harvestedDate:"2026-12-06"},grows);
  assert.deepEqual(lot.harvestDates,["2026-10-01","2026-10-02"]);
  assert.equal(traceForExistingLot({originGrowIds:["missing"],updatedDate:"2026-12-06"},grows).harvestedDate,"");
  assert.equal(traceForExistingLot({originGrowIds:["a"],harvestDates:["2026-09-30"]},grows).harvestedDate,"2026-09-30");
});
test("locked package costs preserve zero at source and full four-decimal precision", () => {
  assert.equal(lockedLotUnitCost({package:{costPerPackage:0},unitCost:9}),0);
  assert.equal(lockedLotUnitCost({batchTotalCost:10,initialQuantity:200}),.05);
  assert.equal(lockedLotUnitCost({}),null);
  assert.equal(movementUnitCost({priceOverride:{packageUnitCost:.1234}},{unitCost:5})*10000,1234);
  assert.equal(movementUnitCost({packageUnitCost:0},{unitCost:5}),0);
});
test("ledger wins, legacy all-history residual fills only gaps and never counts inbound adjustments as sales", () => {
  const movements=[{movementType:"sell",direction:"out",quantity:3,revenue:30},{movementType:"sample",direction:"out",quantity:1},{movementType:"sell",direction:"in",quantity:8,revenue:80}];
  assert.deepEqual(outboundResidual({sold:5,sampled:1,revenue:50},movements),{sold:2,sampled:0,donated:0,destroyed:0,wasted:0,revenue:20});
  assert.equal(outboundResidual({sold:3,revenue:30},movements).revenue,0);
  assert.equal(movementRevenue({revenue:0,pricePerUnit:9,quantity:2}),0);
  assert.equal(movementRevenue({pricePerUnit:9,quantity:2}),18);
});
