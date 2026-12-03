"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";

import styles from "./client-portal.module.css";
import DashboardSummary from "./dashboard-summary";
import {buildDashboardOverview} from "@/lib/client-dashboard-appearance";
import Link from "next/link";
import {CLIENT_ASSISTANT_NAME,referenceColumn,workColumns,orderedWorkflowColumns} from "@/lib/portal-presentation";

const HubstaffContext = createContext(null);
const REFRESH_INTERVAL_MS = 30_000;
const WORKFLOW_REFRESH_INTERVAL_MS = 60_000;
const EMPTY_VALUE = "\u2014";

function formatHours(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return EMPTY_VALUE;
  return Number(value).toFixed(2).replace(/\.00$/, "");
}

function formatMoney(value, currency = "USD") {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return EMPTY_VALUE;
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(Number(value));
}

function formatRemainingTime(hours, minutes) {
  if (minutes != null && Number.isFinite(Number(minutes)) && Number(minutes) < 60) {
    return { value: String(Math.max(0, Number(minutes))), suffix: "min" };
  }
  return { value: formatHours(hours), suffix: "hrs" };
}

function formatTimestamp(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return "";
  return new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  }).format(date);
}

function titleCase(value) {
  return String(value || "")
    .replaceAll("_", " ")
    .replaceAll("-", " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (character) => character.toUpperCase()) || "In progress";
}

function budgetFrequency(value) {
  const recurrence = String(value || "").toLowerCase();
  return ["weekly", "monthly"].includes(recurrence)
    ? recurrence
    : ["never", "none"].includes(recurrence) ? "non-recurring" : "current";
}

function budgetPeriodDetail(budget) {
  const parseDate = (value) => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(value + "T00:00:00Z");
    return Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value ? null : date;
  };
  const formatDate = (date) => new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  }).format(date);
  const start = parseDate(budget?.periodStart);
  const end = parseDate(budget?.periodEnd);
  const period = start && end && start <= end
    ? "Budget period: " + formatDate(start) + " to " + formatDate(end) + "."
    : "";
  const recurrence = String(budget?.recurrence || "").toLowerCase();
  if (!period || !["monthly", "weekly"].includes(recurrence)) return period;
  const next = new Date(end);
  next.setUTCDate(next.getUTCDate() + 1);
  return period + " Next reset: " + formatDate(next) + ".";
}

function costBudgetDetail(budget) {
  const exhausted = budget.remaining === 0;
  const usage = formatMoney(budget.spent, budget.currency) + " of "
    + formatMoney(budget.limit, budget.currency) + " "
    + budgetFrequency(budget.recurrence) + " budget used."
    + (exhausted ? " Budget fully used." : "");
  const hasEstimate = !exhausted && budget.remainingHours != null
    && Number.isFinite(Number(budget.remainingHours)) && Number(budget.remainingHours) > 0;
  const time = hasEstimate
    ? formatRemainingTime(budget.remainingHours, budget.remainingMinutes)
    : null;
  return usage + (time ? " Estimated time: " + time.value + " " + time.suffix + " at current rates." : "");
}

function MetricIcon({ name }) {
  const paths = {
    clock: "M12 3a9 9 0 1 0 9 9 9 9 0 0 0-9-9zm0 4v5l3.5 2",
    project: "M3 7h7l2 2h9v11H3zM3 7V5h7l2 2",
    tasks: "M8 5H5v16h14V5h-3M9 3h6v4H9zM9 12h6M9 16h4",
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name]} /></svg>;
}

