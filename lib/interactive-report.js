import { validReport } from "./assistant-output-format.js";
import { runInteractiveReport } from "./interactive-report-runtime.js";

const MAX_LAYOUT = 24000;
const MAX_DEFINITION = 12000;
const MAX_PAYLOAD = 150000;
const text = (v, limit) => typeof v === "string" && v.trim() && v.length <= limit;
const numeric = v => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 1e12;
const exact = (v, keys) => v && typeof v === "object" && !Array.isArray(v)
  && Object.keys(v).every(key => keys.includes(key));
const boundedList = (v, max, check) => Array.isArray(v) && v.length <= max && v.every(check);

function isoDate(value) {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validFormula(tokens, inputCount, metricCount) {
  if (!Array.isArray(tokens) || tokens.length < 1 || tokens.length > 25) return false;
  let depth = 0;
  for (const token of tokens) {
    if (numeric(token)) {
      depth++;
      continue;
    }
    if (typeof token !== "string") return false;
    const ref = /^(input|metric):([0-9])$/.exec(token);
    if (ref && Number(ref[2]) < (ref[1] === "input" ? inputCount : metricCount)) {
      depth++;
    } else if (["+", "-", "*", "/"].includes(token) && depth >= 2) {
      depth--;
    } else {
      return false;
    }
  }
  return depth === 1;
}

export function validInteractiveReport(content) {
  const v = content?.interaction;
  if (!exact(v, ["version", "date", "filters", "table", "metrics", "charts", "inputs", "calculations"]) || v.version !== 1) return false;
  const table = content.table;
  if (table && (!Array.isArray(table.columns) || !Array.isArray(table.rows)
    || !table.rows.every(Array.isArray))) return false;
  const column = index => Number.isInteger(index) && index >= 0 && index < (table?.columns?.length ?? 0);
  const measure = index => column(index) && table.rows.every(row => row[index] === null || numeric(row[index]));
  const aggregate = def => def.op === "count" ? def.column == null
    : ["sum", "average"].includes(def.op) && measure(def.column);
  if (v.date != null && (!exact(v.date, ["column", "start", "end", "presets"]) || !column(v.date.column)
    || !isoDate(v.date.start) || !isoDate(v.date.end) || v.date.start > v.date.end
    || !table.rows.every(row => {
      const value = row[v.date.column];
      return value === null || (isoDate(value) && value >= v.date.start && value <= v.date.end);
    })
    || !boundedList(v.date.presets ?? [], 6, preset => exact(preset, ["label", "days"])
      && text(preset.label, 60) && Number.isInteger(preset.days) && preset.days >= 1 && preset.days <= 366))) return false;

  const filters = v.filters ?? [], metrics = v.metrics ?? [], charts = v.charts ?? [];
  const inputs = v.inputs ?? [], calculations = v.calculations ?? [];
  if (v.table !== undefined && typeof v.table !== "boolean") return false;
  if (!boundedList(filters, 5, def => exact(def, ["label", "column", "mode"]) && text(def.label, 80)
    && column(def.column) && ["select", "multiple", "checkbox"].includes(def.mode))) return false;
  if (!boundedList(metrics, 8, def => exact(def, ["label", "op", "column", "unit"])
    && text(def.label, 100) && (def.unit === undefined || text(def.unit, 30)) && aggregate(def))) return false;
  if (!boundedList(charts, 4, def => exact(def, ["title", "type", "groupBy", "op", "column", "unit", "switchable"])
    && text(def.title, 120) && column(def.groupBy) && aggregate(def)
    && ["bar", "line", "donut"].includes(def.type) && (def.unit === undefined || text(def.unit, 30))
    && (def.switchable === undefined || typeof def.switchable === "boolean"))) return false;
  if (!boundedList(inputs, 6, def => exact(def, ["label", "type", "min", "max", "step", "value"])
    && text(def.label, 80) && ["range", "number"].includes(def.type)
    && [def.min, def.max, def.step, def.value].every(numeric) && def.min < def.max
    && def.step > 0 && def.step <= def.max - def.min && def.value >= def.min && def.value <= def.max)) return false;
  if (!boundedList(calculations, 6, def => exact(def, ["label", "formula", "unit"])
    && text(def.label, 100) && (def.unit === undefined || text(def.unit, 30))
    && validFormula(def.formula, inputs.length, metrics.length))) return false;
  if (v.table && !table) return false;
  if (!v.date && !filters.length && !metrics.length && !charts.length && !calculations.length && !v.table) return false;
  if (content.layoutHtml !== undefined && (typeof content.layoutHtml !== "string" || content.layoutHtml.length > MAX_LAYOUT)) return false;
  return JSON.stringify(v).length <= MAX_DEFINITION && JSON.stringify(content).length <= MAX_PAYLOAD;
}

// Attach only a bounded definition. Invalid optional enhancements leave the
// existing report and downloads usable.
export function addInteractiveReport(content, definition, layoutHtml) {
  const candidate = { ...content, interaction: definition, ...(layoutHtml ? { layoutHtml } : {}) };
  return validInteractiveReport(candidate) ? candidate : content;
}

const css = `
:root {
  color-scheme: light;
  --surface: #ffffff; --canvas: #f4f6fa; --raised: #eef2fa; --ink: #18243a;
  --muted: #52617a; --line: #d8e0ec; --accent: #1949b6; --selection: #e5edff;
  --shadow: 0 10px 26px #172f5310;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    color-scheme: dark;
    --surface: #161d2b; --canvas: #101623; --raised: #202c40; --ink: #e9effb;
    --muted: #aab9d1; --line: #38465e; --accent: #aac6ff; --selection: #25385f;
    --shadow: 0 10px 26px #0004;
  }
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --surface: #161d2b; --canvas: #101623; --raised: #202c40; --ink: #e9effb;
  --muted: #aab9d1; --line: #38465e; --accent: #aac6ff; --selection: #25385f;
  --shadow: 0 10px 26px #0004;
}
* { box-sizing: border-box; }
body {
  margin: 0; padding: clamp(12px, 2.6vw, 24px); background: var(--canvas); color: var(--ink);
  font: 14px/1.55 system-ui, sans-serif; overflow-wrap: anywhere;
}
main, section, article, figure { min-width: 0; max-width: 100%; }
main svg { max-inline-size: 100%; }
:where(svg:not([width]):not(.aoc-report-plot)) { inline-size: min(2.5rem, 100%); block-size: auto; }
h1, h2, h3, p, figure { margin: 0; }
h1 { font-size: clamp(1.22rem, 3.7vw, 1.75rem); line-height: 1.15; letter-spacing: -.035em; }
h2 { font-size: clamp(1.08rem, 2.8vw, 1.28rem); line-height: 1.25; letter-spacing: -.02em; }
h3 { font-size: .94rem; line-height: 1.3; }
button, input, select {
  font: inherit; color: var(--ink); min-width: 0; max-width: 100%; padding: .48rem .64rem;
  border: 1px solid var(--line); border-radius: 8px; background: var(--surface);
}
button, summary, select, input[type="range"], input[type="radio"], input[type="checkbox"] { cursor: pointer; }
button:hover, summary:hover { color: var(--accent); }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
input[type="checkbox"], input[type="radio"], input[type="range"] { accent-color: var(--accent); }
input[type="range"] { display: block; width: 100%; padding-inline: 0; }
input[type="date"], input[type="search"] { width: 100%; min-height: 38px; }
.aoc-report-theme { width: fit-content; margin: 0 0 .9rem auto; }
.aoc-report-section { display: grid; gap: .8rem; margin-block: .75rem; }
.aoc-report-section:empty { display: none; }
.aoc-report-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 208px), 1fr)); gap: .7rem; }
.aoc-report-card {
  min-width: 0; margin: 0; padding: clamp(10px, 2vw, 16px);
  border: 1px solid var(--line); border-radius: 13px; background: var(--surface); color: var(--ink);
}
.aoc-report-card h3 { margin-bottom: .35rem; }
.aoc-report-card > p, .aoc-report-card small { color: var(--muted); }
.aoc-report-controls {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 145px), 1fr)); gap: .65rem;
  align-items: start; box-shadow: var(--shadow);
}
.aoc-report-controls > label { display: grid; gap: 4px; font-weight: 600; font-size: .81rem; }
.aoc-report-controls input { font-weight: 400; }
.aoc-report-controls > .aoc-report-segmented { grid-column: 1 / -1; }
.aoc-report-picker { position: relative; min-width: 0; }
.aoc-report-picker summary {
  display: grid; gap: 4px; list-style: none; padding: .28rem .65rem .37rem;
  border: 1px solid var(--line); border-radius: 8px; background: var(--surface);
}
.aoc-report-picker summary::-webkit-details-marker { display: none; }
.aoc-report-picker summary::after {
  content: ""; width: .43rem; height: .43rem; border-right: 1.5px solid; border-bottom: 1.5px solid;
  transform: rotate(45deg); position: absolute; inset: auto .75rem auto auto; top: 50%; margin-top: .2rem;
}
.aoc-report-picker summary strong { font-size: .88rem; padding-right: 1rem; }
.aoc-report-field-label { font-size: .74rem; color: var(--muted); font-weight: 600; }
.aoc-report-picker-options {
  position: absolute; z-index: 4; inset: calc(100% + .25rem) 0 auto; background: var(--surface);
  border: 1px solid var(--line); border-radius: 10px; box-shadow: var(--shadow);
  max-height: 14rem; overflow: auto; padding: .4rem; scrollbar-width: thin;
}
.aoc-report-picker-options label { display: flex; align-items: center; justify-content: space-between; gap: .45rem; padding: .36rem .4rem; }
.aoc-report-picker-options label:hover { background: var(--raised); border-radius: 6px; }
.aoc-report-segmented, .aoc-report-tabs {
  display: flex; flex-wrap: wrap; gap: .2rem; align-items: center; padding: .22rem;
  border: 1px solid var(--line); border-radius: 10px; background: var(--raised);
}
.aoc-report-segmented button, .aoc-report-tabs button {
  padding: .32rem .58rem; min-height: 34px; border-color: transparent; background: transparent; font-size: .8rem;
}
.aoc-report-tabs { margin-block: .6rem; width: fit-content; }
.aoc-report-segmented [aria-pressed="true"], .aoc-report-tabs [aria-selected="true"] {
  background: var(--surface); border-color: var(--line); color: var(--accent); font-weight: 650;
}
.aoc-report-number { font-size: clamp(1.25rem, 3vw, 1.7rem); font-weight: 720; font-variant-numeric: tabular-nums; line-height: 1.25; }
.aoc-report-scroll { overflow: auto; max-width: 100%; scrollbar-width: thin; }
.aoc-report-caption { text-align: left; font-weight: 650; padding: .55rem .65rem; }
table { border-collapse: separate; border-spacing: 0; width: 100%; background: var(--surface); color: var(--ink); }
td, th { padding: .5rem .66rem; border-bottom: 1px solid var(--line); text-align: left; }
th { background: var(--raised); }
tr:hover td { background: var(--raised); }
th button { white-space: normal; text-align: left; padding: .15rem .35rem; border-color: transparent; background: transparent; font-size: .82rem; font-weight: 650; }
.aoc-report-visual { position: relative; min-width: 0; container-type: inline-size; }
.aoc-report-plot { display: block; width: 100%; height: auto; max-height: 300px; color: var(--muted); }
.aoc-report-axis { font-size: 13px; }
.aoc-report-gridline { stroke: var(--line); stroke-dasharray: 3 4; }
.aoc-report-donut-total { font-size: 26px; font-weight: 710; }
.aoc-report-mark { cursor: pointer; transition: opacity .18s ease, filter .18s ease; }
.aoc-report-mark:focus-visible, .aoc-report-mark:hover { filter: brightness(1.2); opacity: 1; outline-offset: 2px; }
.aoc-report-mark.muted { opacity: .22; }
.aoc-report-graphic { animation: aoc-chart-enter .22s ease-out; }
@keyframes aoc-chart-enter { from { opacity: .15; transform: translateY(3px); } to { opacity: 1; transform: translateY(0); } }
.aoc-report-tooltip {
  pointer-events: none; position: absolute; z-index: 1; inset: .25rem .55rem auto auto;
  max-width: min(80%, 16rem); display: grid; gap: 2px; box-shadow: var(--shadow);
  border: 1px solid var(--line); border-radius: 9px; padding: .4rem .65rem; background: var(--surface); color: var(--ink);
  font-size: .77rem;
}
.aoc-report-tooltip span, .aoc-report-empty, .aoc-report-status { color: var(--muted); }
.aoc-report-legend { display: flex; justify-content: center; flex-wrap: wrap; gap: 3px; }
.aoc-report-legend button { display: flex; align-items: center; gap: .3rem; border-color: transparent; padding: .25rem .4rem; font-size: .75rem; }
.aoc-report-legend button[aria-pressed="true"] { background: var(--selection); border-color: var(--line); }
.aoc-report-legend button span:first-child { width: 9px; height: 9px; border-radius: 50%; flex: none; }
.aoc-report-chart-data { margin-top: .65rem; font-size: .83rem; }
.aoc-report-status { margin-block: .45rem; font-size: .78rem; }
.aoc-report-empty { padding: 1rem 0; font-size: .86rem; }
@container (max-width: 390px) {
  .aoc-report-extra-tick { display: none; }
  .aoc-report-axis { font-size: 20px; }
}
`;

function safeJson(value) {
  return JSON.stringify(value).replaceAll("<", "\\u003c").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
}

export async function interactiveReportDocument(content, nonce) {
  if (!validReport(content) || !validInteractiveReport(content) || !/^[A-Za-z0-9+/=]{16,128}$/.test(nonce)) return null;

  const data = {
    layout: content.layoutHtml ?? "",
    interaction: content.interaction,
    table: content.table ? { columns: content.table.columns, rows: content.table.rows } : null,
    summary: content.summary,
    sections: content.sections.map(({ heading, body }) => ({ heading, body })),
    notes: content.notes,
    staticMetrics: content.metrics.map(({ label, value, detail }) => ({ label, value, detail })),
    staticCharts: content.charts.map(({ title, period, source, labels, series, type }) => ({
      title, period, source, labels, type,
      series: series.map(({ name, color, values }) => ({ name, color, values })),
    })),
  };
  const runtime = "(" + runInteractiveReport.toString() + ")();";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(runtime));
  const hash = btoa(String.fromCharCode(...new Uint8Array(digest)));
  const policy = "default-src 'none'; script-src 'sha256-" + hash + "'; style-src 'unsafe-inline'; "
    + "connect-src 'none'; img-src 'none'; font-src 'none'; frame-src 'none'; worker-src 'none'; "
    + "media-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    + '<meta http-equiv="Content-Security-Policy" content="' + policy + '">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + "<title>Interactive report</title><style>" + css + "</style></head>"
    + '<body><p id="report-startup" role="status">If the interactive view does not open, use Data &amp; charts.</p>'
    + '<script id="report-data" type="application/json">' + safeJson(data) + '</script>'
    + '<script nonce="' + nonce + '">' + runtime + '</script></body></html>';
}

