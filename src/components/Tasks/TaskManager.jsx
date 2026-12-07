// src/components/Tasks/TaskManager.jsx
import React, { useMemo, useState, useEffect } from "react";
import {
  PRIORITIES,
  clampRepeat,
  parseQuickAdd,
  combineDateAndTime,
  defaultTimeIfMissing,
  computeNextDue,
  downloadICS,
  analytics,
} from "../../lib/tasks-utils";

// Fallback grow loading only when parent does not pass grows prop
import { db, auth } from "../../firebase-config";
import { collection, onSnapshot } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";

/** Safely determine if a grow is Active (not archived/consumed/contaminated). */
function isActiveGrow(g) {
  const archivedFlags = [
    g?.archived,
    g?.isArchived,
    g?.archivedAt,
    g?.autoArchived,
    g?.inArchive,
    g?.folder === "Archive",
    (g?.status || "").toLowerCase() === "archived",
    (g?.stage || "").toLowerCase() === "consumed",
    (g?.stage || "").toLowerCase() === "contaminated",
  ];
  return !archivedFlags.some(Boolean);
}

function growDisplayName(g) {
  return (
    g?.name ||
    g?.abbreviation ||
    g?.abbr ||
    g?.subName ||
    g?.strain ||
    g?.title ||
    g?.id ||
    "Unknown Grow"
  );
}

/**
 * TaskManager – enhanced tasks
 */
