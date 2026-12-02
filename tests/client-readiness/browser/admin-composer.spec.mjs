import { test, expect } from "@playwright/test";
import { ADMIN_WIDGETS } from "../../../lib/admin-assistant-widgets.js";
import { buildAdminHourWidget } from "../../../lib/admin-hour-widget.js";
import { assistantHistoryKey } from "../../../lib/admin-assistant-window.js";
import { adminWidgetNotice } from "../../../lib/admin-assistant-visuals.js";

const historyKey = assistantHistoryKey("fixture-admin");

const report = {
  version: 1, id: "40cc95ac-79a3-4f62-bac7-c28de16e2e0a",
  title: "Synthetic time distribution", kind: "report",
  createdAt: "2026-12-02T00:00:00Z",
  content: {
    summary: "Synthetic fixture only.",
    metrics: [{ label: "Total hours", value: "10", detail: "Test dataset" }],
    sections: [], notes: [], table: null,
    charts: [{ type: "donut", title: "Hours by category", labels: ["A", "B"],
      series: [{ name: "Hours", values: [0, 10], color: "" }],
      unit: "hours", source: "Synthetic fixture", period: "Test period" }],
  },
};

async function setup(page, { failure = false, output = report } = {}) {
  const state = { requests: [] };
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/admin/provider-settings") {
      return route.fulfill({ json: { activeProvider: "openai", providers: [{ id: "openai", model: "fixture-model" }] } });
    }
    if (url.pathname === "/api/admin/assistant" && route.request().method() === "POST") {
      const req = route.request();
      state.requests.push({ body: req.postData(), headers: req.headers() });
      const payload = failure
        ? [{ type: "error", code: "invalid_dashboard", message: "The selected widget could not be built from the response." }]
        : [{ type: "dashboard", output },
           { type: "delta", delta: "Your widget is ready in the dashboard below." },
           { type: "done", model: "fixture-model" }];
      return route.fulfill({ contentType: "application/x-ndjson", body: payload.map(v => JSON.stringify(v)).join("\n") + "\n" });
    }
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/admin-composer");
  await expect(input(page)).toBeVisible();
  return state;
}
const input = page => page.getByRole("combobox", { name: "Message AOC Admin Assistant" });
const send = page => page.getByRole("button", { name: "Ask assistant", exact: true });
const library = page => page.getByRole("complementary", { name: "Generated files", exact: true });
const card = (page, output) => page.getByRole("button", { name: `Open preview: ${output.title}`, exact: true });
const file = (page, output) => library(page).getByRole("button", { name: `Open generated file: ${output.title}`, exact: true });
const close = page => page.getByRole("dialog").getByRole("button", { name: "Close preview", exact: true });
async function ask(page, text) { await input(page).fill(text); await send(page).click(); }
async function noOverflow(page) { expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true); }
function historySession(title, outputs, view) {
  return { id: "admin-session-" + title.replaceAll(" ", "-"), title, customTitle: true, clientSlug: "", updatedAt: "2026-12-02T00:00:00Z",
    messages: outputs.flatMap((output, i) => [{ id: title + "-user-" + i, role: "user", content: "Create " + output.title },
      { id: title + "-assistant-" + i, role: "assistant", content: "Your widget is ready in the dashboard above.", dashboard: output }]),
    ...(view ? { dashboardView: view } : {}) };
}
async function seedHistory(page, sessions) {
  await page.addInitScript(({ key, value }) => { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value)); }, { key: historyKey, value: sessions });
}
const copyOutput = (id, title) => ({ ...report, id: "00000000-0000-4000-8000-" + String(id).padStart(12, "0"), title });

