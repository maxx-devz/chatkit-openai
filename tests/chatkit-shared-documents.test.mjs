import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import sharp from "sharp";

const source = await readFile(new URL("../lib/chatkit-shared-documents.js", import.meta.url), "utf8");
const previewPolicy = new URL("../lib/document-preview-policy.js", import.meta.url).href;
const websiteModule = new URL("../lib/chatkit-website.js", import.meta.url).href;
const fixtureModule = source.replace(/^import .*;\r?\n/gm, "")
  + '\nimport sharp from ' + JSON.stringify(import.meta.resolve("sharp")) + ';'
  + '\nimport { documentPreviewKind } from ' + JSON.stringify(previewPolicy) + ';'
  + '\nimport { websiteQuestion } from ' + JSON.stringify(websiteModule) + ';'
  + "\nfunction clientDocumentList() { throw Error('Inject a scoped fixture reader'); }"
  + "\nfunction deliverClientDocument() { throw Error('Inject a scoped fixture delivery'); }";
const { sharedDocumentQuery, loadSharedDocumentEvidence, serializeChatWithSharedDocuments } =
  await import("data:text/javascript;base64," + Buffer.from(fixtureModule).toString("base64"));

const question = "Do I have a girl drinking water in my shared documents? What is the filename?";
const docs = [
  { title: "Published photo", filename: "scene.webp", description: "Water campaign", mimeType: "image/webp",
    publishedAt: "2026-11-26T09:00:00Z", viewUrl: "/api/client-documents/private-id", object_path: "private/object/path" },
  { title: "Video still", filename: "video.jpg", description: "", mimeType: "image/jpeg",
    publishedAt: "2026-11-26T09:00:00Z", content: "fixture private bytes" },
];

test("shared document prompt and referential follow-up select fresh document context", () => {
  assert.equal(sharedDocumentQuery(question), question);
  assert.match(sharedDocumentQuery("What's in it?", "User: " + question), /girl drinking water/);
  assert.equal(sharedDocumentQuery("", "User: " + question), question);
  assert.equal(sharedDocumentQuery("What about tomorrow?", "User: " + question + "\nUser: Check my hours"), "");
  assert.equal(sharedDocumentQuery("Which files are attached to this Hubstaff task?"), "");
  assert.equal(sharedDocumentQuery("Generate an image of a mountain"), "");
  assert.equal(sharedDocumentQuery("What is on example.com?"), "");
  const lastImage = "User: Tell me what about the document.webp what is that all about";
  assert.equal(sharedDocumentQuery("Can you inspect my website that what is the text that has a class of .home-faq__title", lastImage), "");
  assert.equal(sharedDocumentQuery("What does my website image say?", lastImage), "");
  assert.equal(sharedDocumentQuery("And what is my budget?", lastImage), "");
  assert.equal(sharedDocumentQuery("Summarize budget.xlsx", lastImage), "Summarize budget.xlsx");
  assert.equal(sharedDocumentQuery("Is report.pdf attached to the Hubstaff task?", lastImage), "");
  assert.match(sharedDocumentQuery("What color is its background?", lastImage), /document\.webp/);
});

test("current workspace fixture yields real filenames and no delivery URLs or bytes", async () => {
  const headers = new Headers({ host: "portal.test" });
  const read = async (providedHeaders, clientId, page, filters, options) => {
    assert.equal(providedHeaders, headers);
    assert.equal(clientId, "42");
    assert.equal(page, 0);
    assert.deepEqual(filters, {});
    assert.equal(options.includeJourney, false);
    return { items: docs, hasMore: true };
  };
  const evidence = await loadSharedDocumentEvidence(headers, "42", "Summarize video.jpg", read);
  assert.equal(evidence.available, true);
  assert.equal(evidence.has_more, true);
  assert.deepEqual(evidence.items.map(item => item.filename), ["video.jpg", "scene.webp"]);
  assert.equal(evidence.items[1].description, "Water campaign");
  const envelope = serializeChatWithSharedDocuments({ client_id: "42", payload: {} }, evidence);
  assert.ok(!/private|object_path|viewUrl/.test(envelope));
});

