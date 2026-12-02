import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { OpenAIReportingError } from "../lib/openai-reporting-pair.js";

async function fixture(change = {}) {
  const calls = [], audits = [];
  const current = { provider: "openai", encrypted_key: "sealed-original", model: "gpt-6-luna",
    generation_options: { model: "gpt-6-luna", reasoningEffort: "low" }, ...change };
  const db = {
    release() { calls.push("release"); },
    async query(sql) {
      calls.push(sql);
      if (sql.includes("FROM portal_ai_active_provider a")) return { rows: change.missing ? [] : [current] };
      if (sql.startsWith("SELECT encrypted_key")) return { rows: [{ encrypted_key: current.encrypted_key,
        encrypted_reporting_key: "sealed-reporting", reporting_binding: {} }] };
      if (sql.startsWith("SELECT provider FROM")) return { rows: [{ provider: "openai" }] };
      return { rows: [] };
    },
  };
  const mocks = {
    databasePool: { connect: async () => db }, validateProvider: () => {}, validateProviderKey: () => {},
    unsealProviderKey: (_id, sealed) => sealed === "sealed-original" ? "fixture-original" : "fixture-rotated",
    sealProviderKey: () => { throw new Error("Model-only save must not seal a credential"); },
    sealReportingKey: () => { throw new Error("Model-only save must not replace reporting"); },
    unsealReportingKey: () => {}, reportingBindingMatches: () => true,
    recordPortalAuditEvent: async (_db, event) => audits.push(event), OpenAIReportingError,
    resolveAiProvider: () => {}, providerSetupMessage: () => {},
  };
  const key = `quick_save_${randomUUID()}`;
  globalThis[key] = mocks;
  let module;
  try {
    const source = await readFile(new URL("../lib/provider-settings.js", import.meta.url), "utf8");
    const code = `const {${Object.keys(mocks)}} = globalThis[${JSON.stringify(key)}];\n`
      + source.replace(/^import .+;\r?\n/gm, "");
    module = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
  } finally { delete globalThis[key]; }
  const save = () => module.saveProviderConfiguration("openai", "", "gpt-6.2-sol", 7,
    { model: "gpt-6.2-sol", reasoningEffort: "xhigh" }, null,
    { apiKey: "fixture-original", model: "gpt-6-luna", generationOptions: { reasoningEffort: "low" } });
  return { save, calls, audits };
}

test("model-only save commits and audits without changing either credential", async () => {
  const h = await fixture();
  await h.save();
  assert.ok(h.calls.includes("COMMIT"));
  assert.equal(h.audits.length, 1);
  assert.equal(h.audits[0].action, "aoc.provider.update");
  assert.ok(h.calls.some(sql => sql.startsWith("INSERT INTO portal_site_ai_settings")));
  assert.equal(h.calls.some(sql => /^(INSERT INTO|UPDATE) portal_ai_credentials/.test(sql)), false);
});

test("connection rotation and concurrent model changes roll back before any settings write", async () => {
  for (const change of [{ provider: "openrouter" }, { encrypted_key: "sealed-rotated" },
    { model: "another-model" }, { generation_options: { reasoningEffort: "high" } }, { missing: true }]) {
    const h = await fixture(change);
    await assert.rejects(h.save, error => error.status === 409);
    assert.ok(h.calls.includes("ROLLBACK"));
    assert.equal(h.calls.some(sql => /^(INSERT|UPDATE)/.test(sql)), false);
    assert.equal(h.audits.length, 0);
  }
});