// Preserve the original composer, keyboard and attachment coverage.
test("plus opens upload and nested widgets without a provider request", async ({ page }) => {
  const state = await setup(page), plus = page.getByRole("button", { name: "Add files or widgets" });
  await plus.click();
  await expect(page.getByRole("menuitem", { name: /Upload files/ })).toBeVisible();
  await page.getByRole("menuitem", { name: /Dashboard widgets/ }).click();
  await expect(page.getByRole("menuitem", { name: /Line chart/ })).toBeVisible();
  await page.getByRole("menuitem", { name: /Pie chart/ }).click();
  await expect(input(page)).toHaveValue("@Pie chart ");
  await expect(page.locator("mark").first()).toHaveCSS("color", "rgb(7, 94, 181)");
  await plus.click(); await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0); await expect(plus).toBeFocused();
  expect(state.requests).toHaveLength(0); await noOverflow(page);
});

test("mention completion sends once, creates cards, and does not open a preview automatically", async ({ page }) => {
  const state = await setup(page);
  await input(page).fill("Create @pi");
  await expect(page.getByRole("option", { name: /Pie chart/ })).toBeVisible();
  await input(page).press("Enter"); await expect(input(page)).toHaveValue("Create @Pie chart ");
  expect(state.requests).toHaveLength(0);
  await input(page).press("Shift+Enter"); await input(page).pressSequentially("A = 0 hours, B = 10 hours, fixture data.");
  await input(page).press("Enter");
  await expect(card(page, report)).toBeVisible(); await expect(file(page, report)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Generated admin dashboard" })).toHaveCount(0);
  await expect(page.getByText("Your generated output is ready to view.", { exact: true })).toBeVisible();
  expect(state.requests).toHaveLength(1); expect(JSON.parse(state.requests[0].body).widgetType).toBe("pie");
  await noOverflow(page);
});

test("natural requests create saved cards without choosing a widget", async ({ page }) => {
  const state = await setup(page);
  await ask(page, "Show a chart of A = 0 and B = 10 sample hours.");
  await expect(card(page, report)).toBeVisible();
  await expect(file(page, report)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(JSON.parse(state.requests[0].body).widgetType).toBeUndefined();
  await noOverflow(page);
});

test("files are staged until Ask assistant and contents are not saved in browser history", async ({ page }) => {
  const state = await setup(page);
  const fixture = { name: "fixture.csv", mimeType: "text/csv", buffer: Buffer.from("Category,Hours\nFIXTURE_FILE_CONTENT_ONLY,10") };
  await page.locator('input[type=file]').setInputFiles(fixture);
  await expect(page.getByRole("list", { name: "Attached files" })).toContainText("fixture.csv");
  expect(state.requests).toHaveLength(0);
  await page.getByRole("button", { name: "Remove fixture.csv" }).click();
  await expect(page.getByRole("list", { name: "Attached files" })).toHaveCount(0);
  await page.locator('input[type=file]').setInputFiles(fixture);
  await ask(page, "Summarize the attachment");
  await expect(card(page, report)).toBeVisible();
  expect(state.requests).toHaveLength(1); expect(state.requests[0].headers["content-type"]).toMatch(/multipart\/form-data/);
  expect(state.requests[0].body).toContain("FIXTURE_FILE_CONTENT_ONLY");
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), historyKey)).toContain("fixture.csv");
  const saved = await page.evaluate(key => localStorage.getItem(key), historyKey);
  expect(saved).not.toContain("FIXTURE_FILE_CONTENT_ONLY");
});

test("unknown mentions and client context retain their existing boundaries", async ({ page }) => {
  const state = await setup(page);
  await input(page).fill("@unknown"); await expect(page.getByText(/No matching widget/)).toBeVisible();
  await page.getByRole("heading", { name: "AOC Admin Assistant" }).click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await page.getByLabel("Client context").selectOption("alpha");
  await ask(page, "@Pie chart Show A=0, B=10 from supplied fixture.");
  await expect(file(page, report)).toBeVisible();
  await page.getByLabel("Client context").selectOption("beta");
  await expect(file(page, report)).toHaveCount(0);
  await expect(input(page)).toHaveValue("");
  await page.getByLabel("Client context").selectOption("alpha");
  await expect(file(page, report)).toBeVisible();
  expect(state.requests).toHaveLength(1);
});

