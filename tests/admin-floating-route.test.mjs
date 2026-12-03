import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import globalSettings from "../chatkit_backend/global-settings.json" with { type: "json" };
import { randomUUID } from "node:crypto";
import { adminResponseBudget, adminRecoveryTokens, adminStreamDiagnostic } from "../lib/admin-response-budget.js";
import { createAdminReportDatasets } from "../lib/admin-report-datasets.js";
import { consumeAdminResponse } from "../lib/admin-response-stream.js";
import { readAdminAssistantRequest, adminFileInput } from "../lib/admin-assistant-files.js";
import { adminVisualTool, adminVisualInstructions, parseAdminVisual, adminWidgetNotice } from "../lib/admin-assistant-visuals.js";
import { widgetById, activeWidget } from "../lib/admin-assistant-widgets.js";
import { adminOutputContext } from "../lib/admin-assistant-context.js";
import { createAdminSavedOutputs, adminSavedOutputTool, ADMIN_SAVED_OUTPUT_READ } from "../lib/admin-saved-outputs.js";
import { websitePreviewIssue } from "../lib/admin-website-evidence.js";
import { ADMIN_RECORD_TOOL } from "../lib/admin-assistant-records.js";
import { openaiIssue } from "../lib/openai-issues.js";
import { redactSensitiveText } from "../lib/sensitive-text.js";

async function fixture({ authorized = true, revoke = false, providerId = "openai", baseURL, deliveryRevoked = false, toolRounds = 0, lookupFails = false, turns = [], retrievalResult = null, outputCeiling = globalSettings.assistantSettingsAi.maxOutputTokens, model = "gpt-6-luna", host = "https://portal.example" } = {}) {
  const calls = { provider: [], usage: [], auth: 0, records: [], integrations: [], reads: [] };
  const provider = { baseURL, id: providerId, label: providerId, apiKey: "fixture-provider-secret", model, supportsOpenAiHostedTools: providerId === "openai" };
  const mocks = {
    globalSettings: { assistantSettingsAi: { maxOutputTokens: outputCeiling } },
    adminResponseBudget, adminRecoveryTokens, adminStreamDiagnostic, createAdminReportDatasets,
    withAdminAudit: (_operation, handler) => handler, randomUUID,
    OpenAI: class { constructor() { this.responses = { create: options => {
      const attempt = calls.provider.push(structuredClone(options));
      return { withResponse: async () => ({ request_id: "fixture-request", data: (async function* () {
        if (turns[attempt - 1]) {
          yield* turns[attempt - 1];
          return;
        }
        const usage = { input_tokens: 10, output_tokens: 5, total_tokens: 15 };
        if (calls.provider.length <= toolRounds && options.tools.some(tool => tool.name === ADMIN_RECORD_TOOL.name)) {
          const output = [
            { type: "reasoning", encrypted_content: "fixture-encrypted", summary: [], created_by: "response-only" },
            { type: "function_call", call_id: "call_" + calls.provider.length, name: ADMIN_RECORD_TOOL.name,
              arguments: JSON.stringify({category:"plans",query:"",client_slug:null,offset:calls.provider.length - 1}), created_by: "response-only" },
          ];
          yield { type: "response.completed", response: { output, usage } };
        } else {
          yield { type: "response.output_text.delta", delta: "There is one pending request." };
          yield { type: "response.completed", response: { output: [], usage } };
        }
      })() }) };
    } }; } },
    resolveAiProvider: () => provider, getRuntimeProvider: async () => provider, runtimeGenerationOptions: () => ({}),
    recordAdminUsage: async (...args) => calls.usage.push(args), databasePool: { query: async () => ({ rows: [] }) },
    startIntegrationRun: async () => "fixture-run", finishIntegrationRun: async (...args) => calls.integrations.push(args),
    openaiIssue,
    consumeAdminResponse, readAdminAssistantRequest, adminFileInput, adminVisualTool, adminVisualInstructions,
    parseAdminVisual, adminWidgetNotice, widgetById, activeWidget, adminOutputContext,
    createAdminSavedOutputs, adminSavedOutputTool, ADMIN_SAVED_OUTPUT_READ, websitePreviewIssue, ADMIN_RECORD_TOOL,
    createAdminClientRetrieval: async () => ({ context: null, target: "", read: async command => {
      calls.reads.push(command);
      return retrievalResult ?? { available: false };
    } }),
    ADMIN_CLIENT_READ: "read_portal_client", ADMIN_RETRIEVAL_INSTRUCTIONS: "",
    adminClientReadTool: () => ({ type: "function", name: "read_portal_client" }),
    readAuthorizedAdminRecords: async args => {
      calls.records.push(args);
      if (lookupFails) throw Object.assign(new Error("fixture secret query details"), { code: "57014" });
      return { records: [] };
    }, environmentSecrets: () => [], redactSensitiveText,
    getSiteAiModel: async () => ({}), saveSiteAiModel: async () => ({}), validateSiteModel: () => provider.model,
    loadPreparedSourceContext: async () => ({ instructions: "", references: [] }), appendPreparedInstructions: value => value,
    PREPARED_REFERENCE_NOTICE: "References: ", DriveSourceError: class extends Error {}, ADMIN_ASSISTANT_INSTRUCTIONS: "Fixture private admin instructions.",
    adminErrorResponse: error => Response.json({ error: "Denied" }, { status: error.publicDetails?.status || 400 }),
    loadAdminAssistantClient: async slug => {
      if (slug && slug !== "alpha") throw Object.assign(new Error("Denied"), { publicDetails: { status: 404 } });
      return slug ? { id: "1", slug, name: "Alpha" } : null;
    },
    resolveAdminContext: async () => {
      calls.auth++;
      if (!authorized || revoke && calls.auth > 1 || deliveryRevoked && calls.auth > 2) throw Object.assign(new Error("Denied"), { publicDetails: { status: 403 } });
      return { admin: { id: "7" } };
    },
    getFallbackModelCatalog: () => ({}), getModelCatalog: async () => ({}),
    assertTrustedOrigin: headers => { if (headers.get("origin") !== "https://portal.example") throw Object.assign(new Error("Bad origin"), { publicDetails: { status: 403 } }); },
    readJsonRequest: request => request.json(), requestSecurityErrorResponse: () => null,
  };
  const key = `floating_route_${randomUUID()}`; globalThis[key] = mocks;
  let route;
  try {
    const source = await readFile(new URL("../app/api/admin/assistant/route.js", import.meta.url), "utf8");
    route = await import(`data:text/javascript;base64,${Buffer.from(`const {${Object.keys(mocks)}}=globalThis[${JSON.stringify(key)}];\n` + source.replace(/^import[\s\S]*?;\r?\n/gm, "")).toString("base64")}`);
  } finally { delete globalThis[key]; }
  const request = (body = {}, origin = "https://portal.example") => new Request(host + "/api/admin/assistant", {
    method: "POST", headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ operationalContext: true, messages: [{ role: "user", content: "What requests need review? fixture-provider-secret" }], ...body }),
  });
  return { route, calls, request };
}

