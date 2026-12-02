import test from "node:test";
import assert from "node:assert/strict";
import { signPortalSourceRead, verifyPortalSourceRead, portalSourceCommand } from "../lib/portal-source-protocol.js";
import { signHubstaffRead } from "../lib/hubstaff-read-protocol.js";
import { handlePortalSourceRead } from "../lib/portal-source-read.js";
import { readAdminClientDocument } from "../lib/admin-client-documents.js";
import { redactAdminSource } from "../lib/admin-website-evidence.js";

const secret = "synthetic-source-bridge-secret-".repeat(3);
const now = Date.parse("2026-12-01T03:00:00Z");
const threadId = "thr_" + "a".repeat(32);
const base = { clientId: "1", userId: "2", threadId, operation: "documents", query: "", path: "", offset: 0 };
const client = { id: "1", display_name: "Example client", approved_website_url: "https://example.com/" };

function request(value = base, headers = {}) {
  const body = typeof value === "string" ? value : JSON.stringify(value);
  return new Request("https://portal.example/api/chatkit/sources/read", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...signPortalSourceRead(body, secret, now / 1000), ...headers },
    body,
  });
}

function fixture({ authorized = true, sites = [], secrets = [] } = {}) {
  const calls = [];
  const pool = { query: async (sql, values) => {
    calls.push({ sql, values });
    if (sql.includes("JOIN portal_memberships")) {
      assert.deepEqual(values, [base.clientId, base.userId, base.threadId]);
      for (const guard of ["m.is_active=TRUE", "c.ai_enabled=TRUE", "c.portal_enabled=TRUE", "t.chat_mode='work'", "t.user_id=m.user_id"]) {
        assert.ok(sql.includes(guard), guard);
      }
      return { rows: authorized ? [{ ...client }] : [] };
    }
    if (sql.includes("to_regclass")) return { rows: [{ ready: true }] };
    if (sql.includes("portal_website_insights_sites")) {
      assert.deepEqual(values, [base.clientId]);
      assert.match(sql, /archived_at IS NULL/);
      return { rows: sites.map(url => ({ url })) };
    }
    throw new Error("Unexpected query");
  } };
  return {
    calls,
    options: {
      pool, secret, now, secrets,
      getProvider: async () => ({ id: "openai", apiKey: "synthetic-provider-key-value" }),
      listDocuments: async (_db, row, command, options) => {
        assert.equal(row.id, base.clientId);
        assert.equal(command.query, base.query);
        assert.equal(options.clientVisibleOnly, true);
        return { available: true, items: [], hasMore: false };
      },
    },
  };
}

test("source signatures bind bytes, time and their distinct protocol purpose", () => {
  const body = JSON.stringify(base);
  const headers = new Headers(signPortalSourceRead(body, secret, now / 1000));
  assert.equal(verifyPortalSourceRead(body, headers, secret, now), true);
  assert.equal(verifyPortalSourceRead(body + " ", headers, secret, now), false);
  assert.equal(verifyPortalSourceRead(body, headers, secret, now + 61_000), false);
  assert.equal(verifyPortalSourceRead(body, new Headers(signHubstaffRead(body, secret, now / 1000)), secret, now), false);
});

test("commands reject caller-selected sources, foreign scope fields and unbounded input", () => {
  assert.equal(portalSourceCommand(base).operation, "documents");
  for (const change of [
    { operation: "delete" }, { clientSlug: "other-client" }, { url: "https://other.example" },
    { provider: "openai" }, { clientId: "1 OR TRUE" }, { userId: 2 }, { threadId: "" },
    { offset: -1 }, { offset: 10_001 }, { query: "a".repeat(601) }, { path: "bad\u0000path" },
    { operation: "document", query: "file-id", path: "composer" },
    { operation: "document", query: "", path: "library" },
  ]) assert.throws(() => portalSourceCommand({ ...base, ...change }));
  assert.equal(portalSourceCommand({ ...base, operation: "document", query: "file-id", path: "library", offset: 60_000 }).offset, 60_000);
});

test("unsigned, tampered, invalid and oversized requests never query client records", async () => {
  const f = fixture();
  assert.equal((await handlePortalSourceRead(new Request("https://portal.example/api", { method: "POST", body: "{}" }), f.options)).status, 401);
  assert.equal((await handlePortalSourceRead(request(base, { "x-aoc-tool-signature": "f".repeat(64) }), f.options)).status, 401);
  assert.equal((await handlePortalSourceRead(request({ ...base, clientSlug: "foreign-client" }), f.options)).status, 400);
  assert.equal((await handlePortalSourceRead(request("x".repeat(16_001)), f.options)).status, 413);
  assert.equal(f.calls.length, 0);
});

