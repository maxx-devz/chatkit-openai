import { expect, test } from "@playwright/test";
import { DEFAULT_BUILDER_CONFIG } from "../../../lib/builder-config.js";
import settings from "../../../chatkit_backend/global-settings.json" with { type: "json" };

const primary = settings.theme.admin.primaryColor;
const primaryRgb = "rgb(" + [1, 3, 5].map((offset) => parseInt(primary.slice(offset, offset + 2), 16)).join(", ") + ")";

test("save, test and publish are separate actions for the selected client", async ({ page }) => {
  const requests = [];
  let state = {
    clientId: "1",
    name: "Northwind",
    slug: "northwind",
    portalEnabled: true,
    aiEnabled: true,
    draft: DEFAULT_BUILDER_CONFIG,
    live: DEFAULT_BUILDER_CONFIG,
    revision: 0,
    publishedVersion: 0,
    liveFingerprint: "northwind-live",
    history: [],
  };
  await page.route("**/api/builder", async (route) => {
    const body = route.request().postDataJSON();
    requests.push(body);
    state = { ...state, revision: state.revision + 1 };
    if (body.action === "save") state.draft = body.config;
    if (body.action === "publish") {
      state.live = state.draft;
      state.publishedVersion = 1;
    }
    await route.fulfill({ json: { state } });
  });
  await page.route("**/api/builder/preview", async (route) => {
    requests.push({ action: "test", ...route.request().postDataJSON() });
    await route.fulfill({ json: { text: "This is a draft preview." } });
  });
  await page.goto("/assistant-settings");
  const testStep = page.getByRole("button", { name: /Test draft/ });
  const publishStep = page.getByRole("button", { name: /Review & publish/ });
  await expect(page.getByText("No draft saved")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save draft & continue" })).toHaveCSS("background-color", primaryRgb);
  await expect(page.locator('nav[aria-label="Administrator portal"] a[aria-current="page"]')).toHaveCSS("background-color", primaryRgb);
  await expect(testStep).toBeDisabled();
  await expect(publishStep).toBeDisabled();
  await page.getByLabel("How should it respond?").fill("Explain next steps plainly.");
  await expect(testStep).toBeDisabled();
  await page.getByText("Tools & monthly limits").click();
  await page.getByRole("checkbox", { name: "Word documents" }).check();
  await page.getByText("Advanced · OpenAI knowledge store").click();
  await page.getByLabel("OpenAI knowledge store ID").fill("vs_northwind");
  await page.getByRole("button", { name: "Save draft & continue" }).click();
  await expect(page.getByRole("heading", { name: "Test as Northwind" })).toBeVisible();
  await expect(testStep).toBeEnabled();
  await expect(publishStep).toBeDisabled();
  expect(requests.map(({ action }) => action)).toEqual(["save"]);
  expect(requests[0]).toMatchObject({
    clientId: "1",
    revision: 0,
    liveFingerprint: "northwind-live",
    config: { instructions: "Explain next steps plainly.", documents: true, vectorStoreId: "vs_northwind" },
  });

  await page.getByLabel("Test question").fill("What should I do next?");
  await page.getByRole("button", { name: "Send test" }).click();
  await expect(page.getByText("This is a draft preview.")).toBeVisible();
  await expect(publishStep).toBeDisabled();
  await page.getByRole("button", { name: "Continue to review" }).click();
  await expect(publishStep).toBeEnabled();
  await expect(page.getByText("Test reply received for this draft")).toBeVisible();
  expect(requests.map(({ action }) => action)).toEqual(["save", "test"]);

  await page.getByRole("button", { name: "Publish for Northwind" }).click();
  await expect(page.getByText("Version 1 is live for Northwind.")).toBeVisible();
  await expect(page.getByRole("button", { name: "No changes to publish" })).toBeDisabled();
  expect(requests.map(({ action }) => action)).toEqual(["save", "test", "publish"]);
  expect(requests[1]).toMatchObject({ clientId: "1", revision: 1 });
  expect(requests[2]).toMatchObject({ clientId: "1", revision: 1, liveFingerprint: "northwind-live" });
  expect(requests[2]).not.toHaveProperty("config");
  await expect(page.getByRole("link", { name: "Manage client access" })).toHaveAttribute("href", "/admin?view=clients&client=northwind&tab=access");
  await expect(page.locator("[data-admin-embedded]").getByRole("link", { name: "Plans & credits" })).toHaveAttribute("href", "/admin/credits?client=1");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
});

test("client switching protects unsaved edits and clears a prior client’s test question", async ({ page }) => {
  const secondDraft = { ...DEFAULT_BUILDER_CONFIG, instructions: "Blue Harbor facts only." };
  await page.route("**/api/builder", (route) => {
    const { config } = route.request().postDataJSON();
    return route.fulfill({ json: { state: {
      clientId: "1", slug: "northwind", name: "Northwind", portalEnabled: true, aiEnabled: true,
      draft: config, live: DEFAULT_BUILDER_CONFIG, revision: 1, publishedVersion: 0,
      liveFingerprint: "northwind-live", history: [],
    } } });
  });
  await page.route("**/api/builder?clientId=2", (route) => route.fulfill({ json: { state: {
    clientId: "2",
    slug: "blue-harbor",
    name: "Blue Harbor",
    portalEnabled: true,
    aiEnabled: false,
    draft: secondDraft,
    live: secondDraft,
    revision: 3,
    publishedVersion: 2,
    liveFingerprint: "blue-harbor-live",
    history: [],
  } } }));
  await page.goto("/assistant-settings");
  const client = page.getByLabel("Client account");
  const instructions = page.getByLabel("How should it respond?");
  await instructions.fill("Northwind unsaved instructions.");
  page.once("dialog", (dialog) => dialog.dismiss());
  await client.selectOption("2");
  await expect(client).toHaveValue("1");
  await expect(instructions).toHaveValue("Northwind unsaved instructions.");

  await page.getByRole("button", { name: "Save draft & continue" }).click();
  await page.getByLabel("Test question").fill("A test question only for Northwind.");
  await page.getByRole("button", { name: /Configure/ }).click();
  await instructions.fill("Another unsaved change.");
  await expect(page.getByRole("button", { name: /Test draft/ })).toBeDisabled();
  page.once("dialog", (dialog) => dialog.accept());
  await client.selectOption("2");
  await expect(page.getByRole("heading", { name: "Blue Harbor" })).toBeVisible();
  await expect(instructions).toHaveValue("Blue Harbor facts only.");
  await expect(page.getByText("Paused", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/clientId=2$/);
  await page.getByRole("button", { name: /Test draft/ }).click();
  await expect(page.getByLabel("Test question")).toHaveValue("");
  await page.getByRole("button", { name: "Continue to review" }).click();
  await expect(page.getByRole("heading", { name: "Review settings for Blue Harbor" })).toBeVisible();
});

test("the client portal does not inherit the admin primary color", async ({ page }) => {
  await page.goto("/?view=credits");
  await expect(page.getByRole("main")).toBeVisible();
  const clientPrimary = await page.getByRole("main").evaluate((element) =>
    getComputedStyle(element).getPropertyValue("--admin-primary").trim());
  expect(clientPrimary).toBe("");
});