test("failed widget response has no saved output and no automatic paid retry", async ({ page }) => {
  const state = await setup(page, { failure: true });
  await ask(page, "@Pie chart A=1 B=2 fixture.");
  await expect(page.getByRole("region", { name: "AOC Admin Assistant", exact: true }).getByRole("alert")).toContainText("could not be built");
  await expect(file(page, report)).toHaveCount(0); await expect(card(page, report)).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0); expect(state.requests).toHaveLength(1);
});

const verifiedHours = { kind: "hubstaff_hours", range: { start: "2026-12-01", stop: "2026-12-02", days: 2 }, complete: true, fetchedAt: "2026-12-02T00:00:00Z",
  rows: [{ client: "Alpha", trackedHours: 3, knownHours: 3, remainingHours: 7, estimatedRemainingHours: null, status: "complete", daily: [{ date: "2026-12-01", hours: 1 }, { date: "2026-12-02", hours: 2 }] },
    { client: "Beta", trackedHours: 0, knownHours: 0, remainingHours: 2, estimatedRemainingHours: null, status: "complete", daily: [{ date: "2026-12-01", hours: 0 }, { date: "2026-12-02", hours: 0 }] }] };

for (const widget of ADMIN_WIDGETS) {
  test(`verified ${widget.label} renders inside the modal`, async ({ page }) => {
    const output = buildAdminHourWidget(verifiedHours, widget.id);
    const state = await setup(page, { output });
    await page.getByRole("button", { name: "Choose a dashboard widget" }).click();
    await page.getByRole("menuitem", { name: new RegExp("^" + widget.label) }).click();
    await input(page).pressSequentially("Show verified project hours"); await send(page).click();
    await expect(card(page, output)).toBeVisible(); await expect(file(page, output)).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0); await card(page, output).click();
    const dialog = page.getByRole("dialog", { name: output.title, exact: true });
    await expect(dialog).toBeVisible();
    if (widget.id === "html") {
      await expect(dialog.locator("iframe")).toHaveAttribute("sandbox", "");
      await expect(dialog.frameLocator("iframe").getByRole("heading", { name: "Project hours", exact: true })).toBeVisible();
    } else if (widget.id === "table") {
      await expect(dialog.getByRole("table", { name: "Report data", exact: true })).toBeVisible();
    } else { await expect(dialog.getByRole("img").first()).toBeVisible(); }
    await close(page).click(); await expect(dialog).toHaveCount(0);
    await expect(card(page, output)).toBeFocused();
    expect(state.requests).toHaveLength(1); expect(JSON.parse(state.requests[0].body).widgetType).toBe(widget.id);
    await noOverflow(page);
  });
}

test("missing data notice is saved and remains readable", async ({ page }) => {
  const output = adminWidgetNotice("bar", "Which date range should the bar chart show?");
  const state = await setup(page, { output }); await ask(page, "@Bar chart Show the requested dataset");
  await expect(card(page, output)).toContainText("Data needed"); await expect(file(page, output)).toBeVisible();
  await card(page, output).click();
  await expect(page.getByRole("dialog").getByText("Which date range should the bar chart show?", { exact: true })).toBeVisible();
  await close(page).click(); await expect(page.getByRole("button", { name: "Retry response" })).toHaveCount(0);
  expect(state.requests).toHaveLength(1);
});

test("close and Escape restore focus, preserve scroll, and make no AI request", async ({ page }) => {
  const state = await setup(page); await ask(page, "@Pie chart Show fixture data");
  const opener = card(page, report); await opener.scrollIntoViewIfNeeded();
  const original = await opener.evaluate(el => {
    const scroll = el.closest('[aria-live="polite"]');
    return { windowY: window.scrollY, chatY: scroll?.scrollTop ?? 0, overflow: document.body.style.overflow };
  });
  await opener.click();
  await expect(page.getByRole("dialog")).toBeVisible(); await expect(close(page)).toBeFocused();
  await expect(page.getByRole("dialog").getByRole("img", { name: /Hours by category/ })).toBeVisible();
  await close(page).click(); await expect(page.getByRole("dialog")).toHaveCount(0); await expect(opener).toBeFocused();
  expect(await opener.evaluate(el => ({ windowY: window.scrollY, chatY: el.closest('[aria-live="polite"]')?.scrollTop ?? 0, overflow: document.body.style.overflow }))).toEqual(original);
  await file(page, report).click(); await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape"); await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(file(page, report)).toBeFocused(); expect(state.requests).toHaveLength(1);
});