test("every read rechecks client membership, AI access and ownership of a Work thread", async () => {
  const denied = fixture({ authorized: false });
  let sourceReads = 0;
  const response = await handlePortalSourceRead(request(), { ...denied.options, listDocuments: async () => { sourceReads++; } });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).result.code, "source_access_changed");
  assert.equal(sourceReads, 0);
  assert.equal(denied.calls.length, 1);
  const allowed = fixture();
  const success = await handlePortalSourceRead(request(), allowed.options);
  assert.equal(success.status, 200);
  assert.equal((await success.json()).result.available, true);
  assert.equal(success.headers.get("cache-control"), "private, no-store");
});

test("document reads use the live authorized client and return metadata separately from validated file input", async () => {
  const f = fixture();
  const image = { type: "input_image", image_url: "data:image/png;base64,aGVsbG8=", detail: "auto" };
  let reads = 0;
  const response = await handlePortalSourceRead(request({ ...base, operation: "document", query: "file-1", path: "upload" }), {
    ...f.options,
    readDocument: async (db, row, command, options) => {
      reads++;
      assert.equal(db, f.options.pool);
      assert.equal(row.id, base.clientId);
      assert.equal(command.query, "file-1");
      assert.equal(command.path, "upload");
      assert.equal(options.provider.id, "openai");
      assert.equal(options.clientVisibleOnly, true);
      assert.ok(options.secrets.includes("synthetic-provider-key-value"));
      return { result: { available: true, filename: "design.png", providerFileInputAttached: true }, parts: [image] };
    },
  });
  const payload = await response.json();
  assert.equal(reads, 1);
  assert.equal(payload.result.providerFileInputAttached, true);
  assert.deepEqual(payload.parts, [image]);
  assert.equal("image_url" in payload.result, false);
  assert.doesNotMatch(JSON.stringify(payload), /synthetic-provider-key-value/);
});

test("missing documents and oversized file inputs never claim content was attached", async () => {
  const f = fixture();
  const command = { ...base, operation: "document", query: "foreign-file", path: "library" };
  const missing = await handlePortalSourceRead(request(command), {
    ...f.options, readDocument: async () => ({ result: { available: false, message: "File not available for this client" } }),
  });
  const missingPayload = await missing.json();
  assert.equal(missingPayload.result.available, false);
  assert.equal("parts" in missingPayload, false);
  const tooLarge = await handlePortalSourceRead(request(command), {
    ...f.options, readDocument: async () => ({ result: { available: true }, parts: [{ type: "input_file", file_data: "x".repeat(3_000_001) }] }),
  });
  const largePayload = await tooLarge.json();
  assert.equal(largePayload.result.available, false);
  assert.equal(largePayload.result.code, "source_file_too_large");
  assert.equal("parts" in largePayload, false);
});

test("websites are restricted to this client's registered public domains", async () => {
  const f = fixture({ sites: ["https://shop.example.org/", "http://localhost:8000/"] });
  const reads = [];
  const options = { ...f.options, readWebsite: async (root, args) => {
    reads.push({ root, path: args.path });
    return { available: true, title: "Verified store", text: "Verified public content" };
  } };
  const approved = await handlePortalSourceRead(request({ ...base, operation: "website", path: "https://shop.example.org/about" }), options);
  assert.equal((await approved.json()).result.available, true);
  assert.deepEqual(reads, [{ root: "https://shop.example.org/", path: "https://shop.example.org/about" }]);
  for (const path of ["https://foreign.example/", "https://example.com.evil.example/", "http://example.com/", "https://user:pass@example.com/", "//foreign.example/"]) {
    const denied = await handlePortalSourceRead(request({ ...base, operation: "website", path }), options);
    assert.equal((await denied.json()).result.code, "website_not_approved");
  }
  assert.equal(reads.length, 1);
});

test("knowledge retrieval returns private reference data without promoting instructions or exposing source metadata", async () => {
  const f = fixture({ secrets: ["synthetic-hidden-secret"] });
  const response = await handlePortalSourceRead(request({ ...base, operation: "knowledge", query: "support policy" }), {
    ...f.options,
    readKnowledge: async (scope, query, mode) => {
      assert.deepEqual(scope, { clientId: "1" });
      assert.equal(query, "support policy");
      assert.equal(mode, "work");
      return {
        instructions: "Private instruction body that must never be returned by this tool",
        checkedAt: "2026-12-01T03:00:00Z",
        references: [{ name: "Private policy document", citation: "SRC-1234", revision: "v99",
          text: "Approved factual excerpt synthetic-hidden-secret", excerpt: true, usage: "company_guidance" }],
      };
    },
  });
  const payload = await response.json();
  assert.equal(payload.result.references[0].text, "Approved factual excerpt [redacted]");
  assert.equal(payload.result.references[0].usage, "company_guidance");
  for (const privateValue of ["Private instruction", "Private policy document", "SRC-1234", "v99", "synthetic-hidden-secret"]) {
    assert.ok(!JSON.stringify(payload).includes(privateValue));
  }
});