test("floating admin enables automatic tools without sending a portal snapshot before inference", async () => {
  const h = await fixture(), response = await h.route.POST(h.request({ model: "injected-model", role: "superadmin" }));
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.match(body, /"type":"done"/);
  assert.equal(h.calls.records.length, 0); assert.equal(h.calls.provider.length, 1);
  const options = h.calls.provider[0];
  assert.equal(options.model, "gpt-6-luna"); assert.equal(options.max_output_tokens, Math.min(4096, globalSettings.assistantSettingsAi.maxOutputTokens));
  assert.equal(options.tool_choice, "auto");
  assert.equal(options.input.length, 1);
  assert.doesNotMatch(JSON.stringify(options.input), /fixture-provider-secret/);
  assert.ok(options.tools.some(tool => tool.name === "read_admin_portal_records"));
  assert.equal(h.calls.usage[0][1].total_tokens, 15);
});

test("OpenAI-only approval blocks floating operational history from following a provider switch", async () => {
  const h = await fixture({ providerId: "openrouter" });
  const response = await h.route.POST(h.request());
  assert.equal(response.status, 403); assert.equal(h.calls.provider.length, 0); assert.equal(h.calls.records.length, 0);
});

test("legacy non-OpenAI requests receive no newly approved snapshot or record tool", async () => {
  const h = await fixture({ providerId: "openrouter" });
  const response = await h.route.POST(h.request({ operationalContext: false }));
  assert.equal(response.status, 200); await response.text();
  assert.equal(h.calls.records.length, 0);
  assert.ok(!h.calls.provider[0].tools.some(tool => tool.name === ADMIN_RECORD_TOOL.name));
  assert.equal(h.calls.provider[0].input.length, 1);
});

