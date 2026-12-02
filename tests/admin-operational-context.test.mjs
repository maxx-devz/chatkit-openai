import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { validateAdminRecordQuery, redactAdminEvidence } from "../lib/admin-assistant-records.js";

async function fixture() {
  const reads = []; let permitted = true;
  const clients = [{ id: "1", slug: "alpha", name: "Alpha" }, { id: "2", slug: "beta", name: "Beta" }];
  const mocks = {
    loadAdminDashboard: async () => { if (!permitted) throw Object.assign(new Error("Denied"), { publicDetails: { status: 403 } }); return { admin: { id: "7", name: "Owner" }, clients }; },
    databasePool: {}, environmentSecrets: () => [], redactSensitiveText: value => value,
    readAdminSnapshot: async (_db, scope, options) => {
      reads.push({ scope, options });
      return { available: ["plans"], categories: [] };
    },
    readAdminRecordPage: async (_db, scope, args, options) => { reads.push({ scope, args, options }); return { records: [] }; },
    validateAdminRecordQuery, redactAdminEvidence, path: { join: (...parts) => parts.join("/") }, readFile: async () => "Static portal documentation.",
  };
  const key = `admin_context_${randomUUID()}`; globalThis[key] = mocks;
  let module;
  try {
    const source = await readFile(new URL("../lib/admin-operational-context.js", import.meta.url), "utf8");
    module = await import(`data:text/javascript;base64,${Buffer.from(`const {${Object.keys(mocks)}}=globalThis[${JSON.stringify(key)}];\n` + source.replace(/^import .+;\r?\n/gm, "")).toString("base64")}`);
  } finally { delete globalThis[key]; }
  return { module, reads, revoke: () => { permitted = false; } };
}

test("selected-client lookup rejects foreign identifiers before querying and rechecks revocation", async () => {
  const h = await fixture(), selected = { id: "1", slug: "alpha" };
  const args = { category: "plans", query: "", client_slug: "beta", offset: 0 };
  await assert.rejects(h.module.readAuthorizedAdminRecords({}, args, selected), error => error.publicDetails.status === 403);
  assert.equal(h.reads.length, 0);
  await h.module.readAuthorizedAdminRecords({}, { ...args, client_slug: "alpha" }, selected);
  assert.deepEqual(h.reads[0].scope.map(item => item.id), ["1"]);
  assert.equal(h.reads[0].options.allowGlobal, false);
  h.revoke();
  await assert.rejects(h.module.readAuthorizedAdminRecords({}, { ...args, client_slug: null }, selected));
  assert.equal(h.reads.length, 1);
});

test("all-AOC lookup can narrow to an authorized client but cannot invent one", async () => {
  const h = await fixture(), args = { category: "requests", query: "", client_slug: "beta", offset: 0 };
  await h.module.readAuthorizedAdminRecords({}, args, null);
  assert.deepEqual(h.reads[0].scope.map(item => item.id), ["2"]);
  await assert.rejects(h.module.readAuthorizedAdminRecords({}, { ...args, client_slug: "foreign" }, null));
  assert.equal(h.reads.length, 1);
});

test("overview is scoped on demand and bootstrap exposes only identity and client selectors", async () => {
  const h = await fixture();
  const bootstrap = await h.module.loadAdminAssistantBootstrap({});
  assert.deepEqual(Object.keys(bootstrap.admin), ["id", "name"]);
  assert.equal(h.reads.length, 0);
  const args = { category: "overview", query: "credit requests", client_slug: null, offset: 0 };
  const data = await h.module.readAuthorizedAdminRecords({}, args, { id: "2", slug: "beta" });
  assert.equal(data.clientCount, 1);
  assert.ok(data.capturedAt);
  assert.deepEqual(data.scope, { client: "beta" });
  assert.equal(h.reads[0].options.allowGlobal, false);
  assert.ok(data.documentation.length);
  assert.ok(data.limitations.length);
  await assert.rejects(h.module.readAuthorizedAdminRecords({}, { ...args, offset: 1 }, null));
  await assert.rejects(h.module.readAuthorizedAdminRecords({}, { ...args, client_slug: "alpha" }, { id: "2", slug: "beta" }));
  h.revoke();
  await assert.rejects(h.module.readAuthorizedAdminRecords({}, args, null));
  assert.equal(h.reads.length, 1);
});
