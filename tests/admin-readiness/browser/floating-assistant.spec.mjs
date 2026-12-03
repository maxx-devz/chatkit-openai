import { test, expect } from "@playwright/test";

async function fixture(page, { denied = false, failFirst = false, output = null, preferredLayout = "floating" } = {}) {
  let admin = { id: "owner-A", name: "Synthetic Owner" }, release, provider = "openai";
  const gate = new Promise(resolve => { release = resolve; });
  const calls = { posts: [], providers: 0 };
  await page.route("**/api/**", async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname === "/api/admin/assistant/context") {
      if (denied || !admin) return route.fulfill({ status: 403, json: { error: "Administrator required" } });
      return route.fulfill({ json: { admin, clients: [{ id: "1", slug: "alpha", name: "Alpha Client" }, { id: "2", slug: "beta", name: "Beta Client" }] } });
    }
    if (url.pathname === "/api/admin/provider-settings") {
      calls.providers++;
      return route.fulfill({ json: { activeProvider: provider, providers: [{ id: provider, model: "gpt-6-luna" }] } });
    }
    if (url.pathname === "/api/admin/assistant" && request.method() === "POST") {
      calls.posts.push(request.postDataJSON()); await gate;
      const response = failFirst && calls.posts.length === 1 ? [
        { type: "status", phase: "reading", message: "Reading current authorized portal records" },
        { type: "error", code: "admin_lookup_failed", message: "Could not read portal records", reference: "fixture-request-ref" },
      ] : [
        { type: "status", phase: "thinking", message: "Preparing the answer from the available records" },

        { type: "context", summary: { capturedAt: new Date().toISOString(), clients: 2, categories: 10 } },
        ...(output ? [{ type: "dashboard", output }] : []),
        { type: "delta", delta: output ? "Open the generated chart." : "There is one pending credit request for Alpha." },
        { type: "done", model: "gpt-6-luna" },
      ];
      try { return await route.fulfill({ contentType: "application/x-ndjson", body: response.map(item => JSON.stringify(item)).join("\n") + "\n" }); } catch { return; }
    }
    if (url.pathname === "/api/admin/presence") return route.fulfill({ json: { clients: [] } });
    return route.fulfill({ status: 503, json: { error: "Isolated fixture; live services disabled." } });
  });
  if (preferredLayout) await page.addInitScript(mode => {
    const key = "aoc-assistant-layout:owner-A";
    if (!localStorage.getItem(key)) localStorage.setItem(key, mode);
  }, preferredLayout);
  await page.goto("/admin");
  return { calls, release, changeAdmin: value => { admin = value; }, changeProvider: value => { provider = value; } };
}

const launcher = page => page.getByRole("button", { name: /^Toggle AOC-AI Assistant/ });
const dialog = page => page.getByRole("dialog", { name: /AOC-AI Assistant/ });

test("sidebar entry is removed; draft and pending response survive minimize, maximize and navigation", async ({ page }, info) => {
  const h = await fixture(page);
  await expect(page.getByRole("link", { name: "AI Assistant", exact: true })).toHaveCount(0);
  await launcher(page).click();
  const input = dialog(page).getByRole("combobox", { name: "Message AOC Admin Assistant" });
  await input.fill("Draft that must survive");
  const providers = h.calls.providers;
  await dialog(page).getByRole("button", { name: "Maximize assistant window" }).click();
  await expect(input).toHaveValue("Draft that must survive");
  await dialog(page).getByRole("button", { name: "Restore assistant window" }).click();
  await dialog(page).getByRole("button", { name: "Minimize assistant", exact: true }).click();
  await launcher(page).click(); await expect(input).toHaveValue("Draft that must survive");
  expect(h.calls.providers).toBe(providers);
  await input.fill("Review pending credit requests"); await input.press("Enter");
  await expect.poll(() => h.calls.posts.length).toBe(1);
  await dialog(page).getByRole("button", { name: "Minimize assistant", exact: true }).click();
  if (info.project.name === "touch") await page.getByRole("button", { name: "Open administrator menu" }).click();
  await page.getByRole("link", { name: "Audit Log", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/audit/);
  await launcher(page).click();
  await expect(dialog(page).getByRole("combobox", { name: "Message AOC Admin Assistant" })).toBeDisabled();
  h.release();
  await expect(dialog(page).getByText("There is one pending credit request for Alpha.", { exact: true })).toBeVisible();
  expect(h.calls.posts).toHaveLength(1);
  expect(h.calls.posts[0].operationalContext).toBe(true);
  await dialog(page).getByRole("button", { name: "Maximize assistant window" }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("floating-assistant-expanded.png"), fullPage: true });
});