test("client users, changed permissions, foreign client selectors and bad origins cannot reach inference", async () => {
  for (const [options, body, origin] of [[{ authorized: false }, {}, undefined], [{ revoke: true }, {}, undefined],
    [{}, { clientSlug: "foreign" }, undefined], [{}, {}, "https://foreign.example"]]) {
    const h = await fixture(options), response = await h.route.POST(h.request(body, origin));
    assert.ok(response.status >= 400); assert.equal(h.calls.provider.length, 0); assert.equal(h.calls.usage.length, 0);
  }
});


test("an OpenAI-labelled proxy is not an approved operational destination", async () => {
  const h = await fixture({ baseURL: "https://unapproved-proxy.example/v1" });
  const response = await h.route.POST(h.request());
  assert.equal(response.status, 403); assert.equal(h.calls.provider.length, 0); assert.equal(h.calls.records.length, 0);
});

test("revocation before delivery suppresses answer text even after inference completed", async () => {
  const h = await fixture({ deliveryRevoked: true });
  const response = await h.route.POST(h.request());
  const body = await response.text();
  assert.match(body, /"type":"error"/);
  assert.doesNotMatch(body, /"type":"delta"|There is one pending request/);
});


test("after two lookups, the actual route asks for a final answer and replays only supported fields", async () => {
  const h = await fixture({ toolRounds: 3 });
  const response = await h.route.POST(h.request({ clientSlug: "alpha" }));
  const text = await response.text();
  assert.match(text, /"type":"done"/);
  assert.match(text, /one pending request/);
  assert.equal(h.calls.records.length, 2);
  assert.equal(h.calls.provider.length, 3);
  assert.ok(!h.calls.provider[2].tools.some(tool => tool.name === ADMIN_RECORD_TOOL.name));
  assert.doesNotMatch(JSON.stringify(h.calls.provider[2].input), /created_by/);
  assert.match(JSON.stringify(h.calls.provider[2].input), /fixture-encrypted/);
  assert.equal(h.calls.usage.reduce((total, [, usage]) => total + usage.total_tokens, 0), 45);
  assert.equal(new Set(h.calls.usage.map(([, , metadata]) => metadata.requestId)).size, 3);
});

test("lookup failures include a safe reference and matching audit code without query details", async () => {
  const h = await fixture({ toolRounds: 1, lookupFails: true });
  const response = await h.route.POST(h.request({ clientSlug: "alpha" }));
  const text = await response.text();
  const error = text.trim().split("\n").map(line => JSON.parse(line)).at(-1);
  assert.equal(error.type, "error");
  assert.equal(error.code, "admin_lookup_failed");
  assert.match(error.reference, /^[a-f0-9-]{36}$/);
  assert.equal(h.calls.usage[0][2].requestId, error.reference);
  assert.equal(h.calls.integrations[0][2].errorCode, error.code);
  assert.doesNotMatch(text, /fixture secret query details/);
  assert.equal(h.calls.provider.length, 1);
});

const completedTurn = (...output) => [{
  type: "response.completed",
  response: { status: "completed", output, usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } },
}];

const functionCall = (name, call_id, args) => ({
  type: "function_call", status: "completed", name, call_id, arguments: JSON.stringify(args),
});

function interruptedTurn(reason, details = {}) {
  const { cap = 4096, ...responseDetails } = details;
  return {
    type: "response.incomplete",
    response: {
      status: "incomplete",
      max_output_tokens: cap,
      incomplete_details: { reason },
      usage: { input_tokens: 83, output_tokens: cap, output_tokens_details: { reasoning_tokens: 120 } },
      ...responseDetails,
    },
  };
}

