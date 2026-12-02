import { test, expect } from "@playwright/test";
const chat = "sk-proj-fixture-chat-12345678", adminKey = "sk-admin-fixture-report-12345678";
async function fixture(page, { paired = true, reject = false, delayed = false, active = "openai", configured = true, rejectSave = false } = {}) {
  const writes = []; let held;
  const gate = new Promise(resolve => { held = resolve; });
  const settings = { ready: true, reportingReady: true, activeProvider: active, database: { connected: true }, providers: [
    { id: "openai", configured, keySuffix: "5678", model: "gpt-6-luna", generationOptions: { reasoningEffort: "auto" }, reporting: { paired, scope: "organization", projectId: "", organizationId: "org-A" } },
    { id: "openrouter", configured: configured && active === "openrouter", keySuffix: "5678", model: "qwen/fixture:free", generationOptions: { reasoningEffort: "auto" } },
  ] };
  await page.route("**/api/**", async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname === "/api/admin/provider-settings") {
      if (request.method() === "GET") return route.fulfill({ json: settings });
      const body = request.postDataJSON(); writes.push({ method: request.method(), body });
      if (delayed) await gate;
      if (reject || (rejectSave && request.method() === "PUT")) return route.fulfill({ status: 400, json: { error: "OpenAI denied access. Nothing was saved." } });
      if (request.method() === "POST") return route.fulfill({ json: { provider: body.provider, verified: true,
        defaultModel: body.provider === "openai" ? "gpt-6-luna" : "qwen/fixture:free", models: [
          { id: body.provider === "openai" ? "gpt-6-luna" : "qwen/fixture:free", label: "Fixture model", free: true, supportsTools: true, availability: { status: "listed" } },
          { id: "retired-fixture", label: "Retired fixture", supportsTools: false, availability: { status: "blocked" } },
        ], ...(body.reporting ? { reporting: { scope: body.reporting.projectId ? "project" : "organization", organizationId: body.reporting.organizationId || "org-A", projectId: body.reporting.projectId || "", organizationMatch: "verified" } } : {}) } });
      const selected = body.provider;
      settings.activeProvider = selected;
      const confirmed = settings.providers.find(item => item.id === selected);
      confirmed.configured = true;
      confirmed.model = body.model;
      confirmed.generationOptions = body.generationOptions;
      if (body.reporting) confirmed.reporting = { paired: true, scope: body.reporting.projectId ? "project" : "organization", organizationId: body.reporting.organizationId || "org-A", projectId: body.reporting.projectId || "" };
      return route.fulfill({ json: { ...settings, activation: { provider: selected, id: body.model, generationTested: false } } });
    }
    return route.fulfill({ json: { ok: true, clients: [], allowed: false } });
  });
  await page.goto("/admin?view=security");
  const panel = page.locator("#ai-provider-settings");
  if (configured) {
    await expect(panel.getByRole("heading", { name: "AI provider settings", exact: true })).toBeVisible();
    await expect(panel.getByRole("navigation", { name: "AI setup progress" })).toHaveCount(0);
    await panel.getByRole("button", { name: "Set up a connection", exact: true }).click();
  }
  await expect(panel.getByRole("heading", { name: "Which AI provider would you like to use?" })).toBeVisible();
  return { writes, panel, release: held };
}
async function toReporting(h, replacement = true) {
  await h.panel.getByRole("button", { name: "Next: API key", exact: true }).click();
  if (replacement) await h.panel.getByLabel("OpenAI API key", { exact: false }).fill(chat);
  await h.panel.getByRole("button", { name: "Next: Reporting key", exact: true }).click();
}
async function toScope(h) {
  await toReporting(h);
  await h.panel.getByLabel("Organization Admin API key", { exact: false }).fill(adminKey);
  await h.panel.getByRole("button", { name: "Next: Organization & project", exact: true }).click();
}