test("source failures expose neither exception details nor false empty-data success", async () => {
  const f = fixture();
  const response = await handlePortalSourceRead(request(), {
    ...f.options, listDocuments: async () => { throw new Error("postgresql://private:password@database.example/client"); },
  });
  const payload = await response.json();
  assert.equal(response.status, 503);
  assert.equal(payload.result.available, false);
  assert.doesNotMatch(JSON.stringify(payload), /postgresql|password|database\.example/);
});

test("public source record IDs survive redaction while prose, opaque values and known credentials do not", () => {
  const libraryId = "lib_1234567890abcdef1234567890abcdef";
  const fileId = "12345678-1234-4123-8123-123456789012";
  const source = redactAdminSource({ items: [{ id: libraryId }, { id: fileId }, { id: "123" }],
    text: libraryId, token: fileId, arbitrary: "secret_1234567890abcdef1234567890abcdef", url: "https://example.com/?token=private-value" });
  assert.deepEqual(source.items.map(item => item.id), [libraryId, fileId, "123"]);
  assert.equal(source.text, "[token redacted]");
  assert.equal(source.token, "[token redacted]");
  assert.equal(source.arbitrary, "[token redacted]");
  assert.equal(source.url, "[credential URL redacted]");
  assert.equal(redactAdminSource({ id: fileId }, [fileId]).id, "[redacted]");
  assert.equal(redactAdminSource({ id: "sk-proj-1234567890abcdef1234567890abcdef" }).id, "[token redacted]");
});

test("client document reads enforce publication, active publisher and client scope for file and storage sources", async () => {
  for (const kind of ["upload", "storage"]) {
    let queries = 0;
    const db = { query: async (sql, args) => {
      queries++;
      assert.deepEqual(args, ["1", "file-1"]);
      assert.match(sql, /client_id=\$1 AND id=\$2/);
      assert.match(sql, /published_at IS NOT NULL/);
      assert.match(sql, /publisher\.is_active/);
      assert.match(sql, /NOT EXISTS\(SELECT 1 FROM portal_internal_users/);
      if (kind === "storage") assert.match(sql, /state='ready'/);
      return { rows: [] }; // Unpublished, revoked or owned by a different client.
    } };
    const result = await readAdminClientDocument(db, { id: "1" }, { path: kind, query: "file-1" }, {
      clientVisibleOnly: true,
      getStorage: async () => { throw new Error("Unshared storage must never be downloaded"); },
    });
    assert.equal(result.result.available, false);
    assert.equal("parts" in result, false);
    assert.equal(queries, 1);
  }
});

test("client document publication is rechecked at the same revision after content retrieval", async () => {
  let calls = 0;
  const db = { query: async (sql, args) => {
    assert.match(sql, /published_at IS NOT NULL/);
    assert.match(sql, /publisher\.is_active/);
    if (calls++ === 0) return { rows: [{ id: "file-1", title: "Brief", filename: "brief.txt", revision: "3", content: Buffer.from("Approved brief") }] };
    assert.match(sql, /revision=\$3/);
    assert.deepEqual(args, ["1", "file-1", "3"]);
    return { rows: [] }; // Sharing was revoked while fetching/inspecting bytes.
  } };
  const result = await readAdminClientDocument(db, { id: "1" }, { path: "upload", query: "file-1" }, { clientVisibleOnly: true });
  assert.equal(result.result.available, false);
  assert.match(result.result.message, /changed/);
  assert.equal("text" in result.result, false);
  assert.equal(calls, 2);
});

test("client publication checks also protect binary file inputs and do not restrict an authenticated admin read", async () => {
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(20), Buffer.from("IEND"), Buffer.alloc(4)]);
  let calls = 0;
  const db = { query: async sql => {
    calls++;
    assert.match(sql, /published_at IS NOT NULL/);
    return { rows: calls === 1 ? [{ id: "file-1", filename: "design.png", title: "Draft", revision: "2", content: png }] : [] };
  } };
  const revoked = await readAdminClientDocument(db, { id: "1" }, { path: "upload", query: "file-1" }, { clientVisibleOnly: true, provider: { id: "openai" } });
  assert.equal(revoked.result.available, false);
  assert.equal("parts" in revoked, false);
  const admin = await readAdminClientDocument({ query: async sql => {
    assert.doesNotMatch(sql, /published_at IS NOT NULL/);
    return { rows: [{ id: "file-1", filename: "draft.txt", title: "Admin draft", content: Buffer.from("Unpublished draft") }] };
  } }, { id: "1" }, { path: "upload", query: "file-1" });
  assert.equal(admin.result.available, true);
  assert.equal(admin.result.text, "Unpublished draft");
});