test("a capped continuation recovers once with the same authorized source reference and publishes exactly one report", async () => {
  const cap = 24576;
  const outputCeiling = 32768;
  const read = functionCall("read_portal_client", "read_task", { operation: "hubstaff_link", projectOperation: "daily_time" });
  const dataset = {
    available: true, scope: "admin_task_link", kind: "hubstaff_task_time", taskId: "123",
    taskUrl: "https://tasks.hubstaff.com/app/organizations/1/projects/2/tasks/123",
    requestedRange: { start: "2026-12-01", stop: "2026-12-02" },
    daily: [{ date: "2026-12-01", hours: 2 }, { date: "2026-12-02", hours: null }],
    byPersonDaily: [{ date: "2026-12-01", person: "Synthetic contributor", personRef: "Contributor 1", hours: 2, trackedSeconds: 7200 }],
    partial: true, totalHours: 2, hasMore: false,
  };
  const visual = functionCall("render_admin_dashboard", "render_report", {
    kind: "report", title: "Synthetic task time", status: "ready", summary: "Synthetic only",
    datasetRef: "task-time-1", metrics: [], charts: [], sections: [], table: null, notes: [],
  });
  const h = await fixture({ retrievalResult: dataset, outputCeiling, turns: [
    completedTurn(read),
    [
      { type: "response.output_item.done", item: { ...visual, status: "incomplete", arguments: "{" } },
      { type: "response.output_text.delta", delta: "Do not deliver this partial text." },
      interruptedTurn("max_output_tokens", { cap }),
    ],
    completedTurn(visual),
  ] });
  const warnings = [];
  const warn = console.warn;
  let body;
  try {
    console.warn = (...args) => warnings.push(args);
    const response = await h.route.POST(h.request({
      clientSlug: "alpha", messages: [{ role: "user", content: "Create an interactive task time report." }],
    }));
    body = await response.text();
  } finally {
    console.warn = warn;
  }
  const events = body.trim().split("\n").map(line => JSON.parse(line));
  assert.equal(events.at(-1).type, "done");
  const reports = events.filter(event => event.type === "dashboard").map(event => event.output);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].reportStatus, "partial");
  assert.deepEqual(reports[0].content.table.rows, [
    ["2026-12-01", "Synthetic contributor", 2], ["2026-12-02", null, null],
  ]);
  assert.ok(reports[0].content.interaction);
  assert.doesNotMatch(body, /Do not deliver|fixture-provider-secret/);
  assert.equal(h.calls.reads.length, 1);
  assert.deepEqual(h.calls.provider.map(options => options.max_output_tokens), [
    cap, cap, outputCeiling,
  ]);
  assert.equal(h.calls.provider.every(options => options.store === false), true);
  assert.deepEqual(h.calls.provider[1].input, h.calls.provider[2].input);
  assert.match(JSON.stringify(h.calls.provider[1].input), /task-time-1/);
  assert.doesNotMatch(JSON.stringify(h.calls.provider[1].input), /Synthetic contributor|"trackedSeconds"/);
  assert.equal(new Set(h.calls.usage.map(([, , metadata]) => metadata.requestId)).size, 3);
  assert.equal(h.calls.usage[1][2].code, "output_limit");
  assert.equal(warnings.length, 1);
  const [, diagnostic] = warnings[0];
  assert.equal(diagnostic.phase, "continuation");
  assert.equal(diagnostic.continuationRound, 1);
  assert.equal(diagnostic.model, "gpt-6-luna");
  assert.equal(diagnostic.terminalEvent, "response.incomplete");
  assert.equal(diagnostic.incompleteReason, "max_output_tokens");
  assert.equal(diagnostic.effectiveMaxOutputTokens, cap);
  assert.equal(diagnostic.inputTokens, 83);
  assert.equal(diagnostic.outputTokens, cap);
  assert.equal(diagnostic.reasoningTokens, 120);
  assert.ok(diagnostic.elapsedMs >= 0);
  assert.doesNotMatch(JSON.stringify(warnings), /Synthetic contributor|fixture-provider-secret|read_task/);
});

test("provider restrictions and context errors never retry, and a repeated interruption retries only once", async () => {
  for (const [reason, expectedCode, attempts] of [
    ["content_filter", "response_content_filtered", 1],
    ["max_messages", "provider_context_limit", 1],
    ["timeout", "admin_reply_timeout", 1],
    ["max_output_tokens", "output_limit", 2],
  ]) {
    const h = await fixture({ outputCeiling: 8192, turns: [[interruptedTurn(reason)], [interruptedTurn(reason)]] });
    const response = await h.route.POST(h.request());
    const body = (await response.text()).trim().split("\n").map(line => JSON.parse(line));
    assert.equal(body.at(-1).code, expectedCode);
    assert.equal(h.calls.provider.length, attempts);
    assert.equal(body.some(event => ["dashboard", "delta"].includes(event.type)), false);
  }
});