test("OpenAI wizard shows one labeled step, reviews IDs and clears secrets only after confirmed save", async ({ page }, info) => {
  const h = await fixture(page); const { panel, writes } = h;
  await expect(panel.getByLabel("OpenAI API key")).toHaveCount(0);
  await expect(panel.getByLabel("Organization Admin API key")).toHaveCount(0);
  await toReporting(h);
  await expect(panel.getByText("Paired", { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Next: Organization & project", exact: true })).toBeDisabled();
  await panel.getByLabel("Organization Admin API key").fill(adminKey);
  await panel.getByRole("button", { name: "Back", exact: true }).click();
  await expect(panel.getByLabel("OpenAI API key")).toHaveValue(chat);
  await panel.getByRole("button", { name: "Next: Reporting key", exact: true }).click();
  await expect(panel.getByLabel("Organization Admin API key")).toHaveValue(adminKey);
  await panel.getByRole("button", { name: "Next: Organization & project", exact: true }).click();
  await panel.getByLabel("OpenAI organization ID").fill("org-A");
  await panel.getByLabel("OpenAI project ID").fill("proj_A");
  await panel.getByRole("button", { name: "Verify & load models", exact: true }).click();
  await expect(panel.getByRole("combobox", { name: /^Model for the entire portal / })).toBeVisible();
  await expect(panel.getByLabel("OpenAI project ID")).toHaveCount(0);
  await panel.getByRole("button", { name: "Review settings", exact: true }).click();
  await expect(panel.getByText("proj_A", { exact: true })).toBeVisible();
  expect(writes.map(item => item.method)).toEqual(["POST"]);
  await panel.getByRole("button", { name: "Save & activate OpenAI", exact: true }).click();
  await expect(panel.getByRole("status")).toHaveText("Connection saved successfully.");
  await expect(panel.getByRole("navigation", { name: "AI setup progress" })).toHaveCount(0);
  await expect(panel.getByText("gpt-6-luna", { exact: true })).toBeVisible();
  await expect(panel.getByText("Selected project", { exact: true })).toBeVisible();
  await expect(panel.getByText("org-A", { exact: true })).toBeVisible();
  await expect(panel.getByText("proj_A", { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Cancel setup", exact: true })).toHaveCount(0);
  await panel.screenshot({ path: info.outputPath("active-connection-summary.png") });
  expect(writes.map(item => item.method)).toEqual(["POST", "PUT"]);
  expect(writes[1].body.reporting).toEqual({ adminKey, organizationId: "org-A", projectId: "proj_A" });
  await page.reload();
  await expect(panel.getByText("proj_A", { exact: true })).toBeVisible();
  await expect(panel.getByRole("navigation", { name: "AI setup progress" })).toHaveCount(0);
  await panel.getByRole("button", { name: "Set up a connection", exact: true }).click();
  await panel.getByRole("button", { name: "Next: API key", exact: true }).click();
  await expect(panel.getByLabel("OpenAI API key")).toHaveValue("");
  await panel.getByRole("button", { name: "Next: Reporting key", exact: true }).click();
  await expect(panel.getByLabel("Organization Admin API key")).toHaveValue("");
  expect(await page.evaluate(() => Object.values(localStorage).some(value => value.includes("sk-admin-fixture-report")))).toBe(false);
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 2)).toBe(true);
});

test("existing paired keys are reusable, scope changes require the Admin key and no early writes occur", async ({ page }) => {
  const h = await fixture(page); await toReporting(h, false);
  await h.panel.getByRole("button", { name: "Next: Organization & project", exact: true }).click();
  await h.panel.getByLabel("OpenAI project ID").fill("proj_A");
  await expect(h.panel.getByRole("button", { name: "Verify & load models", exact: true })).toBeDisabled();
  await expect(h.panel.getByText("You changed the account scope.", { exact: false })).toBeVisible();
  expect(h.writes).toHaveLength(0);
  await h.panel.getByLabel("OpenAI project ID").fill("");
  await h.panel.getByRole("button", { name: "Verify & load models", exact: true }).click();
  expect(h.writes[0].body.reporting).toBeUndefined();
  await h.panel.getByRole("button", { name: "Review settings", exact: true }).click();
  await h.panel.getByRole("button", { name: "Save & activate OpenAI", exact: true }).click();
  await expect(h.panel.getByRole("status")).toHaveText("Connection saved successfully.");
  expect(h.writes[1].body.reporting).toBeUndefined();
});

test("rejected verification stays in its step with editable inputs and never offers activation", async ({ page }) => {
  const h = await fixture(page, { paired: false, reject: true });
  await toReporting(h);
  await expect(h.panel.getByText("Setup needed", { exact: true })).toBeVisible();
  await h.panel.getByLabel("Organization Admin API key").fill(adminKey);
  await h.panel.getByRole("button", { name: "Next: Organization & project", exact: true }).click();
  await h.panel.getByRole("button", { name: "Verify & load models", exact: true }).click();
  await expect(h.panel.getByRole("alert")).toContainText("OpenAI denied access");
  await expect(h.panel.getByRole("button", { name: "Save & activate OpenAI", exact: true })).toHaveCount(0);
  await expect(h.panel.getByLabel("OpenAI organization ID")).toBeEnabled();
  expect(h.writes).toHaveLength(1);
});

test("loader rotates informative reasons without fabricating completion and blocks duplicate requests", async ({ page }, info) => {
  const h = await fixture(page, { delayed: true }); await toScope(h);
  await page.clock.install();
  await h.panel.getByRole("button", { name: "Verify & load models", exact: true }).click();
  await expect(h.panel.getByRole("status")).toContainText("Connecting securely");
  await expect(h.panel.getByRole("button", { name: "Back", exact: true })).toBeDisabled();
  await page.clock.runFor(4600); await expect(h.panel.getByRole("status")).toContainText("Usage / Costs permissions");
  await page.clock.runFor(4500); await expect(h.panel.getByRole("status")).toContainText("Waiting for the provider");
  await page.clock.runFor(4500); await expect(h.panel.getByRole("status")).toContainText("does not save changes");
  await page.clock.runFor(4500); await expect(h.panel.getByRole("status")).toContainText("taking longer than usual");
  await expect(h.panel.getByText("Almost done", { exact: false })).toHaveCount(0);
  expect(h.writes).toHaveLength(1);
  await h.panel.screenshot({ path: info.outputPath("provider-wizard-loader.png") });
  h.release(); await expect(h.panel.getByRole("combobox", { name: /^Model for the entire portal / })).toBeVisible();
});

test("OpenRouter uses a shorter path without organization or reporting-key requirements", async ({ page }, info) => {
  const h = await fixture(page, { configured: false }); const { panel } = h;
  await panel.getByRole("button", { name: /OpenRouter Multiple model providers/ }).click();
  await expect(panel.getByText("Step 1 of 4", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Next: API key", exact: true }).click();
  await panel.getByLabel("OpenRouter API key").fill("sk-or-v1-fixture-key-12345678");
  await panel.getByRole("button", { name: "Verify & load models", exact: true }).click();
  const model = panel.getByRole("combobox", { name: /^Model for the entire portal / });
  await model.click(); await expect(panel.getByRole("option", { name: /Fixture model/ })).toBeVisible();
  await panel.getByRole("option", { name: /Fixture model/ }).click();
  await expect(panel.getByLabel("OpenAI organization ID")).toHaveCount(0);
  await panel.getByRole("button", { name: "Review settings", exact: true }).click();
  await panel.getByRole("button", { name: "Save & activate OpenRouter", exact: true }).click();
  await expect(panel.getByRole("status")).toHaveText("Connection saved successfully.");
  await expect(panel.getByText("OpenRouter Active", { exact: true })).toBeVisible();
  await expect(panel.getByText("qwen/fixture:free", { exact: true })).toBeVisible();
  await expect(panel.getByText("Usage & cost reporting", { exact: true })).toHaveCount(0);
  await expect(panel.getByRole("navigation", { name: "AI setup progress" })).toHaveCount(0);
  expect(h.writes[1].body.reporting).toBeUndefined();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await panel.screenshot({ path: info.outputPath("openrouter-connection-summary.png") });
});

test("a rejected activation leaves the review open and cancel returns to the saved connection", async ({ page }) => {
  const h = await fixture(page, { rejectSave: true });
  await toScope(h);
  await h.panel.getByLabel("OpenAI project ID").fill("proj_Unsaved");
  await h.panel.getByRole("button", { name: "Verify & load models", exact: true }).click();
  await h.panel.getByRole("button", { name: "Review settings", exact: true }).click();
  await h.panel.getByRole("button", { name: "Save & activate OpenAI", exact: true }).click();
  await expect(h.panel.getByRole("alert")).toContainText("Nothing was saved");
  await expect(h.panel.getByRole("heading", { name: "Review before activating" })).toBeVisible();
  await h.panel.getByRole("navigation", { name: "AI setup progress" }).getByRole("button", { name: "Provider", exact: true }).click();
  await h.panel.getByRole("button", { name: "Cancel setup", exact: true }).click();
  await expect(h.panel.getByText("Entire organization", { exact: true })).toBeVisible();
  await expect(h.panel.getByText("proj_Unsaved", { exact: true })).toHaveCount(0);
  await expect(h.panel.getByRole("button", { name: "Set up a connection", exact: true })).toBeVisible();
});