test("transport keeps the original request within the existing signed envelope budget", () => {
  const envelope = { payload: { input: "a".repeat(249_700) } };
  const original = structuredClone(envelope);
  const evidence = { available: true, has_more: false,
    items: docs.map(item => ({ title: item.title, description: "?".repeat(240) })) };
  const body = serializeChatWithSharedDocuments(envelope, evidence);
  assert.ok(Buffer.byteLength(body) <= 250_000);
  assert.equal(JSON.parse(body).shared_documents.has_more, true);
  assert.deepEqual(envelope, original);
});


const testOrigin = "http://127.0.0.1:3149";
const documentId = index => "00000000-0000-4000-8000-" + String(index).padStart(12, "0");
function file(index, title, filename, mimeType, delivery = "storage") {
  const id = documentId(index);
  return {
    id, title, filename, mimeType, delivery, description: "", publishedAt: "2026-11-26T09:00:00Z",
    downloadUrl: "/api/client-documents/" + id + "?mode=download&clientId=42&source=storage&revision=1",
  };
}

test("image questions inspect shared raster previews without fetching PDFs or links", async t => {
  const old = process.env.BETTER_AUTH_URL;
  process.env.BETTER_AUTH_URL = testOrigin;
  t.after(() => { if (old === undefined) delete process.env.BETTER_AUTH_URL; else process.env.BETTER_AUTH_URL = old; });
  const rows = [
    file(1, "Video still", "video.jpg", "image/jpeg"),
    file(2, "Banner", "banner.webp", "image/webp"),
    file(3, "Notes", "notes.pdf", "application/pdf"),
    file(4, "Drive only", "private.pdf", "application/pdf", "link"),
  ];
  const calls = [];
  const deliver = async (request, id) => {
    calls.push(id);
    const item = rows.find(row => row.id === id);
    const format = item.mimeType === "image/jpeg" ? "jpeg" : "webp";
    const data = await sharp({ create: { width: 950, height: 500, channels: 3, background: "#023851" } })
      .toFormat(format).toBuffer();
    return new Response(data, { headers: { "content-type": item.mimeType } });
  };
  const read = async (_, id) => {
    assert.equal(id, "42");
    return { items: rows, hasMore: false };
  };
  const headers = new Headers({ host: "127.0.0.1:3149" });
  const listOnly = await loadSharedDocumentEvidence(headers, "42", "List my shared images", read, { deliver });
  assert.equal(listOnly.inspection_requested, false);
  assert.deepEqual(calls, []);
  const inspected = await loadSharedDocumentEvidence(headers, "42", question + " What is the background?", read, { deliver });
  assert.deepEqual(calls, rows.slice(0, 2).map(row => row.id));
  const media = inspected.items.filter(item => item.inspection);
  assert.equal(media.length, 2);
  for (const item of media) {
    assert.equal(item.inspection.kind, "image");
    const preview = await sharp(Buffer.from(item.inspection.data, "base64")).metadata();
    assert.equal(preview.format, "jpeg");
    assert.equal(preview.width, 640);
  }
});

test("named text inspection checks range, revocation, MIME and current published revision", async t => {
  const old = process.env.BETTER_AUTH_URL;
  process.env.BETTER_AUTH_URL = testOrigin;
  t.after(() => { if (old === undefined) delete process.env.BETTER_AUTH_URL; else process.env.BETTER_AUTH_URL = old; });
  const target = file(1, "Notes", "notes.txt", "text/plain");
  const unrelated = file(2, "Report", "report.pdf", "application/pdf");
  const files = [target, unrelated];
  let withdrawn = false;
  const calls = [];
  const read = async () => ({ items: withdrawn ? [unrelated] : files, hasMore: false });
  const deliver = async (request, id, options) => {
    calls.push(id);
    assert.equal(request.headers.get("range"), "bytes=0-23999");
    assert.equal(options.inspectionLimit, 24_000);
    assert.equal(new URL(request.url).searchParams.get("clientId"), "42");
    return new Response("Synthetic summary evidence", { status: 206, headers: {
      "content-type": "text/plain", "content-range": "bytes 0-25/30000",
    } });
  };
  const headers = new Headers({ host: "127.0.0.1:3149" });
  const prompt = "Summarize notes.txt";
  const first = await loadSharedDocumentEvidence(headers, "42", prompt, read, { deliver });
  assert.deepEqual(calls, [target.id]);
  assert.deepEqual(first.items[0].inspection, { kind: "text", data: "Synthetic summary evidence", partial: true });
  const changed = await loadSharedDocumentEvidence(headers, "42", prompt, read, {
    deliver: (...args) => { withdrawn = true; return deliver(...args); },
  });
  assert.equal(changed.items.find(item => item.filename === "notes.txt")?.inspection, undefined);
  const foreign = await loadSharedDocumentEvidence(headers, "42", "Summarize foreign.txt", read, { deliver });
  assert.ok(foreign.items.every(item => !item.inspection));
});