test("response budgets respect model and deployment ceilings and recovery time remaining", () => {
  const provider = { id: "openai", model: "gpt-6.1-sol" };
  const budgetFor = (prompt, ceiling = 32768) => adminResponseBudget({ prompt, provider, ceiling });
  assert.deepEqual(budgetFor("Hello"), { kind: "chat", tokens: 4096, max: 32768 });
  assert.deepEqual(budgetFor("Linegraph for today"), { kind: "report", tokens: 12288, max: 32768 });
  const budget = budgetFor("Interactive contributor report", 20000);
  assert.deepEqual(budget, { kind: "interactive", tokens: 20000, max: 20000 });
  assert.equal(adminRecoveryTokens({ reason: "max_output_tokens" }, budget, budget.tokens, 30000), null);
  assert.equal(adminRecoveryTokens({ event: "stream_eof" }, budget, budget.tokens, 1000), null);
  assert.equal(adminRecoveryTokens({ event: "stream_eof" }, budget, budget.tokens, 30000), 20000);
  assert.equal(adminRecoveryTokens({ reason: "max_output_tokens", maxOutputTokens: 15000 }, budget, 16000, 30000), null);
  assert.deepEqual(adminResponseBudget({ prompt: "Interactive", provider: { id: "openrouter", model: "fixture" }, ceiling: 32768 }),
    { kind: "interactive", tokens: 2048, max: 2048 });
});

test("a task dataset reference cannot resolve outside the request that created it", () => {
  const source = {
    available: true, scope: "admin_task_link", kind: "hubstaff_task_time", taskId: "55", taskUrl: "fixture",
    requestedRange: { start: "2026-12-01", stop: "2026-12-01" }, daily: [{ date: "2026-12-01", hours: 0 }],
    byPersonDaily: [], totalHours: 0,
  };
  const active = createAdminReportDatasets();
  const { datasetRef } = active.summarize(source);
  assert.ok(active.get(datasetRef));
  const other = createAdminReportDatasets();
  const item = functionCall("render_admin_dashboard", "render", {
    kind: "report", title: "Fixture", datasetRef, table: null,
  });
  assert.throws(() => parseAdminVisual(item, "", [], other), { code: "invalid_dashboard" });
  const paginated = { ...source, offset: 25 };
  assert.equal(other.summarize(paginated), paginated);
  const inconsistent = { ...source, daily: [{ date: "2026-12-01", hours: 1 }] };
  assert.equal(other.summarize(inconsistent), inconsistent);
});

test("Sol reasoning summaries require local development opt-in and context-free input", async () => {
  const previous = { NODE_ENV: process.env.NODE_ENV, AOC_ADMIN_REASONING_PREVIEW: process.env.AOC_ADMIN_REASONING_PREVIEW, VERCEL: process.env.VERCEL };
  process.env.NODE_ENV = "development";
  process.env.AOC_ADMIN_REASONING_PREVIEW = "1";
  delete process.env.VERCEL;
  try {
    for (const [options, body, expected] of [
      [{ host: "http://127.0.0.1:3000" }, { reasoningPreview: true }, "concise"],
      [{ host: "http://127.0.0.1:3000" }, {}, undefined],
      [{ host: "http://127.0.0.1:3000" }, { reasoningPreview: true, clientSlug: "alpha" }, undefined],
      [{ host: "https://preview.example" }, { reasoningPreview: true }, undefined],
    ]) {
      const h = await fixture({ model: "gpt-6.1-sol", ...options });
      await (await h.route.POST(h.request(body))).text();
      assert.equal(h.calls.provider[0].reasoning?.summary, expected);
      if (expected) {
        assert.equal(h.calls.provider[0].input.length, 1);
        assert.deepEqual(h.calls.provider[0].tools, []);
        assert.doesNotMatch(h.calls.provider[0].instructions, /Fixture private/);
      }
    }
    process.env.NODE_ENV = "production";
    const h = await fixture({ model: "gpt-6.1-sol", host: "http://127.0.0.1:3000" });
    await (await h.route.POST(h.request({ reasoningPreview: true }))).text();
    assert.equal(h.calls.provider[0].reasoning?.summary, undefined);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