function StageIcon({ stage }) {
  const paths = {
    todo: "M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4z",
    in_progress: "M12 3a9 9 0 1 0 9 9M12 7v5l3 2",
    review: "M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6zm9.5 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
    done: "M4 12l5 5L20 6",
    other: "M4 6h16M4 12h16M4 18h10",
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={paths[stage] || paths.other} /></svg>;
}

function LiveMetricCard({ metric }) {
  return (
    <article className={`${styles.metricCard} ${styles[metric.tone]}`}>
      <span className={styles.metricIcon}><MetricIcon name={metric.icon} /></span>
      <div className={styles.metricBody}>
        <p>{metric.label}</p>
        <div className={styles.metricValue}>
          {metric.href ? (
            <a href={metric.href} target="_blank" rel="noreferrer">{metric.value}</a>
          ) : <strong>{metric.value}</strong>}
          {metric.suffix ? <b>{metric.suffix}</b> : null}
        </div>
        <span>{metric.detail}</span>
        {Number.isFinite(metric.progress) ? (
          <div className={styles.metricProgress}>
            <i style={{ width: `${Math.min(100, Math.max(0, metric.progress))}%` }} />
          </div>
        ) : null}
      </div>
    </article>
  );
}

export default function HubstaffProvider({ clientName, projectConfigured, children }) {
  const [data, setData] = useState(null);
  const [status, setStatus] = useState(projectConfigured ? "loading" : "unconfigured");
  const [error, setError] = useState("");
  const [workflow, setWorkflow] = useState(null);
  const [workflowStatus, setWorkflowStatus] = useState(projectConfigured ? "waiting" : "unconfigured");
  const [workflowError, setWorkflowError] = useState("");

  useEffect(() => {
    let active = true;
    let controller = null;
    let requestInFlight = false;

    if (!projectConfigured) {
      return undefined;
    }

    async function load() {
      if (!active || requestInFlight || document.visibilityState === "hidden") return;
      requestInFlight = true;
      controller = new AbortController();
      setStatus((current) => current === "ready" ? "refreshing" : "loading");

      try {
        const response = await fetch("/api/hubstaff", { cache: "no-store", signal: controller.signal });
        const payload = await response.json().catch(() => null);
        if (!response.ok) {
          const diagnostics = [
            payload?.error,
            payload?.providerCode ? `Provider code: ${payload.providerCode}` : "",
            payload?.providerErrorCode ? `Provider error code: ${payload.providerErrorCode}` : "",
            payload?.upstreamStatus ? `HTTP ${payload.upstreamStatus}` : "",
          ].filter(Boolean);
          throw new Error(diagnostics.join(" / ") || "Hubstaff data could not be loaded.");
        }
        if (!active) return;
        setData(payload?.configured ? payload : null);
        setError(payload?.source?.warning || "");
        setStatus(payload?.configured ? "ready" : "unconfigured");
      } catch (loadError) {
        if (!active || loadError.name === "AbortError") return;
        setError(loadError.message || "Hubstaff data could not be loaded.");
        setStatus("error");
      } finally {
        requestInFlight = false;
        controller = null;
      }
    }

    load();
    const intervalId = window.setInterval(load, REFRESH_INTERVAL_MS);
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", load);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", load);
      controller?.abort();
    };
  }, [projectConfigured]);

  useEffect(() => {
    let active = true;
    let controller = null;
    let requestInFlight = false;

    if (!projectConfigured) return undefined;

    async function loadWorkflow() {
      if (!active || requestInFlight || document.visibilityState === "hidden") return;
      requestInFlight = true;
      controller = new AbortController();
      setWorkflowStatus((current) => current === "ready" ? "refreshing" : "loading");
      try {
        const response = await fetch("/api/hubstaff/workflow", {
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok) throw new Error(payload?.error || "Hubstaff workflow could not be loaded.");
        if (!active) return;
        setWorkflow(payload);
        setWorkflowError("");
        setWorkflowStatus("ready");
      } catch (workflowLoadError) {
        if (!active || workflowLoadError.name === "AbortError") return;
        setWorkflowError(workflowLoadError.message || "Hubstaff workflow could not be loaded.");
        setWorkflowStatus("error");
      } finally {
        requestInFlight = false;
        controller = null;
      }
    }

    loadWorkflow();
    const intervalId = window.setInterval(loadWorkflow, WORKFLOW_REFRESH_INTERVAL_MS);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      controller?.abort();
    };
  }, [projectConfigured]);

  const value = useMemo(
    () => ({
      clientName,
      data,
      status,
      error,
      projectConfigured,
      workflow,
      workflowStatus,
      workflowError,
    }),
    [
      clientName,
      data,
      error,
      projectConfigured,
      status,
      workflow,
      workflowError,
      workflowStatus,
    ],
  );
  return <HubstaffContext.Provider value={value}>{children}</HubstaffContext.Provider>;
}

function useHubstaff() {
  return useContext(HubstaffContext) || {
    data: null,
    status: "unconfigured",
    error: "",
    clientName: "Client",
    projectConfigured: false,
    workflow: null,
    workflowStatus: "unconfigured",
    workflowError: "",
  };
}

