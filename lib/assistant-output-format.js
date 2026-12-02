// Shared, bounded display contract. Data is rendered as text/SVG, never executable code.
export const OUTPUT_POLICY = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
export const OUTPUT_PATH = "{widget,children,2,onClickAction,payload,output}";
export const OUTPUT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const text = (v, max) => typeof v === "string" && v.length <= max;
const list = (v, max) => Array.isArray(v) && v.length <= max;
const number = v => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 1e12;
export function validReport(v) {
  return v && typeof v === "object" && !Array.isArray(v)
    && text(v.summary, 4000) && list(v.metrics, 8)
    && v.metrics.every(m => m && text(m.label,100) && text(m.value,100) && text(m.detail,300))
    && list(v.sections,8) && v.sections.every(s => s && text(s.heading,160) && text(s.body,6000))
    && list(v.notes,12) && v.notes.every(n => text(n,1000))
    && (v.table === null || (v.table && list(v.table.columns,10) && v.table.columns.length > 0
      && v.table.columns.every(c => text(c,160)) && list(v.table.rows,100)
      && v.table.rows.every(r => Array.isArray(r) && r.length === v.table.columns.length
        && r.every(c => c === null || text(c,1000) || number(c)))))
    && list(v.charts,6) && v.charts.every(c => c && ["bar","line","donut"].includes(c.type)
      && text(c.title,180) && c.title && text(c.unit,40) && text(c.source,500) && c.source
      && text(c.period,160) && c.period && list(c.labels,50) && c.labels.length > 0
      && c.labels.every(l => text(l,100)) && list(c.series,5) && c.series.length > 0
      && c.series.every(s => s && text(s.name,100) && text(s.color,7)
        && /^(#[0-9a-f]{6})?$/i.test(s.color) && list(s.values,50)
        && s.values.length === c.labels.length && s.values.every(n => n === null || number(n)))
      && (c.type !== "donut" || (c.series.length === 1 && c.series[0].values.every(n => n === null || n >= 0))))
    && Boolean(v.summary || v.metrics.length || v.sections.length || v.charts.length || v.table);
}
export function validOutput(v) {
  try {
    return Boolean(v?.version === 1 && OUTPUT_ID.test(v.id) && (v.replacesId === undefined || OUTPUT_ID.test(v.replacesId)) && text(v.title,200) && v.title.trim()
      && text(v.createdAt,60) && Number.isFinite(Date.parse(v.createdAt))
      && JSON.stringify(v).length <= 180000
      && (v.kind === "report" ? validReport(v.content)
        : v.kind === "html" && text(v.content?.html,150000) && v.content.html.trim()));
  } catch { return false; }
}
export function isolatedDocument(html) {
  // A restrictive policy precedes all supplied markup, including on download.
  return '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'
    + OUTPUT_POLICY.replaceAll('"',"&quot;") + '"></head><body>' + html + '</body></html>';
}
export function outputCsv(table) {
  const cell = value => {
    const text = value == null ? "" : String(value);
    // Prevent spreadsheet formula execution when a client opens a CSV.
    const safe = typeof value === "string" && /^[\s]*[=+@-]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"','""') + '"';
  };
  return [table.columns,...table.rows].map(row => row.map(cell).join(",")).join("\r\n");
}
