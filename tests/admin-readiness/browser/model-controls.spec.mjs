import { test, expect } from "@playwright/test";

async function fixture(page, { reject = false, unauthorized = false } = {}) {
  const writes = [];
  let model = "gpt-6-luna", reasoningEffort = "low";
  const settings = () => ({ ready: true, reportingReady: true, activeProvider: "openai",
    providers: [{ id: "openai", configured: true, model, generationOptions: { model, reasoningEffort }, reporting: { paired: true } }] });
  await page.route("**/api/**", async route => {
    const request = route.request();
    if (new URL(request.url()).pathname !== "/api/admin/provider-settings") return route.fulfill({ status: 503, json: { error: "Unexpected fixture request" } });
    if (unauthorized) return route.fulfill({ status: 403, json: { error: "Administrator access required." } });
    if (request.method() === "GET") return route.fulfill({ json: settings() });
    if (request.method() === "POST") return route.fulfill({ json: { verified: true, provider: "openai", models: [
      { id: "gpt-6-luna", label: "GPT 6 Luna", supportsTools: true },
      { id: "gpt-6.2-sol", label: "GPT 6.2 Sol", supportsTools: true },
      { id: "gpt-unknown", label: "Other text model", supportsTools: true },
      { id: "gpt-retired", label: "Retired model", availability: { status: "blocked", reason: "Retired" } },
    ] } });
    writes.push(request.postDataJSON());
    if (reject) return route.fulfill({ status: 409, json: { error: "The AI connection changed. Reload models before saving." } });
    model = writes.at(-1).model; reasoningEffort = writes.at(-1).generationOptions.reasoningEffort;
    return route.fulfill({ json: settings() });
  });
  await page.goto("/model-controls");
  return writes;
}

test("custom dropdowns search models and save Extra high only after Apply", async ({ page }, info) => {
  const writes = await fixture(page);
  const model = page.getByRole("combobox", { name: /^Chat model / });
  await expect(model).toBeEnabled();
  await expect(page.getByRole("button", { name: "Apply settings" })).toBeDisabled();
  await model.click();
  await expect(page.getByRole("option", { name: /Retired model/ })).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("combobox", { name: "Search chat model", exact: true }).fill("sol");
  await page.getByRole("option", { name: /GPT 6.2 Sol/ }).click();
  const effort = page.getByRole("combobox", { name: /^Reasoning effort / });
  await effort.click();
  await page.getByRole("option", { name: /Extra high/ }).click();
  await expect(page.getByText("Unsaved changes. Apply settings to activate.")).toBeVisible();
  expect(writes).toHaveLength(0);
  await page.getByRole("button", { name: "Apply settings" }).click();
  await expect(page.getByRole("status")).toContainText("Saved: GPT 6.2 Sol · Extra high reasoning");
  expect(writes).toEqual([{ provider: "openai", model: "gpt-6.2-sol", generationOptions: { reasoningEffort: "xhigh" } }]);
  await expect(page.getByRole("button", { name: "Apply settings" })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("model-controls-saved.png"), fullPage: true });
});

test("unsupported models reset reasoning and expose only provider defaults", async ({ page }) => {
  await fixture(page);
  await page.getByRole("combobox", { name: /^Chat model / }).click();
  await page.getByRole("option", { name: /Other text model/ }).click();
  await expect(page.getByRole("combobox", { name: /^Reasoning effort / })).toBeDisabled();
  await expect(page.getByText(/custom reasoning is not verified/)).toBeVisible();
});

test("keyboard selection, Escape, outside clicks and discard preserve saved values", async ({ page }) => {
  await fixture(page);
  const effort = page.getByRole("combobox", { name: /^Reasoning effort / });
  await expect(effort).toBeEnabled();
  await effort.focus(); await page.keyboard.press("Enter");
  await page.keyboard.press("End"); await page.keyboard.press("Escape");
  await expect(effort).toBeFocused(); await expect(effort).toContainText("Low");
  await effort.click(); await page.keyboard.press("End"); await page.keyboard.press("Enter");
  await expect(effort).toContainText("Extra high");
  await effort.click(); await page.getByRole("heading", { name: /AI Usage controls/ }).click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await page.getByRole("button", { name: "Discard & reload" }).click();
  await expect(effort).toContainText("Low");
});

test("rejected save shows an error and never claims activation", async ({ page }) => {
  await fixture(page, { reject: true });
  await page.getByRole("combobox", { name: /^Reasoning effort / }).click();
  await page.getByRole("option", { name: /^High / }).click();
  await page.getByRole("button", { name: "Apply settings" }).click();
  await expect(page.locator("section[aria-labelledby=usage-model-title]").getByRole("alert")).toContainText("connection changed");
  await expect(page.getByText(/^Saved:/)).toHaveCount(0);
  await expect(page.getByText(/Saved model: gpt-6-luna/)).toHaveCount(0);
});

test("unauthorized loading leaves both controls disabled", async ({ page }) => {
  const writes = await fixture(page, { unauthorized: true });
  await expect(page.locator("section[aria-labelledby=usage-model-title]").getByRole("alert")).toContainText("Administrator access required");
  await expect(page.getByRole("combobox", { name: /^Chat model / })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Apply settings" })).toBeDisabled();
  expect(writes).toHaveLength(0);
});
