import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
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

async function fixture({ authorized = true, revoke = false, providerId = "openai", baseURL, deliveryRevoked = false, toolRounds = 0, lookupFails = false } = {}) {
  const calls = { provider: [], usage: [], auth: 0, contexts: 0, records: [], integrations: [] };
  const provider = { baseURL, id: providerId, label: providerId, apiKey: "fixture-provider-secret", model: "gpt-6-luna", supportsOpenAiHostedTools: providerId === "openai" };
  const mocks = {
    withAdminAudit: (_operation, handler) => handler, randomUUID,
    OpenAI: class { constructor() { this.responses = { create: options => {
      calls.provider.push(structuredClone(options));
      return { withResponse: async () => ({ request_id: "fixture-request", data: (async function* () {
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
    createAdminClientRetrieval: async () => ({ context: null, target: "", read: async () => ({ available: false }) }),
    ADMIN_CLIENT_READ: "read_portal_client", ADMIN_RETRIEVAL_INSTRUCTIONS: "",
    adminClientReadTool: () => ({ type: "function", name: "read_portal_client" }),
    loadAdminOperationalContext: async () => { calls.contexts++; return { context: { categories: [{ category: "requests", records: [{ status: "pending" }] }] }, summary: { clients: 2, categories: 1, capturedAt: new Date().toISOString() } }; },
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
  const request = (body = {}, origin = "https://portal.example") => new Request("https://portal.example/api/admin/assistant", {
    method: "POST", headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ operationalContext: true, messages: [{ role: "user", content: "What requests need review? fixture-provider-secret" }], ...body }),
  });
  return { route, calls, request };
}

test("actual admin route loads fresh context before inference, ignores browser model overrides, and records usage", async () => {
  const h = await fixture(), response = await h.route.POST(h.request({ model: "injected-model", role: "superadmin" }));
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.match(body, /"type":"context"/); assert.match(body, /one pending request/); assert.match(body, /"type":"done"/);
  assert.equal(h.calls.contexts, 1); assert.equal(h.calls.provider.length, 1);
  const options = h.calls.provider[0];
  assert.equal(options.model, "gpt-6-luna"); assert.equal(options.max_output_tokens, 5000);
  assert.match(options.input.at(-2).content, /pending/);
  assert.doesNotMatch(JSON.stringify(options.input), /fixture-provider-secret/);
  assert.ok(options.tools.some(tool => tool.name === "read_admin_portal_records"));
  assert.equal(h.calls.usage[0][1].total_tokens, 15);
});

test("OpenAI-only approval blocks floating operational history from following a provider switch", async () => {
  const h = await fixture({ providerId: "openrouter" });
  const response = await h.route.POST(h.request());
  assert.equal(response.status, 403); assert.equal(h.calls.provider.length, 0); assert.equal(h.calls.contexts, 0);
});

test("legacy non-OpenAI requests receive no newly approved snapshot or record tool", async () => {
  const h = await fixture({ providerId: "openrouter" });
  const response = await h.route.POST(h.request({ operationalContext: false }));
  assert.equal(response.status, 200); await response.text();
  assert.equal(h.calls.contexts, 0);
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
  assert.equal(response.status, 403); assert.equal(h.calls.provider.length, 0); assert.equal(h.calls.contexts, 0);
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