export default function TaskManager(props) {
  const {
    tasks = [],
    grows,
    selectedGrowId = "",
    selectedTaskId = "",
    onCreate,
    onUpdate,
    onDelete,
  } = props;

  const hasGrowsProp = Object.prototype.hasOwnProperty.call(props || {}, "grows");
  const propGrows = Array.isArray(grows) ? grows : [];
  const MIN_INTERVAL = 1;

  // ---------- Fallback grows only when grows prop is not supplied ----------
  const [uid, setUid] = useState(() => auth?.currentUser?.uid || null);
  const [fallbackGrows, setFallbackGrows] = useState([]);

  useEffect(() => {
    if (hasGrowsProp) return undefined;

    const unsub = onAuthStateChanged(auth, (u) => {
      setUid(u?.uid || null);
    });

    return () => {
      try {
        unsub?.();
      } catch {}
    };
  }, [hasGrowsProp]);

  useEffect(() => {
    if (hasGrowsProp) return undefined;

    if (!uid) {
      setFallbackGrows([]);
      return undefined;
    }

    const ref = collection(db, "users", uid, "grows");
    const unsub = onSnapshot(ref, (snap) => {
      const list = snap.docs.map((d) => {
        const g = d.data() || {};
        return { id: d.id, name: growDisplayName(g) || d.id, ...g };
      });
      setFallbackGrows(list);
    });

    return () => {
      try {
        unsub?.();
      } catch {}
    };
  }, [hasGrowsProp, uid]);

  const allGrows = hasGrowsProp ? propGrows : fallbackGrows;

  // Only active grows for the "Attach to grow" selector
  const activeGrowOptions = useMemo(
    () =>
      (allGrows || [])
        .filter(isActiveGrow)
        .map((g) => ({ id: g.id, name: growDisplayName(g) }))
        .sort((a, b) => (a.name || "").localeCompare(b.name || "")),
    [allGrows]
  );

  // Complete name map for display of existing tasks
  const growNameById = useMemo(() => {
    const m = {};
    (allGrows || []).forEach((g) => {
      m[g.id] = growDisplayName(g);
    });
    return m;
  }, [allGrows]);

  // ---------- Filters ----------
  const [filter, setFilter] = useState(selectedGrowId ? "grow" : "all");
  const [filterGrowId, setFilterGrowId] = useState(selectedGrowId || "");
  const [filterTags, setFilterTags] = useState([]);
  const [showCompleted, setShowCompleted] = useState(false);

  // Selection (bulk actions)
  const [selected, setSelected] = useState({}); // id -> true

  // Quick add
  const [quick, setQuick] = useState("");

  // Advanced form (manual entry)
  const initialForm = {
    title: "",
    date: "",
    time: "",
    growId: selectedGrowId || "",
    repeatInterval: "",
    repeatUnit: "days",
    remindLead: "",
    priority: "normal",
    tags: "",
    notes: "",
    subtasks: "",
  };
  const [form, setForm] = useState(initialForm);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // Context defaulting
  useEffect(() => {
    if (selectedGrowId) {
      setForm((f) => ({ ...f, growId: selectedGrowId }));
      setFilter("grow");
      setFilterGrowId(selectedGrowId);
    }
  }, [selectedGrowId]);

  useEffect(() => {
    if (!selectedTaskId) return;

    const target = tasks.find((task) => task?.id === selectedTaskId);
    if (!target) return;

    setFilter("all");
    setFilterGrowId("");
    if (target.completedAt) setShowCompleted(true);

    const id = window.setTimeout(() => {
      const rows = document.querySelectorAll("[data-task-id]");
      const row = Array.from(rows).find(
        (element) => element.getAttribute("data-task-id") === selectedTaskId
      );
      row?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    }, 0);

    return () => window.clearTimeout(id);
  }, [selectedTaskId, tasks]);

  const tagSet = useMemo(() => {
    const s = new Set();
    tasks.forEach((t) => (t.tags || []).forEach((tg) => s.add(tg)));
    return Array.from(s).sort();
  }, [tasks]);

  const filtered = useMemo(() => {
    let list = tasks.slice();

    if (!showCompleted) list = list.filter((t) => !t.completedAt);
    if (filter === "general") list = list.filter((t) => !t.growId);
    if (filter === "grow" && filterGrowId) {
      list = list.filter((t) => t.growId === filterGrowId);
    }
    if (filterTags.length) {
      list = list.filter((t) => (t.tags || []).some((tg) => filterTags.includes(tg)));
    }

    list.sort((a, b) => {
      const pa = PRIORITIES.indexOf(a.priority || "normal");
      const pb = PRIORITIES.indexOf(b.priority || "normal");
      if (pa !== pb) return pb - pa;

      const da = a.dueAt ? new Date(a.dueAt).getTime() : Infinity;
      const db = b.dueAt ? new Date(b.dueAt).getTime() : Infinity;
      if (da !== db) return da - db;

      return (a.title || "").localeCompare(b.title || "");
    });

    return list;
  }, [tasks, showCompleted, filter, filterGrowId, filterTags]);

  const allChecked = filtered.length && filtered.every((t) => selected[t.id]);
  const someChecked = filtered.some((t) => selected[t.id]);

  const toggleAll = (val) => {
    const next = {};
    if (val) filtered.forEach((t) => (next[t.id] = true));
    setSelected(next);
  };

  // ----- Actions -----
  const submitQuick = (e) => {
    e.preventDefault();
    if (!quick.trim()) return;

    const parsed = parseQuickAdd(quick);
    const now = new Date();

    let due = parsed.dueAt;
    if (form.growId && !parsed.dueAt && form.date) {
      due = new Date(form.date);
    }
    if (!due && form.date) due = new Date(form.date);

    if (parsed.time) {
      const hhmm = parsed.time;
      if (due) {
        const [h, m] = hhmm.split(":");
        due.setHours(Number(h), Number(m), 0, 0);
      } else {
        due = combineDateAndTime(now.toISOString().slice(0, 10), hhmm);
      }
    } else if (due) {
      due = defaultTimeIfMissing(due);
    }

    const remindLead =
      parsed.remindLead != null
        ? parsed.remindLead
        : form.remindLead
        ? Math.max(0, parseInt(form.remindLead, 10))
        : null;

    const payload = {
      title: parsed.title || quick,
      dueAt: due ? due.toISOString() : null,
      growId: form.growId || null,
      repeatInterval: clampRepeat(parsed.repeatInterval ?? form.repeatInterval, MIN_INTERVAL),
      repeatUnit: parsed.repeatUnit || form.repeatUnit || null,
      priority: parsed.priority || form.priority || "normal",
      tags:
        parsed.tags && parsed.tags.length
          ? parsed.tags
          : form.tags
          ? form.tags.split(",").map((s) => s.trim()).filter(Boolean)
          : [],
      notes: form.notes || null,
      subtasks: form.subtasks
        ? form.subtasks
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean)
            .map((t) => ({ text: t, done: false }))
        : [],
      remindLead,
      complete: false,
      createdAt: new Date().toISOString(),
    };

    onCreate && onCreate(payload);
    setQuick("");
    setForm(initialForm);
  };

  const createManual = (e) => {
    e.preventDefault();
    if (!form.title.trim()) return;

    const due = combineDateAndTime(form.date, form.time) || null;

    const payload = {
      title: form.title.trim(),
      dueAt: due ? defaultTimeIfMissing(due).toISOString() : null,
      growId: form.growId || null,
      repeatInterval: clampRepeat(form.repeatInterval, MIN_INTERVAL),
      repeatUnit: form.repeatUnit || null,
      remindLead:
        form.remindLead !== "" && form.remindLead != null
          ? Math.max(0, parseInt(form.remindLead, 10))
          : null,
      priority: form.priority || "normal",
      tags: form.tags ? form.tags.split(",").map((s) => s.trim()).filter(Boolean) : [],
      notes: form.notes || null,
      subtasks: form.subtasks
        ? form.subtasks
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean)
            .map((t) => ({ text: t, done: false }))
        : [],
      complete: false,
      createdAt: new Date().toISOString(),
    };

    onCreate && onCreate(payload);
    setForm(initialForm);
  };

  // Check-off + auto-schedule next
  const toggleComplete = (t) => {
    const markingComplete = !t.completedAt;

    if (markingComplete && t.repeatInterval && t.repeatUnit) {
      const nextDue = computeNextDue(t.dueAt || new Date(), t.repeatInterval, t.repeatUnit);
      onCreate &&
        onCreate({
          title: t.title,
          dueAt: nextDue ? nextDue.toISOString() : null,
          growId: t.growId || null,
          repeatInterval: clampRepeat(t.repeatInterval, MIN_INTERVAL),
          repeatUnit: t.repeatUnit,
          remindLead: t.remindLead || null,
          priority: t.priority || "normal",
          tags: t.tags || [],
          notes: t.notes || null,
          subtasks: (t.subtasks || []).map((s) => ({ ...s, done: false })),
          complete: false,
          createdAt: new Date().toISOString(),
        });
    }

    const patch = { completedAt: markingComplete ? new Date().toISOString() : null };
    onUpdate && onUpdate(t.id, patch);
  };

  const scheduleNext = (t) => {
    if (!t.repeatInterval || !t.repeatUnit) return;
    const nextDue = computeNextDue(t.dueAt || new Date(), t.repeatInterval, t.repeatUnit);
    onCreate &&
      onCreate({
        title: t.title,
        dueAt: nextDue ? nextDue.toISOString() : null,
        growId: t.growId || null,
        repeatInterval: clampRepeat(t.repeatInterval, MIN_INTERVAL),
        repeatUnit: t.repeatUnit,
        remindLead: t.remindLead || null,
        priority: t.priority || "normal",
        tags: t.tags || [],
        notes: t.notes || null,
        subtasks: (t.subtasks || []).map((s) => ({ ...s, done: false })),
        complete: false,
        createdAt: new Date().toISOString(),
      });
  };

  // Snooze
  const snooze = (t, minutes) => {
    const base = t.dueAt ? new Date(t.dueAt) : new Date();
    const next = new Date(base.getTime() + minutes * 60000);
    onUpdate && onUpdate(t.id, { dueAt: next.toISOString(), lastNotifiedAt: null });
  };

  // Bulk actions
  const ids = Object.keys(selected).filter((k) => selected[k]);
  const bulkComplete = () =>
    ids.forEach((id) => onUpdate && onUpdate(id, { completedAt: new Date().toISOString() }));
  const bulkDelete = () => ids.forEach((id) => onDelete && onDelete(id));
  const bulkSnooze = (m) =>
    ids.forEach((id) => {
      const t = tasks.find((x) => x.id === id);
      if (t) snooze(t, m);
    });

  // Analytics
  const stats = analytics(tasks);

  return (
    <div
      className="max-w-7xl mx-auto rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 md:p-6 shadow-xs space-y-6"
      data-tour="tasks-root"
    >
      {/* Header: filters + export + analytics */}
      <div
        className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between"
        data-tour="task-filters"
      >
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white px-3 py-2"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            title="Filter scope"
          >
            <option value="all">All</option>
            <option value="general">General</option>
            <option value="grow">By Grow</option>
          </select>

          {filter === "grow" && (
            <select
              className="rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white px-3 py-2"
              value={filterGrowId}
              onChange={(e) => setFilterGrowId(e.target.value)}
            >
              <option value="">All grows</option>
              {(allGrows || [])
                .slice()
                .sort((a, b) => growDisplayName(a).localeCompare(growDisplayName(b)))
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    {growDisplayName(g)}
                  </option>
                ))}
            </select>
          )}

          <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 ml-2">
            <input
              type="checkbox"
              checked={showCompleted}
              onChange={(e) => setShowCompleted(e.target.checked)}
            />
            Show completed
          </label>

          {tagSet.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 ml-2">
              {tagSet.map((tg) => {
                const active = filterTags.includes(tg);
                return (
                  <button
                    key={tg}
                    onClick={() =>
                      setFilterTags((prev) =>
                        active ? prev.filter((x) => x !== tg) : [...prev, tg]
                      )
                    }
                    className="chip !px-2 !py-1 text-xs"
                    data-active={active ? "true" : undefined}
                    title={`Filter tag: ${tg}`}
                  >
                    #{tg}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center gap-3">
          <div className="text-sm text-gray-600 dark:text-gray-300">
            <span className="font-semibold">{stats.total}</span> tasks •
            <span className="ml-1 font-semibold">{stats.completionRate}%</span> complete •
            <span className="ml-1">{stats.avgDelayHrs < 0 ? `${Math.abs(stats.avgDelayHrs)}h avg early` : `${stats.avgDelayHrs}h avg delay`}</span>
          </div>
          <button
            className="btn btn-accent"
            onClick={() => downloadICS(tasks)}
            title="Export .ics"
          >
            Export .ics
          </button>
        </div>
      </div>

      {/* Quick add */}
      <form onSubmit={submitQuick} className="flex gap-2" data-tour="task-quick-add">
        <input
          className="flex-1 rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white px-3 py-2"
          placeholder='Quick add (e.g. "Mist & fan in 3d @ 7pm every 2d !high #fruiting remind 2h")'
          value={quick}
          onChange={(e) => setQuick(e.target.value)}
        />
        <button className="btn btn-accent" type="submit">
          Add
        </button>
      </form>

      {/* Advanced form (toggle) */}
      <button className="text-sm accent-text hover:underline" onClick={() => setAdvancedOpen((v) => !v)}>
        {advancedOpen ? "Hide advanced" : "Show advanced"}
      </button>

      {advancedOpen && (
        <form onSubmit={createManual} className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input
            className="md:col-span-2 rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white px-3 py-2"
            placeholder="Task title"
            value={form.title}
            onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
          />

          <select
            className="rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white px-3 py-2"
            value={form.growId}
            onChange={(e) => setForm((f) => ({ ...f, growId: e.target.value }))}
          >
            <option value="">General (no grow)</option>
            {activeGrowOptions.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name || g.id}
              </option>
            ))}
          </select>

          <input
            type="date"
            className="rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white px-3 py-2"
            value={form.date}
            onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
          />
          <input
            type="time"
            className="rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white px-3 py-2"
            value={form.time}
            onChange={(e) => setForm((f) => ({ ...f, time: e.target.value }))}
          />

          <div className="grid grid-cols-2 gap-2">
            <select
              className="rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white px-3 py-2"
              value={form.repeatUnit}
              onChange={(e) => setForm((f) => ({ ...f, repeatUnit: e.target.value }))}
            >
              <option value="days">Days</option>
              <option value="weeks">Weeks</option>
              <option value="months">Months</option>
              <option value="years">Years</option>
            </select>
            <input
              type="number"
              min={MIN_INTERVAL}
              step="1"
              className="rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white px-3 py-2"
              placeholder="Repeat every…"
              value={form.repeatInterval}
              onChange={(e) =>
                setForm((f) => ({ ...f, repeatInterval: clampRepeat(e.target.value, MIN_INTERVAL) ?? "" }))
              }
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <input
              type="number"
              min={0}
              step="5"
              className="rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white px-3 py-2"
              placeholder="Remind minutes before"
              value={form.remindLead}
              onChange={(e) => setForm((f) => ({ ...f, remindLead: e.target.value.replace(/[^\d]/g, "") }))}
            />
            <select
              className="rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white px-3 py-2"
              value={form.priority}
              onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value }))}
            >
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p[0].toUpperCase() + p.slice(1)}
                </option>
              ))}
            </select>
          </div>

          <input
            className="md:col-span-3 rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white px-3 py-2"
            placeholder="Comma-separated tags, e.g., Sterile,Fruiting,Harvest"
            value={form.tags}
            onChange={(e) => setForm((f) => ({ ...f, tags: e.target.value }))}
          />

          <textarea
            className="md:col-span-3 rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white px-3 py-2"
            rows={3}
            placeholder="Notes / links"
            value={form.notes}
            onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
          />

          <textarea
            className="md:col-span-3 rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white px-3 py-2"
            rows={3}
            placeholder="Subtasks (one per line)"
            value={form.subtasks}
            onChange={(e) => setForm((f) => ({ ...f, subtasks: e.target.value }))}
          />

          <button type="submit" className="md:col-span-3 btn btn-accent justify-center">
            Add Task
          </button>
        </form>
      )}

      {/* Bulk actions */}
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={!!allChecked}
            ref={(el) => el && (el.indeterminate = !allChecked && someChecked)}
            onChange={(e) => toggleAll(e.target.checked)}
          />
          Select all in view
        </label>
        {someChecked && (
          <div className="flex items-center gap-2">
            <button className="chip chip--active !px-2 !py-1 text-xs" onClick={bulkComplete}>
              Complete
            </button>
            <button className="chip !px-2 !py-1 text-xs" onClick={() => bulkSnooze(60)}>
              Snooze +1h
            </button>
            <button className="chip !px-2 !py-1 text-xs" onClick={() => bulkSnooze(60 * 24)}>
              Snooze +1d
            </button>
            <button className="btn btn-danger !px-2 text-xs" onClick={bulkDelete}>
              Delete
            </button>
          </div>
        )}
      </div>

      {/* Task list */}
      <div className="divide-y divide-gray-200 dark:divide-zinc-800 rounded-xl border border-gray-200 dark:border-zinc-800 overflow-hidden">
        {filtered.map((t) => {
          const overdue = t.dueAt && new Date(t.dueAt) < new Date() && !t.completedAt;
          const pr = t.priority || "normal";
          const prClass = "";
          const growName = t.growName || (t.growId ? growNameById[t.growId] : null);

          return (
            <div
              key={t.id}
              data-task-id={t.id}
              className={`flex flex-col md:flex-row md:items-center md:justify-between gap-3 p-3 bg-white dark:bg-zinc-900 ${prClass} ${
                selectedTaskId === t.id
                  ? "ring-2 ring-[var(--_accent-500)] ring-inset"
                  : ""
              }`}
            >
              <div className="flex items-start gap-3 w-full md:w-auto">
                <div className="flex flex-col items-center gap-1 shrink-0 pt-1">
                  <input
                    type="checkbox"
                    aria-label={`Select task ${t.title}`}
                    checked={!!selected[t.id]}
                    onChange={(e) => setSelected((s) => ({ ...s, [t.id]: e.target.checked }))}
                  />
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">Select</span>
                </div>
                <div className="text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className={`font-semibold ${t.completedAt ? "line-through" : ""}`}>{t.title}</div>
                    {pr === "high" && <span className="text-xs font-medium text-red-700 dark:text-red-300">High priority</span>}
                    {pr === "low" && <span className="text-xs text-zinc-500 dark:text-zinc-400">Low priority</span>}
                    {t.completedAt && <span className="text-xs text-emerald-700 dark:text-emerald-300">Completed</span>}
                  </div>
                  <div className="text-gray-500 dark:text-gray-400">
                    {t.growId ? (
                      <span className="mr-2">
                        Grow: <strong>{growName || t.growId}</strong>
                      </span>
                    ) : (
                      <span className="mr-2">General</span>
                    )}
                    Due: {t.dueAt ? new Date(t.dueAt).toLocaleString() : "—"}
                    {overdue && <span className="ml-2 text-red-600">Overdue</span>}
                  </div>

                  {!!(t.tags && t.tags.length) && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {t.tags.map((tg) => (
                        <span key={tg} className="px-2 py-0.5 rounded text-xs bg-slate-200 dark:bg-zinc-800">
                          {tg}
                        </span>
                      ))}
                    </div>
                  )}

                  {!!t.notes && (
                    <div className="mt-1 text-xs text-gray-600 dark:text-gray-300 whitespace-pre-wrap break-words">
                      {t.notes}
                    </div>
                  )}

                  {!!(t.subtasks && t.subtasks.length) && (
                    <div className="mt-2 border border-gray-200 dark:border-zinc-800 rounded p-2">
                      {t.subtasks.map((s, idx) => (
                        <label key={idx} className="flex items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={!!s.done}
                            onChange={() =>
                              onUpdate &&
                              onUpdate(t.id, {
                                subtasks: t.subtasks.map((ss, i) =>
                                  i === idx ? { ...ss, done: !ss.done } : ss
                                ),
                              })
                            }
                          />
                          <span className={s.done ? "line-through" : ""}>{s.text}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={t.completedAt ? "btn" : "btn btn-accent"} onClick={() => toggleComplete(t)}>
                  {t.completedAt ? "Reopen task" : "Mark complete"}
                </button>
                {!!t.repeatInterval && (
                  <button
                    className="chip chip--active !px-2 !py-1 text-xs"
                    onClick={() => scheduleNext(t)}
                    title="Schedule next"
                  >
                    Next
                  </button>
                )}
                <button className="chip !px-2 !py-1 text-xs" onClick={() => snooze(t, 60)} title="Snooze +1h">
                  +1h
                </button>
                <button
                  className="chip !px-2 !py-1 text-xs"
                  onClick={() => snooze(t, 60 * 24)}
                  title="Snooze +1d"
                >
                  +1d
                </button>
                <button className="btn btn-danger !px-2 text-xs" onClick={() => onDelete && onDelete(t.id)}>
                  Delete
                </button>
              </div>
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div className="p-4 text-sm text-gray-600 dark:text-gray-300 bg-white dark:bg-zinc-900">
            No tasks match the filters.
          </div>
        )}
      </div>
    </div>
  );
}