function connectionDetail(status, projectConfigured) {
  if (!projectConfigured || status === "unconfigured") return "Connect a project in Admin";
  if (status === "loading") return "Connecting to Hubstaff";
  if (status === "error") return "Hubstaff is temporarily unavailable";
  return "Live from Hubstaff";
}

export function HubstaffMetrics({layout="classic"}) {
  const { data, status, projectConfigured, workflow, workflowStatus } = useHubstaff();
  const metrics = useMemo(() => {
    const detail = connectionDetail(status, projectConfigured);
    if (!data?.hours || !data?.project) {
      return [
        { label: "Hours Used This Month", value: EMPTY_VALUE, suffix: "hrs", detail, tone: "blue", icon: "clock" },
        { label: "Hours Remaining", value: EMPTY_VALUE, suffix: "hrs", detail, tone: "orange", icon: "clock" },
        { label: "Awaiting Client Review", value: EMPTY_VALUE, detail, tone: "green", icon: "tasks" },
      ];
    }

    const { costBudget, hours } = data;
    const showCostBudget = Boolean(costBudget && hours.remaining === null);
    const budgetUsed = hours.budgetSpent ?? hours.used;
    const usedProgress = hours.limit && budgetUsed !== null
      ? (budgetUsed / hours.limit) * 100
      : null;
    const workflowColumns = Array.isArray(workflow?.columns) ? workflow.columns : [];
    const reviewTasks = workflowColumns
      .filter((column) => column.stage === "review")
      .reduce((total, column) => total + column.taskCount, 0);
    const budgetLabel = hours.limitSource === "hubstaff_budget_history"
      ? `${titleCase(hours.budgetRecurrence || "current")} Hubstaff budget`
      : `${formatHours(hours.limit)} hr monthly limit`;
    const remainingDetail = hours.limit === null
      ? "No monthly hours limit configured"
      : hours.over > 0
        ? `${formatHours(hours.over)} hrs over the ${budgetLabel}`
        : `${formatHours(budgetUsed)} of ${formatHours(hours.limit)} hrs used / ${budgetLabel}`;
    const reviewAvailable = Boolean(workflow?.configured && Array.isArray(workflow.columns) && ["ready", "refreshing"].includes(workflowStatus));
    const reviewPartial = Boolean(workflow?.source?.partial || workflow?.source?.truncated);
    const secondaryMetric = showCostBudget ? {
      label: "Budget Remaining",
      value: formatMoney(costBudget.remaining, costBudget.currency),
      suffix: "",
      detail: [costBudgetDetail(costBudget), budgetPeriodDetail(costBudget)].filter(Boolean).join(" "),
      progress: costBudget.limit ? (costBudget.remaining / costBudget.limit) * 100 : null,
      tone: "orange",
      icon: "clock",
    } : {
      label: "Hours Remaining",
      value: formatHours(hours.remaining),
      suffix: hours.remaining === null ? "" : "hrs",
      detail: [remainingDetail, costBudget ? costBudgetDetail(costBudget) : "", costBudget ? budgetPeriodDetail(costBudget) : ""].filter(Boolean).join(" "),
      progress: usedProgress === null ? null : 100 - usedProgress,
      tone: "orange",
      icon: "clock",
    };
    return [
      {
        label: "Hours Used This Month", value: formatHours(hours.used), suffix: "hrs",
        detail: "Tracked from the first of this month through today",
        progress: null, tone: "blue", icon: "clock",
      },
      secondaryMetric,
      {
        label: "Awaiting Client Review",
        value: reviewAvailable ? (reviewPartial ? (reviewTasks ? `${reviewTasks}+` : EMPTY_VALUE) : String(reviewTasks)) : EMPTY_VALUE,
        detail: reviewAvailable
          ? (reviewPartial ? "Partial workflow data; check Project Progress below." : "Open the review stage in Project Progress below.")
          : workflowStatus === "error" ? "Workflow is temporarily unavailable" : connectionDetail(workflowStatus === "waiting" ? "loading" : workflowStatus, projectConfigured),
        progress: null,
        tone: "green", icon: "tasks",
      },
    ];
  }, [data, projectConfigured, status, workflow, workflowStatus]);
  if(layout!=="classic")return <DashboardSummary layout={layout} model={buildDashboardOverview({data,status,projectConfigured,workflow,workflowStatus})}/>;
  return metrics.map((metric) => <LiveMetricCard metric={metric} key={metric.label} />);
}