test("logo drag and keyboard movement stay in bounds on desktop and touch", async ({ page }, info) => {
  await fixture(page);
  const bubble = launcher(page); await expect(bubble).toBeVisible();
  const before = await bubble.boundingBox(), x = before.x + before.width / 2, y = before.y + before.height / 2;
  if (info.project.name === "touch") {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + 100, y: y - 100 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  } else {
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 100, y - 100, { steps: 8 }); await page.mouse.up();
  }
  await expect.poll(async () => (await bubble.boundingBox()).x).toBeGreaterThan(before.x + 50);
  await expect(dialog(page)).toHaveCount(0);
  await bubble.focus(); await page.keyboard.press("Alt+ArrowRight");
  const after = await bubble.boundingBox();
  expect(after.x + after.width).toBeLessThanOrEqual(page.viewportSize().width);
  await bubble.click(); await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole("button", { name: "Minimize assistant", exact: true }).click();
  await expect(bubble).toBeFocused();
});

test("conversation history supports rename/delete and is partitioned between administrators", async ({ page }, info) => {
  const h = await fixture(page); h.release();
  await launcher(page).click();
  await dialog(page).getByRole("combobox", { name: "Message AOC Admin Assistant" }).fill("Review my credit requests");
  await dialog(page).getByRole("button", { name: "Ask assistant", exact: true }).click();
  await expect(dialog(page).getByText("There is one pending credit request for Alpha.", { exact: true })).toBeVisible();
  if (info.project.name === "touch") await dialog(page).getByRole("button", { name: "Conversation history", exact: true }).click();
  await dialog(page).getByRole("button", { name: "Rename Review my credit requests", exact: true }).click();
  await dialog(page).getByRole("textbox", { name: "Conversation name" }).fill("My operations review");
  await dialog(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog(page).getByRole("button", { name: /My operations review.*All AOC/ })).toBeVisible();
  await page.reload(); await launcher(page).click();
  await expect(dialog(page).getByText("There is one pending credit request for Alpha.", { exact: true })).toBeVisible();
  h.changeAdmin({ id: "owner-B", name: "Another Owner" }); await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator("#aoc-floating-assistant")).toHaveAttribute("data-mode", "dock");
  if (info.project.name === "touch") await page.getByRole("button", { name: "Open AI Assistant", exact: true }).click();
  await expect(dialog(page).getByText("There is one pending credit request for Alpha.", { exact: true })).toHaveCount(0);
  await expect(dialog(page).getByRole("combobox", { name: "Message AOC Admin Assistant" })).toHaveValue("");
  h.changeAdmin({ id: "owner-A", name: "Synthetic Owner" }); await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await launcher(page).click();
  await expect(dialog(page).getByText("There is one pending credit request for Alpha.", { exact: true })).toBeVisible();
  if (info.project.name === "touch") await dialog(page).getByRole("button", { name: "Conversation history", exact: true }).click();
  page.once("dialog", prompt => prompt.accept());
  await dialog(page).getByRole("button", { name: "Delete My operations review", exact: true }).click();
  await expect(dialog(page).getByText("There is one pending credit request for Alpha.", { exact: true })).toHaveCount(0);
});

test("unauthorized bootstrap hides the assistant and later revocation closes an existing window", async ({ page }) => {
  await fixture(page, { denied: true });
  await expect(launcher(page)).toHaveCount(0);
  const h = await fixture(page);
  await launcher(page).click(); await expect(dialog(page)).toBeVisible();
  h.changeAdmin(null); await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(launcher(page)).toHaveCount(0); await expect(dialog(page)).toHaveCount(0);
});


test("an OpenRouter switch blocks sending the operational history and preserves the draft", async ({ page }) => {
  const h = await fixture(page);
  await launcher(page).click();
  const input = dialog(page).getByRole("combobox", { name: "Message AOC Admin Assistant" });
  await input.fill("Keep this operational draft private");
  h.changeProvider("openrouter");
  await page.evaluate(() => window.dispatchEvent(new Event("aoc:provider-settings-changed")));
  await expect(input).toBeDisabled();
  await expect(dialog(page).getByText(/Expanded operations context is approved for OpenAI only/)).toBeVisible();
  await expect(dialog(page).getByRole("button", { name: "Ask assistant", exact: true })).toBeDisabled();
  expect(h.calls.posts).toHaveLength(0);
  h.changeProvider("openai");
  await page.evaluate(() => window.dispatchEvent(new Event("aoc:provider-settings-changed")));
  await expect(input).toBeEnabled();
  await expect(input).toHaveValue("Keep this operational draft private");
});


test("lookup failure clears progress, shows a reference and can be retried", async ({ page }) => {
  const h = await fixture(page, { failFirst: true });
  await launcher(page).click();
  const input = dialog(page).getByRole("combobox", { name: "Message AOC Admin Assistant" });
  await input.fill("Give me a client operations summary");
  await input.press("Enter");
  h.release();
  await expect(dialog(page).getByRole("alert")).toContainText("Request reference: fixture-request-ref");
  await expect(dialog(page).getByText("Reading current authorized portal records", { exact: true })).toHaveCount(0);
  await dialog(page).getByRole("button", { name: "Retry response", exact: true }).click();
  await expect(dialog(page).getByText("There is one pending credit request for Alpha.", { exact: true })).toBeVisible();
  await expect(input).toBeEnabled();
  expect(h.calls.posts).toHaveLength(2);
});

