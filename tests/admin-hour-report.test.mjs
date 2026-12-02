import test from "node:test";
import assert from "node:assert/strict";
import { readAdminHourReport } from "../lib/admin-hour-evidence.js";
import { readCommand } from "../lib/hubstaff-read-protocol.js";

const now = new Date("2026-12-02T04:00:00Z");
const dates = { start: "2026-12-01", stop: "2026-12-02" };
const clients = Array.from({ length: 13 }, (_, i) => ({
  id: i + 1, slug: `client-${i}`, display_name: `Client ${i}`,
  hubstaff_project_url: `https://tasks.hubstaff.com/app/organizations/1/projects/${i + 1}`,
  total_clients: "13",
}));
const report = (partial = false) => ({
  available: true, partial, totalHours: 3, totalTrackedSeconds: 10800,
  daily: [{ date: dates.start, hours: 1, trackedSeconds: 3600 }, { date: dates.stop, hours: 2, trackedSeconds: 7200 }],
  hasMore: false,
});

test("typed hours require deliberate client scope and ordered valid dates before querying", async () => {
  const db = { query: async () => { throw new Error("must not query"); } };
  for (const input of [
    { ...dates }, { scope: "wrong", ...dates }, { scope: "all", start: "2026-02-30", stop: dates.stop },
    { scope: "all", start: dates.stop, stop: dates.start }, { scope: "all", start: "2020-01-01", stop: dates.stop },
    { scope: "all", ...dates, stop: "2027-01-01" }, { scope: "all", ...dates, includePeople: "yes" },
  ]) assert.equal((await readAdminHourReport(db, { ...input, now })).available, false);
});

test("all-client reports paginate distinct clients and never present a page subtotal as the whole scope", async () => {
  const seen = [];
  const db = { query: async (sql, args) => {
    assert.match(sql, /COUNT\(\*\) OVER\(\)/);
    assert.deepEqual(args, ["", 0]);
    return { rows: clients };
  } };
  const value = await readAdminHourReport(db, { scope: "all", ...dates, now, read: async client => {
    seen.push(client.id); return report();
  } });
  assert.equal(seen.length, 12);assert.equal(new Set(seen).size, 12);
  assert.equal(value.hasMore, true);assert.equal(value.nextOffset, 12);assert.equal(value.totalClients, 13);
  assert.equal(value.complete, false);assert.equal(value.coverage.pageComplete, true);
  assert.equal(value.totals.trackedHours, 36);assert.deepEqual(value.daily.map(day => day.hours), [12, 24]);
  assert.ok(value.rows.every(row => !Object.hasOwn(row, "daily")));
});

test("daily paging does not re-add date-range totals and contributor data is requested by typed argument", async () => {
  const calls = [];
  const value = await readAdminHourReport({ query: async (_sql, args) => {
    assert.deepEqual(args, ["client-0", 0]);return { rows: [{ ...clients[0], total_clients: "1" }] };
  } }, { scope: "selected", clientSlug: "client-0", ...dates, now, includePeople: true,
    read: async (_client, command) => {
      calls.push(command);
      return { ...report(), daily: [report().daily[command.offset]], hasMore: !command.offset,
        nextOffset: command.offset ? null : 1, byPerson: [{ person: "Alex", nameVerified: true, trackedSeconds: 10800, hours: 3 }], peopleStatus: "complete" };
    } });
  assert.equal(calls.length, 2);assert.ok(calls.every(command => command.includePeople));
  assert.equal(value.totals.trackedHours, 3);assert.equal(value.rows[0].byPerson[0].hours, 3);
  assert.equal(value.complete, true);
});

test("missing client data retains null whole totals while partial evidence and verified zeros stay usable", async () => {
  const value = await readAdminHourReport({ query: async () => ({ rows: clients.slice(0, 2) }) }, {
    scope: "all", ...dates, now, read: async client => client.id === 1 ? {
      ...report(), totalHours: 0, totalTrackedSeconds: 0, daily: report().daily.map(day => ({ ...day, hours: 0, trackedSeconds: 0 })),
    } : { available: false },
  });
  assert.equal(value.totals.trackedHours, null);assert.equal(value.totals.recordedHours, 0);
  assert.equal(value.rows[0].trackedHours, 0);assert.equal(value.rows[1].trackedHours, null);
  assert.ok(value.daily.every(day => day.hours === null));assert.equal(value.complete, false);
});

test("sum exact recorded seconds before rounding across clients", async () => {
  const value = await readAdminHourReport({ query: async () => ({ rows: clients.slice(0, 2) }) }, {
    scope: "all", start: dates.start, stop: dates.start, now, read: async () => ({
      available: true, partial: false, totalHours: 0.01, totalTrackedSeconds: 20,
      daily: [{ date: dates.start, hours: 0.01, trackedSeconds: 20 }], hasMore: false,
    }),
  });
  assert.equal(value.totals.trackedHours, 0.01);assert.equal(value.daily[0].hours, 0.01);
});

test("the client bridge validates contributor reads without accepting arbitrary extra fields", () => {
  const base = { clientId: "1", userId: "2", projectUrl: clients[0].hubstaff_project_url, operation: "daily_time", ...dates };
  assert.equal(readCommand({ ...base, includePeople: true }).includePeople, true);
  for (const extra of [{ includePeople: "yes" }, { includePeople: true, operation: "task", taskId: "1" }, { projectId: "2" }]) {
    assert.throws(() => readCommand({ ...base, ...extra }));
  }
});
