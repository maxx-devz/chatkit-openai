import "server-only";
import { hubstaffTaskDateRange } from "./chatkit-hubstaff.js";
import { monthDateRange, normalizeReportTimeZone } from "./hubstaff-data.js";
import { readHubstaffProjectData } from "./hubstaff-project-read.js";

const MAX_CLIENTS = 50;
const REPORT_PAGE_SIZE = 12;
const known = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
const rounded = value => Math.round(value * 100) / 100;
const reportingZone = () => normalizeReportTimeZone(process.env.HUBSTAFF_REPORT_TIME_ZONE || "UTC");

function checkedRange(start, stop, now, timeZone, { clampToday = false, label = "" } = {}) {
  const current = monthDateRange(now, timeZone);
  for (const value of [start, stop]) {
    if (typeof value !== "string" || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) {
      return { unavailable: "Use valid inclusive YYYY-MM-DD dates." };
    }
    const date = new Date(`${value}T00:00:00Z`);
    if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== value) {
      return { unavailable: "Choose valid calendar dates." };
    }
  }
  if (start > current.stop || (!clampToday && stop > current.stop)) {
    return { unavailable: `Tracked hours are available through ${current.stop}; choose a period ending on or before that date.` };
  }
  if (clampToday && stop > current.stop) stop = current.stop;
  const days = (Date.parse(stop) - Date.parse(start)) / 86400000 + 1;
  if (days < 1 || days > 366) return { unavailable: "Choose an ordered date range of up to one year." };
  return { start, stop, days, label: label || `${start} to ${stop}`, currentMonth: start === current.start && stop === current.stop };
}

// Retained for existing adapters. The conversational agent uses typed dates
// through readAdminHourReport instead of routing requests through these regexes.
export function adminHourRange(query, now = new Date(), timeZone = "UTC") {
  const current = monthDateRange(now, timeZone);
  const text = String(query || "");
  const range = hubstaffTaskDateRange(text, now, timeZone) || { ...current, label: "Current month to date" };
  const dates = [...text.matchAll(/\b(20\d{2}-\d{2}-\d{2})\b/g)].map(match => match[1]);
  if (dates.length === 2) [range.start, range.stop, range.label] = [dates[0], dates[1], dates.join(" to ")];
  if (range.allHistory || !range.start || !range.stop) {
    return { unavailable: "Choose a date range of up to one year. Hubstaff daily reports cover the latest three years." };
  }
  return checkedRange(range.start, range.stop, now, timeZone, { clampToday: true, label: range.label });
}

export function getAdminHourIntent(query = "") {
  const requested = {
    tracked: /\b(?:total|used|worked|works?|tracked|spent|consumed|consume)\b/i.test(query),
    remaining: /\b(?:remaining|left|budget|available|have)\b/i.test(query),
    people: /\b(?:who|whose|whos|person|people|members?|contributors?|employees?|staff|assign(?:ed|ee|ees)?)\b/i.test(query),
    assignments: /\b(?:assign(?:ed|ee|ees|ment|ments)?)\b/i.test(query),
  };
  if (requested.people || (!requested.tracked && !requested.remaining)) requested.tracked = true;
  return requested;
}

export function hasSuppliedHourData(query = "") {
  return /\b(?:sample data|fixture data|dummy data|mock data|synthetic data|fictional data)\b/i.test(query)
    || /[:=]\s*-?\d/.test(query)
    || /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s+\d+(?:\.\d+)?\s*(?:hours?|hrs?)\b/i.test(query);
}