test("line-chart selection and preview work inside the floating window", async ({ page }) => {
  const output = {
    version: 1,
    id: "40cc95ac-79a3-4f62-bac7-c28de16e2e0a",
    title: "Sample trends",
    kind: "report",
    createdAt: "2026-12-02T00:00:00Z",
    content: {
      summary: "Sample tracked hours", metrics: [], sections: [], notes: [], table: null,
      charts: [{
        type: "line", title: "Tracked hours", labels: ["January", "February", "March"],
        series: [{ name: "Hours", values: [12, 18, 15], color: "" }],
        unit: "hours", source: "Fixture", period: "Jan?Mar",
      }],
    },
  };
  const h = await fixture(page, { output });
  h.release();
  await launcher(page).click();
  const assistant = dialog(page);
  await assistant.getByRole("button", { name: "Add files or widgets" }).click();
  await assistant.getByRole("menuitem", { name: /Dashboard widgets/ }).click();
  await assistant.getByRole("menuitem", { name: /Line chart/ }).click({ timeout: 5000 });
  const input = assistant.getByRole("combobox", { name: "Message AOC Admin Assistant" });
  await input.press("End");
  await input.pressSequentially(" Plot January 12, February 18 and March 15.");
  await assistant.getByRole("button", { name: "Ask assistant" }).click();
  await assistant.getByRole("button", { name: "Open preview: Sample trends" }).click();
  await expect(page.getByText("Tracked hours", { exact: true }).first()).toBeVisible();
  expect(h.calls.posts[0]).toMatchObject({ operationalContext: true, widgetType: "line" });
});


test("switching between right panel, sidebar page and floating window keeps one assistant session", async ({ page }, info) => {
  const h = await fixture(page, { preferredLayout: null });
  const assistant = page.locator("#aoc-floating-assistant");
  const composer = assistant.getByRole("combobox", { name: "Message AOC Admin Assistant" });
  async function chooseLayout(label) {
    await assistant.getByRole("combobox", { name: /^Assistant layout/ }).click();
    await assistant.getByRole("option", { name: new RegExp("^" + label) }).click();
  }

  if (info.project.name === "touch") {
    await page.getByRole("button", { name: "Open AI Assistant", exact: true }).click();
  }

  await expect(assistant).toBeVisible();
  await expect(assistant).toHaveAttribute("data-mode", "dock");
  const bounds = await assistant.boundingBox();
  const viewport = page.viewportSize();
  expect(Math.abs(bounds.x + bounds.width - viewport.width)).toBeLessThan(3);
  expect(Math.abs(bounds.height - viewport.height)).toBeLessThan(3);
  if (info.project.name === "desktop") {
    expect(bounds.width).toBeLessThan(viewport.width / 2);
    const header = await page.getByRole("heading", { name: "Overview", exact: true }).boundingBox();
    expect(header.x + header.width).toBeLessThan(bounds.x);
  }

  await assistant.getByRole("button", { name: "Close AI Assistant panel" }).click();
  const openDock = page.getByRole("button", { name: "Open AI Assistant", exact: true });
  await expect(openDock).toBeFocused();
  await openDock.click();
  await expect(assistant).toBeVisible();

  await composer.fill("Draft survives placement");
  await chooseLayout("Sidebar page");
  await expect(page).toHaveURL(/view=assistant/);
  await expect(page.getByRole("region", { name: /AOC-AI Assistant/ })).toBeVisible();
  await expect(composer).toHaveValue("Draft survives placement");
  await expect(launcher(page)).toHaveCount(0);

  await composer.press("Enter");
  await expect.poll(() => h.calls.posts.length).toBe(1);
  expect(h.calls.posts[0].operationalContext).toBe(true);
  await chooseLayout("Floating window");
  await expect(page).toHaveURL(/\/admin$/);
  await expect(dialog(page)).toBeVisible();
  await chooseLayout("Right panel");

  h.release();
  await expect(assistant.getByText("There is one pending credit request for Alpha.")).toBeVisible();
  await expect(assistant).toHaveAttribute("data-mode", "dock");
  await expect(assistant).toHaveCount(1);
  expect(h.calls.posts).toHaveLength(1);

  await chooseLayout("Sidebar page");
  await expect(page).toHaveURL(/view=assistant/);
  await expect(assistant).toBeVisible();
  await page.reload();
  await expect(assistant).toHaveAttribute("data-mode", "sidebar");
  await expect(assistant.getByText("There is one pending credit request for Alpha.")).toBeVisible();
  if (info.project.name === "touch") await page.getByRole("button", { name: "Open administrator menu" }).click();
  await expect(page.getByRole("link", { name: "AI Assistant", exact: true })).toHaveAttribute("aria-current", "page");
});
