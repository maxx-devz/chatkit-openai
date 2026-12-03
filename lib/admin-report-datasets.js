// Short-lived, request-local data for an already authorized Hubstaff task read.
// A reference can only point to data validated and captured in this request.
const maxRows = 100;
const isoDate = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const validHours = value => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1e9;

function taskDataset(source) {
  const { start, stop } = source.requestedRange ?? {};
  if (!isoDate(start) || !isoDate(stop) || start > stop || source.hasMore || source.peopleTruncated || (source.offset ?? 0) !== 0
    || !Array.isArray(source.daily) || !Array.isArray(source.byPersonDaily)
    || !source.daily.length || source.daily.length > maxRows || source.byPersonDaily.length > maxRows) return null;
  const dayCount = (Date.parse(stop) - Date.parse(start)) / 86400000 + 1;
  if (dayCount !== source.daily.length) return null;
  const days = new Map();
  for (const day of source.daily) {
    if (!isoDate(day?.date) || day.date < start || day.date > stop || days.has(day.date)
      || (day.hours !== null && !validHours(day.hours))) return null;
    days.set(day.date, { hours: day.hours, total: 0, rows: [], people: new Set() });
  }
  for (const row of source.byPersonDaily) {
    const day = days.get(row?.date);
    if (!day || day.hours === null || typeof row.person !== "string" || !row.person.trim() || row.person.length > 160
      || !validHours(row.hours) || !Number.isSafeInteger(row.trackedSeconds) || row.trackedSeconds <= 0
      || typeof row.personRef !== "string" || day.people.has(row.personRef)) return null;
    day.people.add(row.personRef);
    day.total += row.trackedSeconds;
    day.rows.push([row.date, row.person, row.trackedSeconds / 3600]);
  }
  const rows = [];
  for (const [date, day] of [...days].sort(([first], [second]) => first.localeCompare(second))) {
    if (day.hours !== null && Math.round(day.total / 36) / 100 !== day.hours) return null;
    if (day.rows.length) rows.push(...day.rows);
    else rows.push([date, null, day.hours]);
  }
  if (rows.length > maxRows) return null;
  return {
    table: { columns: ["Date", "Contributor", "Tracked hours"], rows },
    start, stop, partial: source.partial === true || rows.some(row => row[2] === null),
    totalHours: validHours(source.totalHours) ? source.totalHours : null,
    coverage: source.partial === true || rows.some(row => row[2] === null)
      ? "Hubstaff coverage is incomplete. Blank time values are unavailable. Totals include the hours that could be verified."
      : "Task-specific time from Hubstaff. Empty activity is zero only on dates that were fully verified.",
  };
}

export function defaultTaskReportInteraction(dataset, type = "line") {
  return {
    version: 1,
    table: true,
    date: { column: 0, start: dataset.start, end: dataset.stop, presets: [{ label: "Last saved day", days: 1 }] },
    filters: [{ label: "Contributor", column: 1, mode: "multiple" }],
    metrics: [{ label: "Tracked hours", op: "sum", column: 2, unit: "hours" }],
    charts: [{ title: "Tracked hours", type, groupBy: type === "donut" ? 1 : 0,
      op: "sum", column: 2, unit: "hours", switchable: true }],
  };
}

export function createAdminReportDatasets() {
  const datasets = new Map();
  const references = new Map();
  return {
    summarize(value) {
      if (value?.available !== true || value.scope !== "admin_task_link" || value.kind !== "hubstaff_task_time") return value;
      const dataset = taskDataset(value);
      if (!dataset) return value;
      const key = JSON.stringify([value.taskId, value.taskUrl, dataset.start, dataset.stop]);
      let datasetRef = references.get(key);
      if (!datasetRef) {
        if (datasets.size >= 6) return value;
        datasetRef = "task-time-" + (datasets.size + 1);
        references.set(key, datasetRef);
        datasets.set(datasetRef, dataset);
      }
      return {
        available: true,
        kind: value.kind,
        taskId: value.taskId,
        partial: dataset.partial,
        totalHours: dataset.totalHours,
        dateRange: { start: dataset.start, stop: dataset.stop },
        datasetRef,
        columns: dataset.table.columns,
        rowCount: dataset.table.rows.length,
        notice: dataset.coverage + " Use datasetRef in render_admin_dashboard. Leave table null and use column indices 0, 1, and 2 for local date, contributor, and hours controls. The portal supplies the saved rows directly.",
      };
    },
    get(ref) { return datasets.get(ref); },
  };
}
