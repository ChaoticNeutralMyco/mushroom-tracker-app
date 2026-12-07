// src/components/recipes/SopWorkflowToolkit.jsx
// sop-v52-reconnect-workflow-toolkit
import React, { useEffect, useMemo, useState } from "react";
import {
  Calculator,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Download,
  FileText,
  LockKeyhole,
  PlayCircle,
  PlusCircle,
  Printer,
  ShieldCheck,
  Sprout,
} from "lucide-react";
import { db, auth } from "../../firebase-config";
import { collection, doc, onSnapshot, setDoc, writeBatch } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { canonicalUnit, formatAmount, roundRecipeQuantity, isWholeCountUnit } from "../../lib/units";
import { printElementBySelector } from "../../lib/sopPrint";
import { SUBSCRIPTION_FEATURE_KEYS } from "../../lib/subscriptionPlans.js";

const RUN_LOG_ROWS = [
  "Batch / session ID",
  "Culture source / parent grow",
  "Operator",
  "Start date / time",
  "Actual materials used",
  "Deviations from SOP",
  "QC observations",
  "Follow-up / quarantine notes",
];

function recipeScopeLabel(value = "") {
  return String(value || "").toLowerCase() === "post-production"
    ? "Post Production"
    : "Production";
}

function todayStamp() {
  return new Date().toISOString().slice(0, 10);
}

function cleanFileName(value = "sop") {
  return String(value || "sop")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "sop";
}

function downloadTextFile(filename, content) {
  if (typeof document === "undefined") return;

  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");

  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();

  window.setTimeout(() => URL.revokeObjectURL(url), 250);
}

function CalculatorResultCard({ label, value, hint }) {
  return (
    <div className="rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950/40 p-3">
      <div className="text-xs uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
        {label}
      </div>
      <div className="mt-2 text-lg font-semibold">{value}</div>
      {hint ? (
        <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{hint}</div>
      ) : null}
    </div>
  );
}

function buildWorkflowSopText(template, checklists, calculatorMeta, calculatorRows) {
  const tags = (template?.tags || []).join(", ") || "none";
  const checklistText = (checklists || [])
    .map(
      (section) =>
        `${section.title}\n${(section.items || []).map((item) => `- [ ] ${item}`).join("\n")}`
    )
    .join("\n\n");

  const calculatorText = (calculatorRows || [])
    .map(([label, value, hint]) => `- ${label}: ${value}${hint ? ` (${hint})` : ""}`)
    .join("\n");

  return [
    "CHAOTIC NEUTRAL MYCOLOGY SOP PACKET",
    `Generated: ${todayStamp()}`,
    "",
    `Title: ${template?.title || "Workflow SOP"}`,
    `Category: ${template?.category || "Workflow"}`,
    `Scope: ${recipeScopeLabel(template?.recipeScope)}`,
    `Default yield: ${formatAmount(template?.yield || 0)} ${template?.servingLabel || "units"}`,
    `Tags: ${tags}`,
    "",
    "SUMMARY",
    template?.summary || "",
    "",
    "WORKFLOW INSTRUCTIONS",
    template?.instructions || "No instructions saved.",
    "",
    "CLEAN-WORK CHECKLISTS",
    checklistText || "No checklist items saved.",
    "",
    "CURRENT CALCULATOR SNAPSHOT",
    `${calculatorMeta?.label || "Calculator"}: ${calculatorMeta?.description || ""}`,
    calculatorText || "No calculator output available.",
    "",
    "RUN LOG",
    ...RUN_LOG_ROWS.map((row) => `${row}: ________________________________________________`),
    "",
    "SIGNOFF",
    "Reviewed by: ____________________________",
    "Date: ____________________________",
    "",
  ].join("\n");
}

