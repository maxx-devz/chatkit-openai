import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { listClientSourceDocuments } from "../lib/client-source-documents.js";
import { publishedSourceLinks, publishedSourceFiles, publishedSourceObjects } from "../lib/client-source-visibility.js";

const template = (source, name) => source.match(new RegExp("export const " + name + "\\s*=\\s*(`|\")([\\s\\S]*?)\\1;"))[2];

test("assistant source publication policies stay equal to the client document panel policies", async () => {
  const links = await readFile(new URL("../lib/client-document-links.js", import.meta.url), "utf8");
  const files = await readFile(new URL("../lib/client-document-files.js", import.meta.url), "utf8");
  const objects = await readFile(new URL("../lib/client-document-storage.js", import.meta.url), "utf8");
  const publication = template(links, "linkPublication").replace("${linkApproval}", template(links, "linkApproval"));
  assert.equal(publishedSourceLinks, template(links, "publishedLinks").replace("${linkPublication}", publication));
  assert.equal(publishedSourceFiles, template(files, "publishedDocumentFiles"));
  assert.equal(publishedSourceObjects, template(objects, "publishedDocumentObjects"));
});

test("client source listing reads only published shared documents and preserves source-specific pagination", async () => {
  const queries = [];
  const db = { query: async (sql, args) => {
    queries.push(sql);
    if (sql.includes("to_regclass")) return { rows: [{ ready: true }] };
    assert.equal(args[0], "27");assert.equal(args[3], 3);
    assert.doesNotMatch(sql, /portal_chatkit_uploads/);
    if (sql.includes("FROM portal_client_library")) return { rows: Array.from({ length: 4 }, (_, i) => ({ id: `lib-${i}`, title: `Brief ${i}`, text: "Verified excerpt" })) };
    if (sql.includes("FROM portal_client_document_assignments")) {
      assert.match(sql, /JOIN LATERAL/);assert.match(sql, /revision/);assert.match(sql, /publisher.is_active/);
    } else {
      assert.match(sql, /published_at IS NOT NULL/);assert.match(sql, /JOIN portal_admins/);assert.match(sql, /portal_internal_users/);
    }
    return { rows: [{ id: "file-1", title: "Shared document", filename: "brief.pdf" }] };
  } };
  const output = await listClientSourceDocuments(db, { id: "27" }, { query: "brief", offset: 3 }, { clientVisibleOnly: true });
  assert.equal(output.hasMore, true);assert.equal(output.nextOffset, 6);
  assert.equal(output.items.filter(item => item.storageKind === "library").length, 3);
  assert.ok(output.items.find(item => item.storageKind === "library").contentAvailable);
  assert.equal(output.items.find(item => item.storageKind === "upload").contentAvailable, false);
  assert.equal(output.items.find(item => item.storageKind === "storage").contentAvailable, false);
  assert.ok(queries.every(sql => /^SELECT/.test(sql)));
});

test("admin listing retains authorized draft visibility, while invalid pages perform no queries", async () => {
  let reads = 0;
  const db = { query: async sql => {
    reads++;
    if (sql.includes("to_regclass")) return { rows: [{ ready: true }] };
    assert.doesNotMatch(sql, /JOIN portal_admins|JOIN LATERAL/);
    return { rows: [] };
  } };
  await assert.rejects(listClientSourceDocuments(db, { id: "1" }, { offset: -1 }));assert.equal(reads, 0);
  const result = await listClientSourceDocuments(db, { id: "1" });
  assert.equal(result.available, true);assert.equal(result.hasMore, false);
});