test("office content stays bounded and uses the existing client delivery arguments", async t => {
  const old = process.env.BETTER_AUTH_URL;
  process.env.BETTER_AUTH_URL = testOrigin;
  t.after(() => { if (old === undefined) delete process.env.BETTER_AUTH_URL; else process.env.BETTER_AUTH_URL = old; });
  const mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const row = file(1, "Report", "report.docx", mime);
  const list = async () => ({ items: [row] });
  const args = [new Headers(), "42", "Summarize report.docx", list];
  const good = await loadSharedDocumentEvidence(...args, { deliver: async (_, id, options) => {
    assert.equal(id, row.id);
    assert.equal(options.inspectionLimit, 750_000);
    return new Response(new Uint8Array([80, 75, 3, 4]), { headers: { "content-type": mime } });
  } });
  assert.equal(good.items[0].inspection.kind, "file");
  assert.equal(good.items[0].inspection.extension, "docx");
  const large = await loadSharedDocumentEvidence(...args, { deliver: async () => new Response(new Uint8Array(750_001), {
    headers: { "content-type": mime, "content-length": "750001" },
  }) });
  assert.equal(large.items[0].inspection, null);
  const wrongMime = await loadSharedDocumentEvidence(...args, { deliver: async () => new Response("other bytes", {
    headers: { "content-type": "text/plain" },
  }) });
  assert.equal(wrongMime.items[0].inspection, null);
});


test("completed previews survive the storage deadline while publication is rechecked", async t => {
  const old = process.env.BETTER_AUTH_URL;
  process.env.BETTER_AUTH_URL = testOrigin;
  t.after(() => { if (old === undefined) delete process.env.BETTER_AUTH_URL; else process.env.BETTER_AUTH_URL = old; });
  const deadline = new AbortController();
  t.mock.method(AbortSignal, "timeout", () => deadline.signal);
  const published = file(1, "Example", "example.txt", "text/plain");
  let reads = 0;
  const list = async () => {
    if (++reads === 2) deadline.abort();
    return { items: [published], hasMore: false };
  };
  const deliver = async () => new Response("Fixture document", { headers: { "content-type": "text/plain" } });
  const evidence = await loadSharedDocumentEvidence(new Headers(), "42", "Describe example.txt", list, { deliver });
  assert.equal(reads, 2);
  assert.equal(deadline.signal.aborted, true);
  assert.equal(evidence.items[0].inspection?.data, "Fixture document");
});

test("cancelling the actual client request during the publication check drops previews", async t => {
  const old = process.env.BETTER_AUTH_URL;
  process.env.BETTER_AUTH_URL = testOrigin;
  t.after(() => { if (old === undefined) delete process.env.BETTER_AUTH_URL; else process.env.BETTER_AUTH_URL = old; });
  const userRequest = new AbortController();
  const published = file(1, "Example", "example.txt", "text/plain");
  let reads = 0;
  const list = async () => {
    if (++reads === 2) userRequest.abort();
    return { items: [published], hasMore: false };
  };
  const deliver = async () => new Response("Fixture document", { headers: { "content-type": "text/plain" } });
  const evidence = await loadSharedDocumentEvidence(new Headers(), "42", "Describe example.txt", list, {
    deliver, signal: userRequest.signal,
  });
  assert.equal(reads, 2);
  assert.equal(evidence.items[0].inspection, undefined);
});
