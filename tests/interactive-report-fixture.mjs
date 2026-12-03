export const reportId = "62d87581-b802-4514-8d85-52b02bf80c3e";
export const interactiveOutput = {
  version: 1,
  id: reportId,
  kind: "report",
  title: "Interactive fixture",
  createdAt: "2026-12-03T04:00:00Z",
  content: {
    summary: "Synthetic work records.",
    metrics: [],
    charts: [],
    sections: [],
    notes: ["Only the supplied period is covered."],
    table: {
      columns: ["Date", "Contributor", "Category", "Hours"],
      rows: [
        ["2026-12-01", "Alex", "Build", 2],
        ["2026-12-02", "Sam", "Review", 6],
        ["2026-12-03", "Alex", "Build", 10],
        ["2026-12-03", "Sam", "Build", null],
      ],
    },
    interaction: {
      version: 1,
      date: { column: 0, start: "2026-12-01", end: "2026-12-03", presets: [{ label: "Last saved day", days: 1 }] },
      filters: [{ label: "Contributor", column: 1, mode: "select" }, { label: "Category", column: 2, mode: "checkbox" }],
      table: true,
      metrics: [{ label: "Filtered hours", op: "sum", column: 3, unit: "hours" }],
      charts: [{ title: "Filtered activity", type: "bar", groupBy: 0, op: "sum", column: 3, unit: "hours", switchable: true }],
      inputs: [{ label: "Share percent", type: "range", min: 0, max: 100, step: 1, value: 50 }],
      calculations: [{ label: "Adjusted hours", formula: ["metric:0", "input:0", "*", 100, "/"], unit: "hours" }],
    },
    layoutHtml: [
      "<style>.report-designed{display:grid;gap:12px;color:#183557}.summary-line{border-top:3px solid #3167ab}</style>",
      '<main class="report-designed"><h2 class="summary-line">Work activity dashboard</h2><div id="aoc-controls"></div>',
      '<div id="aoc-live-metric-0"></div><div id="aoc-status"></div>',
      '<div data-report-tabs aria-label="Report pages"><section aria-label="Trends"><div id="aoc-live-chart-0"></div></section>',
      '<section aria-label="Records"><div id="aoc-table"></div></section></div>',
      '<details><summary>Calculation inputs</summary><div id="aoc-calculator-0"></div><div id="aoc-calculator-1"></div></details>',
      '<svg viewBox="0 0 24 24" aria-label="Authored decoration"><circle cx="12" cy="12" r="4" fill="#2563eb"/></svg>',
      '</main>',
    ].join(""),
  },
};