export function HubstaffMonthGlance({detailed=false}) {
  const { data, status, error, projectConfigured, workflow } = useHubstaff();
  const hours = data?.hours;
  const costBudget = data?.costBudget;
  const activeWorkflowTasks = (workflow?.columns || [])
    .filter((column) => column.stage !== "done" && !referenceColumn(column))
    .reduce((total, column) => total + column.taskCount, 0);
  const showCostBudget = Boolean(costBudget && hours?.remaining === null);
  const budgetUsed = hours?.budgetSpent ?? hours?.used;
  const timeUsed = showCostBudget
    ? `${Math.round((costBudget.spent / costBudget.limit) * 100)}%`
    : hours?.limit && budgetUsed !== null
      ? `${Math.round((budgetUsed / hours.limit) * 100)}%`
      : EMPTY_VALUE;
  const budgetUsageLabel = showCostBudget
    ? `${titleCase(budgetFrequency(costBudget.recurrence))} Cost Budget Used`
    : hours?.limitSource === "hubstaff_budget_history"
      ? `${titleCase(hours.budgetRecurrence || "Current")} Hours Budget Used`
      : "Monthly Hours Limit Used";
  const refreshed = formatTimestamp(data?.source?.fetchedAt);

  return (
    <section className={styles.card} aria-labelledby="time-overview-title">
      <header className={styles.cardHeader}>
        <span><MetricIcon name="clock" /></span>
        <h2 id="time-overview-title">This Month at a Glance</h2>
        {refreshed ? <small className={styles.liveBadge}>Updated {refreshed}</small> : null}
      </header>
      {detailed && data && <div className={styles.usageExplanation}>
        <p><strong>Reporting period:</strong> {data.source?.monthStart || "Not reported"} through {data.source?.monthEnd || "Not reported"} / {data.source?.timeZone || "Timezone not reported"}.</p>
        <p>Tracked time and available Hubstaff budgets are shown for this project. A client hours fallback is used only when Hubstaff supplies no hours limit.</p>
        <small>The update badge uses your browser&apos;s local time. Hubstaff activity totals can be delayed.</small>
      </div>}
      <div className={styles.glanceStats}>
        <div><strong>{formatHours(hours?.used)}</strong><span>Hours Used</span></div>
        <div>
          <strong>
            {showCostBudget
              ? formatMoney(costBudget.remaining, costBudget.currency)
              : formatHours(hours?.remaining)}
          </strong>
          <span>{showCostBudget ? "Budget Remaining" : "Hours Remaining"}</span>
        </div>
        <div><strong>{timeUsed}</strong><span>{budgetUsageLabel}</span></div>
        <div><strong>{workflow ? activeWorkflowTasks : EMPTY_VALUE}</strong><span>Active Workflow Tasks</span></div>
      </div>
      {showCostBudget ? (
        <p className={styles.usageExplanation}>
          {costBudgetDetail(costBudget)} {budgetPeriodDetail(costBudget)}
        </p>
      ) : null}
      {!data ? (
        <p className={status === "error" ? styles.liveWarning : styles.liveEmpty}>
          {connectionDetail(status, projectConfigured)}.
          {error ? <><br /><small>{error}</small></> : null}
        </p>
      ) : null}
      {data?.source?.partial || data?.source?.tasksLimited || data?.source?.activityLimited || (data && error) ? (
        <p className={styles.liveWarning}>
          {data?.source?.tasksLimited
            ? "Hubstaff returned the first 100 tasks. Summary figures reflect those tasks."
            : data?.source?.activityLimited
              ? "Hubstaff returned the first 100 daily activity rows. The hours total may be incomplete."
            : "Some Hubstaff data could not be refreshed. The portal will retry automatically."}
          {error ? <><br /><small>{error}</small></> : null}
        </p>
      ) : null}
    </section>
  );
}