function SopPrintDocument({ template, checklists, calculatorMeta, calculatorRows }) {
  if (!template) return null;

  return (
    <section
      className="sop-print-document"
      aria-hidden="true"
      style={{ position: "fixed", left: "-10000px", top: 0, width: "8.5in", pointerEvents: "none" }}
    >
      <div className="sop-print-header">
        <div className="sop-print-kicker">Chaotic Neutral Mycology SOP Packet</div>
        <h1>{template.title}</h1>
        <p>{template.subtitle}</p>

        <div className="sop-print-meta-grid">
          <div>
            <strong>Category</strong>
            <span>{template.category || "Workflow"}</span>
          </div>
          <div>
            <strong>Scope</strong>
            <span>{recipeScopeLabel(template.recipeScope)}</span>
          </div>
          <div>
            <strong>Default yield</strong>
            <span>
              {formatAmount(template.yield)} {template.servingLabel || "units"}
            </span>
          </div>
          <div>
            <strong>Generated</strong>
            <span>{todayStamp()}</span>
          </div>
        </div>

        <div className="sop-print-badge-row">
          {(template.tags || []).map((tag) => (
            <span key={tag}>{tag}</span>
          ))}
        </div>
      </div>

      <section className="sop-print-section sop-print-page-break-avoid">
        <h2>Summary</h2>
        <p>{template.summary}</p>
      </section>

      <section className="sop-print-section">
        <h2>Workflow Instructions</h2>
        <pre>{template.instructions || "No instructions saved."}</pre>
      </section>

      <section className="sop-print-section">
        <h2>Clean-Work Checklists</h2>
        <div className="sop-print-checklists">
          {(checklists || []).map((section) => (
            <div className="sop-print-checklist sop-print-page-break-avoid" key={section.id}>
              <h3>{section.title}</h3>
              <ul>
                {(section.items || []).map((item) => (
                  <li key={item}>☐ {item}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section className="sop-print-section sop-print-page-break-avoid">
        <h2>Current Calculator Snapshot</h2>
        <p>
          <strong>{calculatorMeta?.label}</strong>: {calculatorMeta?.description}
        </p>
        <table className="sop-print-table">
          <thead>
            <tr>
              <th>Metric</th>
              <th>Value</th>
              <th>Note</th>
            </tr>
          </thead>
          <tbody>
            {(calculatorRows || []).map(([label, value, hint]) => (
              <tr key={label}>
                <td>{label}</td>
                <td>{value}</td>
                <td>{hint || ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="sop-print-section sop-print-page-break-avoid">
        <h2>Run Log</h2>
        <table className="sop-print-table">
          <tbody>
            {RUN_LOG_ROWS.map((row) => (
              <tr key={row}>
                <th>{row}</th>
                <td className="sop-print-lines" />
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="sop-print-section sop-print-page-break-avoid">
        <h2>Review / Signoff</h2>
        <div className="sop-print-signoff">
          <div>
            <strong>Reviewed by</strong>
            <span />
          </div>
          <div>
            <strong>Date</strong>
            <span />
          </div>
          <div>
            <strong>Version / revision</strong>
            <span />
          </div>
        </div>
      </section>

      <p className="sop-print-disclaimer">
        Planning and documentation tool only. Follow your validated equipment, sanitation,
        and applicable compliance procedures.
      </p>
    </section>
  );
}

export default function SopWorkflowToolkit({
  recipes = [],
  supplies = [],
  onUseTemplate,
  onStartGrowFromTemplate,
  canUseSopWorkflows = true,
  canGenerateSopTasks = true,
  onSubscriptionFeatureBlocked = () => false,
}) {
  const [showSopToolkit, setShowSopToolkit] = useState(true);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState("");
  const [workflows, setWorkflows] = useState([]);
  const [uid, setUid] = useState(null);
  const [draft, setDraft] = useState(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [calculatorId, setCalculatorId] = useState("");
  const [target, setTarget] = useState("");
  useEffect(() => onAuthStateChanged(auth, user => {
    setUid(user?.uid || null); setWorkflows([]); setDraft(null); setSelectedWorkflowId(""); setNotice("");
  }), []);
  useEffect(() => {
    if (!uid) return;
    return onSnapshot(collection(db, "users", uid, "settings"), snap => {
      setWorkflows(snap.docs.filter(d => d.data().kind === "userWorkflow").map(d => ({...d.data(), id:d.id})));
    }, error => setNotice(error.message));
  }, [uid]);
  const activeWorkflows = workflows.filter(w => !w.archived);
  const selectedWorkflowTemplate = activeWorkflows.find(w => w.id === selectedWorkflowId);
  const checklists = selectedWorkflowTemplate?.checklists || [];
  const blank = () => ({title:"", subtitle:"", summary:"", category:"Agar", recipeScope:"production", yield:1, servingLabel:"", instructions:"", tagsText:"", checklistText:"", taskText:""});
  const editWorkflow = (w, duplicate = false) => {
    if (!requestWorkflowAccess("Build a workflow")) return;
    setDraft(w ? {...blank(), ...w, id: duplicate ? undefined : w.id, revision: duplicate ? 0 : w.revision, title: duplicate ? w.title + " (copy)" : w.title,
      tagsText:(w.tags || []).join(", "), checklistText:(w.checklistItems || []).map(x=>x.label).join("\n"),
      taskText:(w.taskTemplates || []).map(x=>x.title+" | "+x.dueOffsetDays).join("\n")} : blank());
    setNotice("");
  };
  const saveWorkflow = async () => {
    if (!uid || !draft || busy || !requestWorkflowAccess("Save workflow")) return;
    if (!draft.title.trim() || !draft.instructions.trim() || !(Number.isFinite(Number(draft.yield)) && Number(draft.yield)>0)) {setNotice("Enter a title, positive yield and instructions."); return;}
    const lines = text => String(text || "").split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    const checklistItems = lines(draft.checklistText).map((label,i)=>({id:"check-"+i,label,stage:"General",category:"Workflow",detail:""}));
    const taskTemplates = lines(draft.taskText).map((line,i)=>{const [title,days] = line.split("|");return {id:"task-"+i,title:title.trim(),stage:"General",dueOffsetDays:Math.max(0,Number(days)||0),notes:""};});
    const record = {kind:"userWorkflow",title:draft.title.trim(),recipeName:draft.title.trim(),subtitle:draft.subtitle,summary:draft.summary,category:draft.category,recipeScope:draft.recipeScope,yield:Number(draft.yield),servingLabel:draft.servingLabel,instructions:draft.instructions,tags:draft.tagsText.split(",").map(x=>x.trim()).filter(Boolean),checklistItems,taskTemplates,checklists:checklistItems.length?[{id:"workflow",title:"Workflow checklist",items:checklistItems.map(x=>x.label)}]:[],growDefaults:{type:draft.category,stage:"Inoculated",status:"Active"},archived:false,revision:Number(draft.revision||0)+1,updatedAt:new Date().toISOString()};
    setBusy(true);
    try {
      // Each revision is a separate record so existing references remain valid.
      const saved = doc(collection(db,"users",uid,"settings"));
      const batch = writeBatch(db);
      batch.set(saved,record);
      if(draft.id) batch.set(doc(db,"users",uid,"settings",draft.id),{archived:true},{merge:true});
      await batch.commit();
      setSelectedWorkflowId(saved.id); setDraft(null); setNotice("Workflow saved.");
    } catch(e){setNotice(e.message);} finally{setBusy(false);}
  };
  const archiveWorkflow = async () => {
    if (!uid || !selectedWorkflowTemplate || !requestWorkflowAccess("Archive workflow")) return;
    try {await setDoc(doc(db,"users",uid,"settings",selectedWorkflowId),{archived:true},{merge:true});setSelectedWorkflowId("");} catch(e){setNotice(e.message);}
  };
  const selectedRecipe = recipes.find(r=>r.id===calculatorId);
  const baseYield = Number(selectedRecipe?.yieldQty ?? selectedRecipe?.yield);
  const wholeYield = isWholeCountUnit(selectedRecipe?.servingLabel || selectedRecipe?.yieldUnit);
  const validTarget = Number(target)>0 && baseYield>0 && Number.isFinite(Number(target)) && (!wholeYield || Number.isInteger(Number(target)));
  const activeCalculatorMeta = {label:selectedRecipe?.name || "Saved recipe",description:validTarget ? "Scaled to "+target+" "+(selectedRecipe.servingLabel||"units") : "Select a saved recipe and target yield."};
  const activeCalculatorRows = useMemo(()=>{
    if(!selectedRecipe || !validTarget) return [];
    const grouped = new Map();
    for(const item of selectedRecipe.items || []){
      const id = item.supplyId || item.id;
      const supply = supplies.find(x=>x.id===id);
      const unit = supply?.unit || item.unit || "";
      const amount = Number(item.amount)*Number(target)/baseYield;
      if(!Number.isFinite(amount) || amount<0) continue;
      const need = roundRecipeQuantity(amount, unit);
      const current=grouped.get(id) || {name:supply?.name||item.name||id, unit, need:0, supply};
      current.need+=need; grouped.set(id,current);
    }
    return Array.from(grouped.values()).map(row=>{
      const stock=row.supply?.quantity ?? row.supply?.qty ?? row.supply?.q;
      const available=stock == null ? null : Number(stock);
      const price=row.supply?.cost;
      return [row.name, formatAmount(row.need)+" "+row.unit, (available===null||!Number.isFinite(available)?"Stock unknown":formatAmount(available)+" available · "+formatAmount(Math.max(0,row.need-available))+" short")+(price==null||!Number.isFinite(Number(price))?" · Cost unknown":" · $"+(Number(price)*row.need).toFixed(2))];
    });
  },[selectedRecipe,validTarget,target,baseYield,supplies]);
  const exportSelectedWorkflow = () => {
    if (!selectedWorkflowTemplate) return;

    downloadTextFile(
      `${cleanFileName(selectedWorkflowTemplate.title)}-${todayStamp()}.txt`,
      buildWorkflowSopText(
        selectedWorkflowTemplate,
        checklists,
        activeCalculatorMeta,
        activeCalculatorRows
      )
    );
  };

  const printSelectedWorkflow = () => {
    if (!selectedWorkflowTemplate) return;
    printElementBySelector(
      ".sop-print-document",
      `${selectedWorkflowTemplate.title || "Workflow SOP"} - SOP Packet`
    );
  };

  const requestWorkflowAccess = (actionLabel) => {
    if (canUseSopWorkflows) return true;

    onSubscriptionFeatureBlocked?.({
      featureKey: SUBSCRIPTION_FEATURE_KEYS.SOP_WORKFLOWS,
      actionLabel,
    });
    return false;
  };

  const useSelectedWorkflowInRecipe = () => {
    if (!selectedWorkflowTemplate) return;
    if (!requestWorkflowAccess("Create a recipe from an SOP template")) return;
    onUseTemplate?.(selectedWorkflowTemplate);
  };

  const startGrowFromSelectedWorkflow = () => {
    if (!selectedWorkflowTemplate) return;
    if (!requestWorkflowAccess("Start a new grow from an SOP template")) return;
    onStartGrowFromTemplate?.(selectedWorkflowTemplate);
  };

  return (
    <>
      <div data-testid="sop-workflow-toolkit" className="bg-white dark:bg-zinc-900 p-4 md:p-5 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-xs space-y-4">
        <button
          type="button"
          data-testid="sop-toolkit-toggle"
          onClick={() => setShowSopToolkit((prev) => !prev)}
          className="w-full flex items-start justify-between gap-3 text-left"
        >
          <div>
            <div className="flex items-center gap-2">
              <Sprout size={20} className="accent-text" />
              <h3 className="text-xl font-semibold">Workflow / SOP Toolkit</h3>
            </div>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1 max-w-3xl">
              Additive planning tools for standardized cultivation recipes, clean-work habits,
              and batch calculations. These do not change grow lifecycle behavior.
            </p>
          </div>
          <span className="mt-1">
            {showSopToolkit ? <ChevronDown size={20} /> : <ChevronRight size={20} />}
          </span>
        </button>

        {showSopToolkit && (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950/30 p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileText size={18} className="accent-text" />
                  <div>
                    <h4 className="font-semibold">Workflow templates</h4>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Start a recipe or a new grow from a reusable SOP shell, then print a run packet.
                    </p>
                  </div>
                </div>
                <select
                  data-testid="sop-template-select"
                  value={selectedWorkflowId}
                  onChange={(e) => setSelectedWorkflowId(e.target.value)}
                  className="rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-2 text-sm"
                >
                  <option value="">Select saved workflow</option>
                  {activeWorkflows.map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap gap-2">
                <button className="btn btn-accent" onClick={()=>editWorkflow()}>New Workflow / SOP</button>
                {selectedWorkflowTemplate && <><button className="btn" onClick={()=>editWorkflow(selectedWorkflowTemplate)}>Edit / new revision</button><button className="btn" onClick={()=>editWorkflow(selectedWorkflowTemplate,true)}>Duplicate</button><button className="btn" onClick={archiveWorkflow}>Archive</button></>}
              </div>
              {notice && <p role="status" className="text-sm">{notice}</p>}
              {draft && <div className="grid gap-2 rounded-xl border p-3">
                {["title","subtitle","summary","servingLabel","tagsText"].map(key=><label key={key} className="text-sm">{({title:"Title",subtitle:"Subtitle",summary:"Summary",servingLabel:"Yield unit",tagsText:"Tags (comma separated)"})[key]}<input className="w-full border rounded p-2 bg-transparent" value={draft[key]} onChange={e=>setDraft({...draft,[key]:e.target.value})}/></label>)}
                <label>Category<select className="w-full border rounded p-2 bg-transparent" value={draft.category} onChange={e=>setDraft({...draft,category:e.target.value})}>{["Agar","LC","Grain Jar","Bulk","Other"].map(x=><option key={x}>{x}</option>)}</select></label>
                <label>Scope<select className="w-full border rounded p-2 bg-transparent" value={draft.recipeScope} onChange={e=>setDraft({...draft,recipeScope:e.target.value})}><option value="production">Production</option><option value="post-production">Post Production</option></select></label>
                <label>Default yield<input type="number" min="0.0001" className="w-full border rounded p-2 bg-transparent" value={draft.yield} onChange={e=>setDraft({...draft,yield:e.target.value})}/></label>
                {["instructions","checklistText","taskText"].map(key=><label key={key}>{({instructions:"Workflow instructions",checklistText:"Checklist (one item per line)",taskText:"Tasks (one per line: title | days after start)"})[key]}<textarea rows={5} className="w-full border rounded p-2 bg-transparent" value={draft[key]} onChange={e=>setDraft({...draft,[key]:e.target.value})}/></label>)}
                <div className="flex gap-2"><button className="btn btn-accent" disabled={busy} onClick={saveWorkflow}>Save SOP</button><button className="btn" onClick={()=>setDraft(null)}>Cancel</button></div>
              </div>}
              {!selectedWorkflowTemplate && !draft && <p className="text-sm opacity-70">Create your first workflow. No templates are automatically loaded.</p>}
              {selectedWorkflowTemplate ? (
                <div className="space-y-3">
                  <div>
                    <div data-testid="sop-template-title" className="text-lg font-semibold">
                      {selectedWorkflowTemplate.title}
                    </div>
                    <p
                      data-testid="sop-template-summary"
                      className="text-sm text-zinc-600 dark:text-zinc-400 mt-1"
                    >
                      {selectedWorkflowTemplate.subtitle}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {(selectedWorkflowTemplate.tags || []).map((tag) => (
                      <span
                        key={tag}
                        className="text-xs px-2 py-0.5 rounded-full bg-zinc-200 dark:bg-zinc-800"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>

                  <div className="rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-3 text-sm text-zinc-700 dark:text-zinc-200">
                    {selectedWorkflowTemplate.summary}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm">
                    <div className="rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 p-2">
                      <div className="text-xs opacity-70">Category</div>
                      <div className="font-medium">{selectedWorkflowTemplate.category}</div>
                    </div>
                    <div className="rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 p-2">
                      <div className="text-xs opacity-70">Default yield</div>
                      <div className="font-medium">
                        {formatAmount(selectedWorkflowTemplate.yield)} {selectedWorkflowTemplate.servingLabel}
                      </div>
                    </div>
                    <div className="rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 p-2">
                      <div className="text-xs opacity-70">Scope</div>
                      <div className="font-medium">
                        {recipeScopeLabel(selectedWorkflowTemplate.recipeScope)}
                      </div>
                    </div>
                  </div>

                  {!canUseSopWorkflows ? (
                    <div
                      data-testid="sop-workflow-upgrade-hint"
                      className="flex flex-col gap-2 rounded-xl border border-violet-200 bg-violet-50 p-3 text-sm text-violet-950 dark:border-violet-900/60 dark:bg-violet-950/30 dark:text-violet-100 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex items-start gap-2">
                        <LockKeyhole size={17} className="mt-0.5 shrink-0" />
                        <span>
                          Starting new SOP recipes and grows requires Cultivator or Lab.
                          You can still review, print, and export the templates.
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn shrink-0"
                        onClick={() =>
                          onSubscriptionFeatureBlocked?.({
                            featureKey: SUBSCRIPTION_FEATURE_KEYS.SOP_WORKFLOWS,
                            actionLabel: "Start a new SOP workflow",
                          })
                        }
                      >
                        View plans
                      </button>
                    </div>
                  ) : !canGenerateSopTasks ? (
                    <div
                      data-testid="sop-task-access-hint"
                      className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100"
                    >
                      SOP grows can be started, but suggested task generation is not included in the current entitlement.
                    </div>
                  ) : null}

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={useSelectedWorkflowInRecipe}
                      data-testid="sop-use-template-button"
                      className="btn btn-accent"
                    >
                      {canUseSopWorkflows ? <PlusCircle size={16} /> : <LockKeyhole size={16} />}
                      Use Template in New Recipe
                    </button>
                    <button
                      type="button"
                      disabled={selectedWorkflowTemplate.recipeScope === "post-production"}
                      onClick={startGrowFromSelectedWorkflow}
                      data-testid="sop-start-grow-button"
                      className="btn"
                    >
                      {canUseSopWorkflows ? <PlayCircle size={16} /> : <LockKeyhole size={16} />}
                      Start Grow from SOP
                    </button>
                    <button type="button" onClick={printSelectedWorkflow} data-testid="sop-print-button" className="btn">
                      <Printer size={16} />
                      Print SOP
                    </button>
                    <button type="button" onClick={exportSelectedWorkflow} data-testid="sop-export-button" className="btn">
                      <Download size={16} />
                      Export Text
                    </button>
                  </div>

                  <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50 dark:bg-emerald-950/20 p-3 text-xs text-emerald-900 dark:text-emerald-100">
                    Print uses your browser print dialog. Choose “Save as PDF” there for a stable PDF without adding another app dependency.
                  </div>
                </div>
              ) : null}
            </div>

            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950/30 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <ShieldCheck size={18} className="accent-text" />
                <div>
                  <h4 className="font-semibold">Workflow checklist</h4>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Checklist items from the selected saved workflow.
                  </p>
                </div>
              </div>

              <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
                {checklists.map((section) => (
                  <div
                    key={section.id}
                    className="rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-3"
                  >
                    <div className="flex items-center gap-2 font-medium">
                      <ClipboardCheck size={16} className="accent-text" />
                      {section.title}
                    </div>
                    <ul className="mt-2 space-y-1 text-sm text-zinc-700 dark:text-zinc-200">
                      {(section.items || []).map((item) => (
                        <li key={item} className="flex gap-2">
                          <span className="mt-1 h-1.5 w-1.5 rounded-full bg-current opacity-50 shrink-0" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>

            <div data-testid="sop-calculator-panel" className="xl:col-span-2 rounded-2xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950/30 p-4 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Calculator size={18} className="accent-text" />
                  <div>
                    <h4 className="font-semibold">Cultivation calculators</h4>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Scale actual saved ingredients and compare with inventory.
                    </p>
                  </div>
                </div>
                <select className="border rounded p-2 bg-transparent" value={calculatorId} onChange={e=>{setCalculatorId(e.target.value);setTarget("");}}>
                  <option value="">Select saved recipe</option>
                  {recipes.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </div>
              {!selectedRecipe ? <p className="text-sm opacity-70">{recipes.length?"Choose a recipe to calculate.":"Create a recipe before calculating."}</p> : <>
                <label className="block">Target yield ({selectedRecipe.servingLabel || "units"})<input type="number" min={wholeYield ? 1 : 0.0001} step={wholeYield ? 1 : "any"} className="w-full border rounded p-2 bg-transparent" value={target} onChange={e=>setTarget(e.target.value)} /></label>
                {validTarget ? <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{activeCalculatorRows.map(([label,value,hint],i)=><CalculatorResultCard key={i} label={label} value={value} hint={hint}/>)}</div> : <p className="text-sm">Enter a positive target and ensure the recipe has a positive saved yield. Counted outputs require whole numbers.</p>}
              </>}
              <div className="rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-950/20 p-3 text-sm text-amber-900 dark:text-amber-100">
                Calculator output is for planning and consistency tracking. Actual batch results should
                still be recorded from measured weights, observed hydration, and your validated equipment SOP.
              </div>
            </div>
          </div>
        )}
      </div>

      <SopPrintDocument
        template={selectedWorkflowTemplate}
        checklists={checklists}
        calculatorMeta={activeCalculatorMeta}
        calculatorRows={activeCalculatorRows}
      />
    </>
  );
}
