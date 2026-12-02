import test from "node:test";
import assert from "node:assert/strict";
import { ADMIN_RECORDS, adminRecordCategories, validateAdminRecordQuery, readAdminSnapshot, readAdminRecordPage } from "../lib/admin-assistant-records.js";
import { assistantHistoryKey, clampPoint, windowSize, windowPoint } from "../lib/admin-assistant-window.js";

function dbFixture(data = []) {
  const calls = [];
  return { calls, async query(query) {
    calls.push(query);
    if (query.text.includes("information_schema.columns")) return { rows: Object.values(ADMIN_RECORDS).flatMap(spec => [...spec.fields.split(" "), ...(spec.required || []), ...(spec.text ? [spec.text] : [])].map(column => ({ table_name: spec.table, column_name: column }))) };
    return { rows: data };
  } };
}

test("admin snapshot projects only permitted fields and binds the server-authorized clients", async () => {
  const db = dbFixture([{ category: "requests", total: "1", records: [{ client_id: "1", note: "password=do-not-send-this" }] }]);
  const snapshot = await readAdminSnapshot(db, [{ id: "1" }]);
  assert.deepEqual(db.calls[1].values, [["1"]]);
  assert.match(db.calls[1].text, /r.client_id=ANY\(\$1::bigint\[\]\)/);
  assert.doesNotMatch(db.calls[1].text, /OR r.client_id IS NULL|encrypted_|object_path|refresh_token|password|portal_users|portal_internal_users|portal_chatkit_items/);
  assert.doesNotMatch(db.calls[1].text, /to_jsonb\(r\)/);
  assert.doesNotMatch(JSON.stringify(snapshot), /do-not-send-this/);
  assert.equal(snapshot.categories[0].records[0].note, "[credential value redacted]");
  assert.equal(snapshot.categories[0].hasMore, false);
});

test("selected-client reads exclude global rows; approved all-AOC reads explicitly include them", async () => {
  const db = dbFixture();
  await readAdminSnapshot(db, [{ id: "1" }, { id: "2" }], { allowGlobal: true });
  assert.match(db.calls[1].text, /OR r.client_id IS NULL/);
  assert.match(db.calls[1].text, /r.audience='aoc_admin'/);
  assert.match(db.calls[1].text, /'aoc_admin','client'/);
});

test("record search escapes wildcard input, parameterizes text and returns explicit pagination", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const db = dbFixture(Array.from({ length: 7 }, () => ({ data: { id, title: "Example", text_excerpt: "API key: hidden-key-value" }, total: "15" })));
  const page = await readAdminRecordPage(db, [{ id: "2" }], { category: "client_library", query: "50%_'; DROP TABLE users;--", client_slug: "beta", offset: 6 });
  assert.equal(page.records.length, 6); assert.equal(page.hasMore, true); assert.equal(page.nextOffset, 12);
  assert.equal(page.records[0].id, id);
  assert.doesNotMatch(db.calls[1].text, /DROP TABLE/);
  assert.match(db.calls[1].values[1], /50\\%\\_/);
  assert.deepEqual(db.calls[1].values[0], ["2"]);
  assert.doesNotMatch(JSON.stringify(page), /hidden-key-value/);
});

test("arbitrary tables, role injection and invalid paging are rejected before reads", () => {
  const valid = { category: "plans", query: "", client_slug: null, offset: 0 };
  for (const change of [{ category: "portal_users" }, { role: "superadmin" }, { offset: -1 }, { offset: 1001 }, { query: "x".repeat(201) }, { client_slug: "../other" }]) {
    assert.throws(() => validateAdminRecordQuery({ ...valid, ...change }), TypeError);
  }
});

test("missing schema remains unavailable and does not become a false zero balance", async () => {
  const db = { query: async () => ({ rows: [] }) };
  const snapshot = await readAdminSnapshot(db, [{ id: "1" }]);
  assert.equal(snapshot.categories.length, 0); assert.ok(snapshot.missing.includes("balances"));
  const page = await readAdminRecordPage(db, [], { category: "balances", query: "", client_slug: null, offset: 0 });
  assert.equal(page.available, false); assert.equal(page.total, undefined);
});

test("snapshot bounds are disclosed and file bytes or credentials have no selectable category", async () => {
  const db = dbFixture([{ category: "requests", total: "500", records: Array.from({ length: 4 }, () => ({ note: "x".repeat(10000) })) }]);
  const snapshot = await readAdminSnapshot(db, [{ id: "1" }]);
  assert.ok(JSON.stringify(snapshot).length < 24000); assert.equal(snapshot.categories[0].hasMore, true);
  assert.equal(Object.hasOwn(ADMIN_RECORDS, "credentials"), false);
});

test("launcher and restored window stay inside desktop and mobile bounds; history keys differ by administrator", () => {
  for (const view of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const point = clampPoint({ x: 9999, y: -9999 }, view);
    assert.ok(point.x >= 8 && point.x + 60 <= view.width - 8);
    const size = windowSize(view), window = windowPoint(point, view);
    assert.ok(window.x >= 8 && window.x + size.width <= view.width);
    assert.ok(window.y >= 8 && window.y + size.height <= view.height);
  }
  assert.notEqual(assistantHistoryKey("admin-A"), assistantHistoryKey("admin-B"));
});

test("before-prompt details follow the question while all categories retain explicit counts", () => {
  assert.ok(adminRecordCategories("What files did we share?").has("uploaded_documents"));
  assert.equal(adminRecordCategories("hello").has("client_library"), false);
  assert.ok(adminRecordCategories("What is the token cost?").has("costs"));
});
