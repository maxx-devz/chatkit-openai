import test from "node:test";
import assert from "node:assert/strict";
import { runAdminReadTools } from "../lib/admin-assistant-runner.js";

const usage = { input_tokens: 10, output_tokens: 5, total_tokens: 15 };
const call = { type: "function_call", call_id: "call_1", name: "read_admin_portal_records", arguments: JSON.stringify({ category: "plans", query: "", client_slug: null, offset: 0 }) };
function result(output, text = "", includeUsage = true) {
  return { request_id: "fixture", data: (async function* () {
    if (text) yield { type: "response.output_text.delta", delta: text };
    yield { type: "response.completed", response: { output, ...(includeUsage ? { usage } : {}) } };
  })() };
}

test("tool-only response is executed read-only, continued, redacted and fully counted", async () => {
  const output = [], totals = [], lookups = [], inputs = [];
  await runAdminReadTools({ result: result([call]), input: [{ role: "user", content: "Review plans" }],
    readRecords: async args => { lookups.push(args); return { records: [{ monthly_price: "200" }] }; },
    requestNext: async input => { inputs.push(input); return result([], "Plan is $200. fixture-secret-key"); },
    onDelta: text => output.push(text), onUsage: value => totals.push(value), knownSecrets: ["fixture-secret-key"],
  });
  assert.equal(lookups.length, 1); assert.equal(inputs[0].at(-1).type, "function_call_output");
  assert.equal(inputs[0].at(-1).call_id, "call_1");
  assert.equal(totals.at(-1).total_tokens, 30);
  assert.doesNotMatch(output.join(""), /fixture-secret-key/);
});

test("unrecognized tools and malformed arguments never reach the data reader", async () => {
  for (const invalid of [{ ...call, name: "execute_sql" }, { ...call, arguments: "not json" }]) {
    let read = false;
    await assert.rejects(runAdminReadTools({ result: result([invalid]), input: [],
      readRecords: async () => { read = true; }, requestNext: async () => result([]), onDelta: () => {}, onUsage: () => {} }));
    assert.equal(read, false);
  }
});

test("revoked tool permission stops continuation and does not emit a fabricated answer", async () => {
  let continued = false; const output = [];
  await assert.rejects(runAdminReadTools({ result: result([call]), input: [], readRecords: async () => { throw new Error("Denied"); },
    requestNext: async () => { continued = true; }, onDelta: text => output.push(text), onUsage: () => {} }));
  assert.equal(continued, false); assert.equal(output.length, 0);
});

test("missing usage stays unknown; repeated lookups are bounded", async () => {
  let total = "unset";
  await runAdminReadTools({ result: result([], "Answer", false), input: [], requestNext: async () => {},
    onDelta: () => {}, onUsage: value => { total = value; } });
  assert.equal(total, null);
  let reads = 0;
  await assert.rejects(runAdminReadTools({ result: result([call]), input: [], readRecords: async () => { reads++; return {}; },
    requestNext: async () => result([call]), onDelta: () => {}, onUsage: () => {} }), error => error.code === "admin_lookup_limit");
  assert.equal(reads, 2);
});