test("old minimized and closed outputs survive, reopen from sidebar, and persist after reload", async ({ page }) => {
  const outputs = Array.from({ length: 6 }, (_, i) => copyOutput(200 + i, "Saved output " + i));
  await seedHistory(page, [historySession("Many saved previews", outputs, { open: [outputs[5].id], minimized: [outputs[4].id], closed: [outputs[0].id], known: outputs.map(o => o.id) })]);
  const state = await setup(page);
  await expect(library(page).getByRole("button", { name: /^Open generated file:/ })).toHaveCount(6);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await file(page, outputs[0]).click(); await expect(page.getByRole("dialog", { name: outputs[0].title, exact: true })).toBeVisible();
  await close(page).click(); await page.reload();
  await expect(library(page).getByRole("button", { name: /^Open generated file:/ })).toHaveCount(6);
  await expect(page.getByRole("dialog")).toHaveCount(0); expect(state.requests).toHaveLength(0);
});

test("switching conversations changes the output library", async ({ page }) => {
  const first = copyOutput(301, "Alpha report"), second = copyOutput(302, "Beta report");
  await seedHistory(page, [historySession("Alpha History", [first]), historySession("Beta History", [second])]);
  const state = await setup(page); await expect(file(page, first)).toBeVisible(); await expect(file(page, second)).toHaveCount(0);
  await page.getByRole("button", { name: /^Beta History All AOC operations/ }).click();
  await expect(file(page, second)).toBeVisible(); await expect(file(page, first)).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0); expect(state.requests).toHaveLength(0);
});

test("HTML is sandboxed and only mounted while preview is open", async ({ page }) => {
  const output = { ...copyOutput(303, "Synthetic HTML preview"), kind: "html", content: { html: "<main><h1>Example design</h1></main>" } };
  await seedHistory(page, [historySession("HTML History", [output])]);
  const state = await setup(page); await expect(card(page, output)).toBeVisible(); await expect(page.locator("iframe")).toHaveCount(0);
  await card(page, output).click(); const dialog = page.getByRole("dialog");
  await expect(dialog.locator("iframe")).toHaveAttribute("sandbox", "");
  await expect(dialog.locator("iframe")).toHaveAttribute("referrerpolicy", "no-referrer");
  await expect(dialog.frameLocator("iframe").getByRole("heading", { name: "Example design" })).toBeVisible();
  await close(page).click(); await expect(page.locator("iframe")).toHaveCount(0); expect(state.requests).toHaveLength(0);
});

test("follow-ups include bounded report context and readable saved originals", async ({ page }) => {
  await seedHistory(page, [historySession("Saved chart", [report])]);
  const state = await setup(page); await ask(page, "Where is my saved chart?");
  await expect.poll(() => state.requests.length).toBe(1);
  const messages = JSON.stringify(JSON.parse(state.requests[0].body).messages);
  expect(messages).toContain("Saved widget in this conversation:");
  expect(messages).toContain("generated_files_sidebar");
  expect(messages).toContain(report.title); expect(messages).not.toContain("below_chat"); expect(messages).not.toContain("<iframe");
  expect(messages).toContain("Synthetic fixture");
  const saved = JSON.parse(state.requests[0].body).savedOutputs;
  expect(saved).toHaveLength(1);
  expect(saved[0].id).toBe(report.id);
  expect(saved[0].content.charts[0].series[0].values).toEqual([0, 10]);
});