export function HubstaffProjectProgress({canUseAi=false,showReviewSummary=true}) {
  const {
    data,
    status,
    error,
    projectConfigured,
    workflow,
    workflowStatus,
    workflowError,
  } = useHubstaff();
  const [openColumnId, setOpenColumnId] = useState("");
  const [columnTasks, setColumnTasks] = useState({});
  const columns = orderedWorkflowColumns(Array.isArray(workflow?.columns) ? workflow.columns : []);
  const activeCount = workColumns(columns)
    .reduce((total, column) => total + column.taskCount, 0);
  const reviewCount=columns.filter(column=>column.stage==="review").reduce((sum,column)=>sum+column.taskCount,0);
  const reviewTarget=columns.find(column=>column.stage==="review"&&Number(column.taskCount)>0)||columns.find(column=>column.stage==="review");
  const maxColumnCount = Math.max(
    1,
    ...columns.filter((column) => column.stage !== "done").map((column) => column.taskCount),
  );
  const showLiveProject = Boolean(data?.configured);

  useEffect(() => {
    const doneColumns = Array.isArray(workflow?.columns)
      ? workflow.columns.filter((column) => column.stage === "done")
      : [];
    if (!doneColumns.length) return undefined;

    const preloaded = workflow?.completedTasksByList || {};
    setColumnTasks((current) => {
      const next = { ...current };
      for (const column of doneColumns) {
        if (!Object.prototype.hasOwnProperty.call(preloaded, column.id)) continue;
        next[column.id] = {
          status: "ready",
          tasks: Array.isArray(preloaded[column.id]?.tasks) ? preloaded[column.id].tasks : [],
          error: "",
          source: preloaded[column.id]?.source || null,
        };
      }
      return next;
    });
    return undefined;
  }, [workflow]);

  async function toggleColumn(column) {
    if (openColumnId === column.id) {
      setOpenColumnId("");
      return;
    }
    setOpenColumnId(column.id);
    const existing = columnTasks[column.id];
    if (existing?.status === "ready" || existing?.status === "loading") return;

    setColumnTasks((current) => ({
      ...current,
      [column.id]: { status: "loading", tasks: [], error: "", source: null },
    }));
    try {
      const response = await fetch(`/api/hubstaff/tasks?listId=${encodeURIComponent(column.id)}`, {
        cache: "no-store",
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Tasks could not be loaded.");
      setColumnTasks((current) => ({
        ...current,
        [column.id]: {
          status: "ready",
          tasks: Array.isArray(payload?.tasks) ? payload.tasks : [],
          error: "",
          source: payload?.source || null,
        },
      }));
    } catch (taskLoadError) {
      setColumnTasks((current) => ({
        ...current,
        [column.id]: {
          status: "error",
          tasks: [],
          error: taskLoadError.message || "Tasks could not be loaded.",
          source: null,
        },
      }));
    }
  }

  return (
    <section className={styles.card} aria-labelledby="projects-title">
      <header className={styles.cardHeader}>
        <span><MetricIcon name="tasks" /></span>
        <h2 id="projects-title">Project Progress</h2>
        {showLiveProject ? <small className={styles.liveBadge}>Live workflow</small> : null}
      </header>

      {showLiveProject ? (
        <>
          <div className={styles.liveProjectMeta}>
            <div>
              <a className={styles.liveProjectTitle} href={data.project.url} target="_blank" rel="noreferrer">
                {data.project.name}
              </a>
              <span>
                {workflowStatus === "ready" || workflowStatus === "refreshing"
                  ? `${activeCount} active work tasks · Notes and Ideas are shown separately below`
                  : "Loading the latest workflow stages"}
              </span>
            </div>
            <a href={data.project.url} target="_blank" rel="noreferrer">Open Hubstaff</a>
          </div>
          {showReviewSummary && reviewCount>0 && <p className={styles.reviewNotice}><strong>{reviewCount} {reviewCount===1?"task is":"tasks are"} awaiting client review.</strong> Expand the review stage below to open the tasks. Opening a task does not approve it.</p>}
          {workflowStatus === "loading" || workflowStatus === "waiting" ? (
            <div className={styles.workflowSkeleton} aria-label="Loading workflow">
              {Array.from({ length: 4 }, (_, index) => <i key={index} />)}
            </div>
          ) : null}
          {workflowStatus === "error" ? (
            <p className={styles.liveWarning}>{workflowError}</p>
          ) : null}
          {columns.length ? (
            <div className={styles.workflowAccordion}>
              {columns.map((column) => {
                const isOpen = openColumnId === column.id;
                const taskState = columnTasks[column.id];
                const loadedCount = taskState?.status === "ready" ? taskState.tasks.length : null;
                const isDone = column.stage === "done";
                const isReference=referenceColumn(column);
                const displayedCount = isDone
                  ? taskState?.status === "loading"
                    ? "Loading this month"
                    : loadedCount === null
                      ? "Load this month"
                      : `${loadedCount} this month`
                  : `${column.taskCount} ${isReference?"reference items":column.taskCount === 1 ? "task" : "tasks"}`;
                const progress = isDone
                  ? 100
                  : Math.max(
                    0,
                    100 - (column.taskCount / maxColumnCount) * 100,
                  );
                const panelId = `hubstaff-column-${column.id}`;
                return (
                  <section className={`${styles.workflowGroup} ${styles[`workflow_${column.stage}`] || ""}`} key={column.id}>
                    <button
                      id={column===reviewTarget?"client-review":undefined}
                      aria-controls={panelId}
                      aria-expanded={isOpen}
                      className={styles.workflowRow}
                      onClick={() => toggleColumn(column)}
                      type="button"
                    >
                      <span className={styles.workflowIcon}><StageIcon stage={column.stage} /></span>
                      <span className={styles.workflowCopy}>
                        <strong>{column.name}</strong>
                        <small>{displayedCount}</small>
                        {!isDone && !isReference ? <i><b style={{ width: `${progress}%` }} /></i> : null}
                      </span>
                      <span className={styles.workflowChevron} aria-hidden="true">{isOpen ? "−" : "+"}</span>
                    </button>
                    {isOpen ? (
                      <div className={styles.workflowPanel} id={panelId}>
                        {taskState?.status === "loading" ? (
                          <div className={styles.taskLoading} role="status">
                            <i /><i /><i />
                            <span>Loading {column.name} tasks…</span>
                          </div>
                        ) : null}
                        {taskState?.status === "error" ? (
                          <div className={styles.workflowTaskError}>
                            <span>{taskState.error}</span>
                            <button type="button" onClick={() => {
                              setColumnTasks((current) => ({ ...current, [column.id]: undefined }));
                              setOpenColumnId("");
                            }}>Close and retry</button>
                          </div>
                        ) : null}
                        {taskState?.status === "ready" && !taskState.tasks.length ? (
                          <p className={styles.workflowEmpty}>
                            {isDone ? "No tasks were completed in this column this month." : "No active tasks in this column."}
                          </p>
                        ) : null}
                        {taskState?.status === "ready" && taskState.tasks.length ? (
                          <div className={styles.workflowTasks}>
                            {taskState.tasks.map((task) => (
                              <a href={task.href || data.project.url} key={task.id} target="_blank" rel="noreferrer">
                                <span className={styles.taskCardIcon}><StageIcon stage={column.stage} /></span>
                                <span>
                                  <span className={styles.workflowTaskHeading}>
                                    <strong>{task.title}</strong>
                                    {task.priority ? (
                                      <em className={`${styles.workflowPriority} ${styles[`priority_${task.priority.level}`] || ""}`} aria-label={`Priority: ${task.priority.name}`}>
                                        {task.priority.name}
                                      </em>
                                    ) : null}
                                  </span>
                                  <small>
                                    {task.doneAt
                                      ? `Completed ${formatTimestamp(task.doneAt)}`
                                      : task.dueAt
                                        ? `Due ${formatTimestamp(task.dueAt)}`
                                        : column.name}
                                  </small>
                                </span>
                                <b>Open task <span aria-hidden="true">↗</span></b>
                              </a>
                            ))}
                            {taskState.source?.truncated ? (
                              <p className={styles.workflowNotice}>More tasks are available in Hubstaff.</p>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </section>
                );
              })}
            </div>
          ) : null}
          {columns.length && canUseAi ? (
            <div className={styles.taskAssistantPrompt}>
              <span><MetricIcon name="tasks" /></span>
              <div>
                <strong>Need the full story?</strong>
                <small>Ask {CLIENT_ASSISTANT_NAME} to summarize progress, blockers, or completed work.</small>
              </div>
              <Link href="/?view=ai" prefetch={false}>Ask {CLIENT_ASSISTANT_NAME}</Link>
            </div>
          ) : null}
          {data.source?.partial || data.source?.activityLimited || error ? (
            <p className={styles.liveWarning}>
              Some Hubstaff data could not be refreshed. It will retry automatically.
              {error ? <><br /><small>{error}</small></> : null}
            </p>
          ) : null}
        </>
      ) : (
        <p className={status === "error" ? styles.liveWarning : styles.liveEmpty}>
          {connectionDetail(status, projectConfigured)}.
          {error ? <><br /><small>{error}</small></> : null}
        </p>
      )}
    </section>
  );
}