async function collectHours(clients, { range, requested, signal, now, read, maximumMs, maximumClients = 20 }) {
  const deadline = AbortSignal.timeout(maximumMs);
  const readSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const rows = Array(clients.length);
  let cursor = 0;
  let startedClients = 0;
  let sourceCalls = 0;

  async function boundedRead(client, command) {
    readSignal.throwIfAborted();
    if (++sourceCalls > 160) throw new Error("Report source budget reached.");
    let abort;
    const stopped = new Promise((_, reject) => {
      abort = () => reject(new Error("Report deadline reached."));
      readSignal.addEventListener("abort", abort, { once: true });
      if (readSignal.aborted) abort();
    });
    try { return await Promise.race([read(client, command, { signal: readSignal, now }), stopped]); }
    finally { readSignal.removeEventListener("abort", abort); }
  }

  async function readBudget(client, row) {
    if (range.currentMonth) {
      const overview = await boundedRead(client, { operation: "overview" });
      if (known(overview.hours?.remaining)) {
        row.remainingHours = overview.hours.remaining;
        row.budgetStatus = "complete";
        row.budgetPeriod = { start: overview.hours.budgetPeriodStart, stop: overview.hours.budgetPeriodEnd };
      } else if (known(overview.costBudget?.remainingHours)) {
        row.estimatedRemainingHours = overview.costBudget.remainingHours;
        row.budgetStatus = "estimated";
      }
      return;
    }
    const periods = [];
    let offset = 0;
    let completeHistory = false;
    for (let page = 0; page < 9; page++) {
      const history = await boundedRead(client, { operation: "budget_history", start: range.start, stop: range.stop, offset });
      if (!history.available || history.partial || !Array.isArray(history.periods)) break;
      periods.push(...history.periods);
      if (!history.hasMore) { completeHistory = true; break; }
      if (!Number.isSafeInteger(history.nextOffset) || history.nextOffset <= offset) break;
      offset = history.nextOffset;
    }
    const matches = periods.filter(period => period.type === "hours"
      && period.periodStart === range.start && period.periodEnd === range.stop
      && known(period.limit) && known(period.spent) && known(period.remaining));
    if (completeHistory && matches.length === 1) {
      const budget = matches[0];
      row.remainingHours = budget.remaining;
      row.budgetLimit = budget.limit;
      row.budgetSpent = budget.spent;
      row.budgetStatus = "complete";
      row.budgetPeriod = { start: budget.periodStart, stop: budget.periodEnd };
    }
  }

  async function worker() {
    while (cursor < clients.length) {
      const index = cursor++;
      const client = clients[index];
      const row = {
        client: client.display_name, slug: client.slug,
        trackedHours: null, knownHours: null, trackedSeconds: null,
        remainingHours: null, estimatedRemainingHours: null,
        daily: [], partial: true, status: "unavailable",
        budgetStatus: requested.remaining ? "unavailable" : "not_requested",
        budgetPeriod: null, budgetLimit: null, budgetSpent: null,
        byPerson: [], peopleStatus: requested.people ? "unavailable" : "not_requested",
      };
      rows[index] = row;
      if (!client.hubstaff_project_url) { row.status = "not_connected"; continue; }
      if (++startedClients > maximumClients || readSignal.aborted) { row.status = "deferred"; continue; }
      try {
        const command = { operation: "daily_time", start: range.start, stop: range.stop, offset: 0, includePeople: requested.people };
        const report = await boundedRead(client, command);
        if (report.available && known(report.totalHours)) {
          row.knownHours = report.totalHours;
          row.trackedSeconds = known(report.totalTrackedSeconds) ? report.totalTrackedSeconds : null;
          row.partial = report.partial === true;
          row.daily = Array.isArray(report.daily) ? [...report.daily] : [];
          if (requested.people && Array.isArray(report.byPerson)) {
            row.byPerson = report.byPerson;
            row.peopleStatus = report.partial || report.peopleStatus !== "complete" ? "partial" : "complete";
          }
          let page = report;
          let previousOffset = 0;
          while (page.hasMore && row.daily.length < 366) {
            const offset = page.nextOffset;
            if (!Number.isSafeInteger(offset) || offset <= previousOffset) { row.partial = true; break; }
            page = await boundedRead(client, { ...command, offset });
            if (!page.available || !Array.isArray(page.daily) || !page.daily.length) { row.partial = true; break; }
            row.daily.push(...page.daily);
            row.partial ||= page.partial === true;
            previousOffset = offset;
          }
          const dates = new Set(row.daily.map(day => day.date));
          if (page.hasMore || dates.size < range.days || row.daily.some(day => !known(day.hours))) row.partial = true;
          row.trackedHours = row.partial ? null : row.knownHours;
          row.status = row.partial ? "partial" : "complete";
        }
      } catch { row.status = readSignal.aborted ? "timed_out" : "unavailable"; }
      // Budget availability is independent of whether daily time is available.
      if (requested.remaining && !readSignal.aborted) {
        try { await readBudget(client, row); }
        catch { row.budgetStatus = "unavailable"; }
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  return rows;
}

// Compatibility adapter for older callers and deterministic renderer tests.
export async function loadAdminHourEvidence(db, {
  query, clientSlug = "", hasAttachments = false, signal, now = new Date(), read = readHubstaffProjectData, maximumMs = 12000,
} = {}) {
  if (!/\b(?:hours?|hrs?|tracked|tracking|time|budget|remaining)\b/i.test(query || "") || hasAttachments || hasSuppliedHourData(query)) return null;
  if (/\b(?:ai|api|tokens?|credits?|openai|openrouter)\b/i.test(query) && !/\bhubstaff\b/i.test(query)) return null;
  const range = adminHourRange(query, now, reportingZone());
  if (range.unavailable) return { kind: "hubstaff_hours", range, rows: [], complete: false, message: range.unavailable };
  const result = await db.query(`SELECT id,slug,display_name,hubstaff_project_url,hubstaff_tracking_project_id,hubstaff_monthly_hours_limit
    FROM portal_clients WHERE ($1='' OR slug=$1) ORDER BY display_name,id LIMIT 51`, [clientSlug]);
  const clients = result.rows.slice(0, MAX_CLIENTS);
  const requested = getAdminHourIntent(query);
  const rows = await collectHours(clients, { range, requested, signal, now, read, maximumMs });
  return {
    kind: "hubstaff_hours", range, rows, requestedMetrics: requested,
    complete: result.rows.length <= MAX_CLIENTS && rows.every(row => row.status === "complete"),
    totalClients: result.rows.length > MAX_CLIENTS ? null : clients.length, moreClients: result.rows.length > MAX_CLIENTS,
    fetchedAt: now.toISOString(), scope: clientSlug || "all_clients",
    metric: /\b(?:remaining|left|available|have)\b/i.test(query) && !/\b(?:used|tracked|spent)\b/i.test(query) ? "remaining" : "tracked",
    message: !rows.length ? "No clients are connected to this admin workspace." : "",
  };
}

// The model selects this read with typed scope, dates and requested measures.
// The caller must have verified AOC-admin authorization. Project bindings and
// totals remain server-owned; no natural-language classifier grants data access.
export async function readAdminHourReport(db, {
  scope = "selected", clientSlug = "", start, stop, offset = 0,
  includePeople = false, includeBudget = false,
  signal, now = new Date(), read = readHubstaffProjectData, maximumMs = 16000,
} = {}) {
  if (!["selected", "all"].includes(scope) || (scope === "selected" && !/^[a-z0-9][a-z0-9._-]{2,49}$/.test(clientSlug))
    || !Number.isSafeInteger(offset) || offset < 0 || offset > 10000
    || typeof includePeople !== "boolean" || typeof includeBudget !== "boolean") {
    return { available: false, message: "Select a registered client, or explicitly request scope=all, with a valid page." };
  }
  const range = checkedRange(start, stop, now, reportingZone());
  if (range.unavailable) return { available: false, message: range.unavailable };
  const requested = { tracked: true, remaining: includeBudget, people: includePeople, assignments: false };
  const result = await db.query(`SELECT id,slug,display_name,hubstaff_project_url,hubstaff_tracking_project_id,hubstaff_monthly_hours_limit,
    COUNT(*) OVER() AS total_clients FROM portal_clients WHERE ($1='' OR slug=$1)
    ORDER BY display_name,id LIMIT 13 OFFSET $2`, [scope === "all" ? "" : clientSlug, offset]);
  const clients = result.rows.slice(0, REPORT_PAGE_SIZE);
  const hasMore = result.rows.length > REPORT_PAGE_SIZE;
  const rows = await collectHours(clients, { range, requested, signal, now, read, maximumMs, maximumClients: REPORT_PAGE_SIZE });
  const pageComplete = rows.length > 0 && rows.every(row => row.status === "complete");
  const budgetComplete = rows.length > 0 && rows.every(row => row.budgetStatus === "complete");
  const peopleComplete = rows.length > 0 && rows.every(row => row.peopleStatus === "complete");
  const sum = field => rounded(rows.reduce((total, row) => total + (known(row[field]) ? row[field] : 0), 0));
  const recordedHours = rounded(rows.reduce((total, row) => total
    + (known(row.trackedSeconds) ? row.trackedSeconds / 3600 : known(row.knownHours) ? row.knownHours : 0), 0));
  const dailyMap = new Map();
  for (const row of rows) {
    for (const day of row.daily) {
      const value = dailyMap.get(day.date) || { date: day.date, recordedHours: 0, clientsWithData: 0 };
      if (known(day.hours)) {
        value.recordedHours += known(day.trackedSeconds) ? day.trackedSeconds / 3600 : day.hours;
        value.clientsWithData++;
      }
      dailyMap.set(day.date, value);
    }
  }
  const daily = [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date)).map(day => ({
    date: day.date, hours: pageComplete && day.clientsWithData === rows.length ? rounded(day.recordedHours) : null,
    recordedHours: rounded(day.recordedHours),
  }));
  const safeRows = rows.map(row => {
    const { daily: _daily, ...rest } = row;
    return { ...rest, byPerson: rest.byPerson.slice(0, 100), peopleTruncated: rest.byPerson.length > 100 };
  });
  const recordedClients = rows.filter(row => known(row.knownHours)).length;
  return {
    available: rows.length > 0, kind: "hubstaff_hours", scope: scope === "all" ? "all_clients" : clientSlug,
    range, fetchedAt: now.toISOString(), dateBasis: "Hubstaff organization calendar dates",
    requestedMetrics: requested, rows: safeRows, daily,
    totals: { trackedHours: pageComplete ? recordedHours : null,
      recordedHours: recordedClients ? recordedHours : null,
      remainingHours: includeBudget && budgetComplete ? sum("remainingHours") : null },
    coverage: { returnedClients: rows.length, clientsWithRecordedTime: recordedClients, pageComplete,
      budgetComplete: includeBudget ? budgetComplete : null, peopleComplete: includePeople ? peopleComplete : null },
    complete: pageComplete && offset === 0 && !hasMore && (!includeBudget || budgetComplete) && (!includePeople || peopleComplete)
      && !safeRows.some(row => row.peopleTruncated),
    totalClients: result.rows[0]?.total_clients == null ? null : Number(result.rows[0].total_clients),
    offset, hasMore, nextOffset: hasMore ? offset + REPORT_PAGE_SIZE : null,
    notice: "Totals and daily values cover only this page's clients; follow nextOffset to cover every client. "
      + "Recorded hours can be a partial lower bound; null is unavailable, not zero. Per-person totals cover the entire requested period "
      + "for that client and are not added again for daily pagination. Tracking time does not establish task assignment or completion. "
      + "Keep people labeled by client; identical display names are not proof of the same person. "
      + "Historical remaining hours require an exact matching hour-budget period; money-based estimates are labeled separately.",
    ...(!rows.length ? { message: "No registered clients matched this scope or page." } : {}),
  };
}
