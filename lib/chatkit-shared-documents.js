import "server-only";
import sharp from "sharp";
import { clientDocumentList, deliverClientDocument } from "./document-delivery.js";
import { documentPreviewKind } from "./document-preview-policy.js";
import { websiteQuestion } from "./chatkit-website.js";

const MAX_DOCUMENTS = 25;
const MAX_METADATA_ENVELOPE_BYTES = 250_000;
const MAX_INSPECTION_ENVELOPE_BYTES = 1_500_000;
const MAX_INSPECTED_FILES = 3;
const MAX_DOCUMENT_BYTES = 750_000;
const MAX_IMAGE_BYTES = 8_000_000;
const MAX_TEXT_BYTES = 24_000;
const FILE_EXTENSIONS = new Map([
  ["application/pdf", "pdf"],
  ["application/msword", "doc"],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"],
  ["application/vnd.ms-excel", "xls"],
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"],
  ["application/vnd.ms-powerpoint", "ppt"],
  ["application/vnd.openxmlformats-officedocument.presentationml.presentation", "pptx"],
  ["application/rtf", "rtf"],
  ["application/vnd.oasis.opendocument.text", "odt"],
]);
const SHARED_DOCUMENT_TOPIC = /\b(?:shared|published|approved)\s+(?:(?:client|portal)\s+)?(?:library|documents?|docs?|files?|images?|photos?|pictures?)\b|\b(?:document library|documents page|(?:documents?|files?)\s+(?:shared|published)\s+(?:with|to)\s+(?:me|us))\b/i;
const DOCUMENT_TOPIC = /\b(?:documents?|docs?|files?|library|reports?|pdfs?|images?|photos?|pictures?|screenshots?)\b/i;
const DOCUMENT_FILENAME = /\b[\w-]+\.(?:pdf|png|jpe?g|webp|gif|docx?|xlsx?|csv|pptx?|txt|json|html|css|js|py|php|liquid|md|odt|rtf|tsv)\b/i;
const PROJECT_TOPIC = /\b(?:hubstaff|tasks?|project status|budget|hours (?:used|left|remaining|tracked)|composer|chat attachments?)\b/i;
const FOLLOW_UP = /\b(?:it|its|them|ones|same)\b|\b(?:what (?:about|is|was|does) that|that one|those files)\b|^\s*(?:and|also|what about)\b/i;
const GENERATION_TOPIC = /^\s*(?:please\s+)?(?:generate|create|make|draft|write|draw|produce)\b/i;

function documentQuestion(text) {
  if (SHARED_DOCUMENT_TOPIC.test(text)) return true;
  if (websiteQuestion(text) || GENERATION_TOPIC.test(text)) return false;
  return !PROJECT_TOPIC.test(text.replace(NAMED_FILE, " ")) && (DOCUMENT_FILENAME.test(text) || DOCUMENT_TOPIC.test(text));
}

export function sharedDocumentFollowUp(text) {
  return !websiteQuestion(text) && !PROJECT_TOPIC.test(text) && !GENERATION_TOPIC.test(text) && FOLLOW_UP.test(text);
}

export function sharedDocumentQuery(text, conversation = "") {
  if (documentQuestion(text)) return text;
  if (text && !sharedDocumentFollowUp(text)) return "";
  const previous = conversation.split("\n").filter(line => line.startsWith("User: ")).at(-1)?.slice(6) || "";
  return documentQuestion(previous) ? [text, previous].filter(Boolean).join("\n") : "";
}

const INSPECTION_QUERY = /\b(?:inspect|analys[ez]|analy[sz]e|summari[sz]\w*|summary|describ\w*|read|what.{0,75}(?:show|look like|about|says?|inside)|inside|contents?|contains?|showing|depict\w*|background|appear\w*|which (?:image|photo|picture|file|document) (?:has|shows|mentions)|compare|extract|explain)\b/i;
const VISUAL_QUERY = /\b(?:background|image|photo|picture|what.{0,45}look like|visually|depict\w*|shows?|colors?|colours?|pictured|screenshot)\b/i;
const NAMED_FILE = new RegExp(DOCUMENT_FILENAME.source, "gi");
const NATIVE_DRIVE = /^application\/vnd\.google-apps\.(?:document|spreadsheet|presentation)$/;

function nameScore(query, filename, title) {
  const text = query.toLowerCase();
  const names = [filename, title].filter(Boolean).map(value => value.toLowerCase());
  let score = 0;
  for (const name of new Set(names)) {
    if (name.length >= 3 && text.includes(name)) score += 10;
    for (const word of new Set(name.match(/[\p{L}\p{N}]{4,}/gu) || [])) {
      if (text.includes(word)) score++;
    }
  }
  return score;
}

function inspectionFormat(item) {
  if (item.delivery === "link") return null;
  const mime = item.mimeType || "";
  if (documentPreviewKind(mime) === "image") return { kind: "image", mime };
  if (mime.startsWith("text/")) return { kind: "text", mime };
  const fileMime = NATIVE_DRIVE.test(mime) ? "application/pdf" : mime;
  const extension = FILE_EXTENSIONS.get(fileMime);
  return extension ? { kind: "file", mime: fileMime, extension } : null;
}

async function readContent(response, limit, allowPartial) {
  const size = Number(response.headers.get("content-length"));
  if (size > limit && !allowPartial) {
    await response.body?.cancel();
    return null;
  }
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let received = 0;
  let partial = size > limit || response.status === 206;
  const range = /^bytes \d+-(\d+)\/(\d+)$/.exec(response.headers.get("content-range") || "");
  if (range) partial = Number(range[1]) + 1 < Number(range[2]);
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      const remaining = limit - received;
      if (part.value.byteLength > remaining) {
        if (!allowPartial) return null;
        chunks.push(part.value.subarray(0, remaining));
        received += remaining;
        partial = true;
        break;
      }
      chunks.push(part.value);
      received += part.value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (!received || (!partial && size && size !== received)) return null;
  return { bytes: Buffer.concat(chunks, received), partial };
}

async function inspectDocument(item, format, headers, signal, deliver) {
  const origin = new URL(process.env.BETTER_AUTH_URL).origin;
  const url = new URL(item.downloadUrl, origin);
  if (url.origin !== origin || url.pathname !== "/api/client-documents/" + item.id) return null;
  const sizeLimit = format.kind === "text" ? MAX_TEXT_BYTES
    : format.kind === "image" ? MAX_IMAGE_BYTES : MAX_DOCUMENT_BYTES;
  const requestHeaders = new Headers(headers);
  requestHeaders.delete("range");
  if (format.kind === "text") requestHeaders.set("range", "bytes=0-" + (sizeLimit - 1));
  const request = new Request(url, { headers: requestHeaders, signal });
  const response = await deliver(request, item.id, { inspectionLimit: sizeLimit });
  if (!response.ok || response.headers.get("content-type") !== format.mime) {
    await response.body?.cancel();
    return null;
  }
  const data = await readContent(response, sizeLimit, format.kind === "text");
  if (!data || signal.aborted) return null;
  if (format.kind === "text") {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(data.bytes, { stream: data.partial });
    if (!text.trim()) return null;
    return { kind: "text", data: text.slice(0, 16_000), partial: data.partial || text.length > 16_000 };
  }
  if (format.kind === "image") {
    const preview = await sharp(data.bytes, { limitInputPixels: 40_000_000, animated: false, failOn: "warning" })
      .timeout({ seconds: 4 }).autoOrient()
      .resize(640, 640, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 72 }).toBuffer();
    if (signal.aborted) return null;
    return { kind: "image", data: preview.toString("base64"), partial: true };
  }
  if (format.extension === "pdf" && data.bytes.subarray(0, 5).toString("ascii") !== "%PDF-") return null;
  return {
    kind: "file",
    data: data.bytes.toString("base64"),
    mime_type: format.mime,
    extension: format.extension,
    partial: false,
  };
}

export async function loadSharedDocumentEvidence(headers, clientId, query, list = clientDocumentList, options = {}) {
  const catalog = await list(headers, clientId, 0, {}, { includeJourney: false });
  const targets = [...query.matchAll(NAMED_FILE)].map(match => match[0].toLowerCase());
  const inspectionRequested = INSPECTION_QUERY.test(query)
    && (targets.length > 0 || !/\b(?:what|which|how many)\s+(?:shared\s+)?files\s+(?:can i read|are (?:shared|published|available))\b/i.test(query));
  const visual = VISUAL_QUERY.test(query);
  const matchesTarget = item => !targets.length || targets.some(name => [item.filename, item.title].some(value => {
    const normalized = value?.toLowerCase();
    return normalized === name || normalized?.endsWith(" " + name);
  }));
  const candidates = catalog.items.map(item => ({
    item,
    format: inspectionRequested ? inspectionFormat(item) : null,
    score: nameScore(query, item.filename, item.title),
    matchesName: matchesTarget(item),
    metadata: {
      title: item.title.slice(0, 180),
      filename: item.filename?.slice(0, 200) || null,
      description: item.description.slice(0, 240),
      mime_type: item.mimeType,
      published_at: new Date(item.publishedAt).toISOString(),
    },
  })).sort((a, b) => b.score - a.score);
  const visible = candidates.slice(0, MAX_DOCUMENTS);
  let supported = visible.filter(candidate => candidate.format && candidate.matchesName);
  if (!targets.length) {
    const named = visible.filter(candidate => candidate.score >= 10);
    if (named.length) supported = named.filter(candidate => candidate.format);
    else if (visual && supported.some(candidate => candidate.format.kind === "image")) {
      supported = supported.filter(candidate => candidate.format.kind === "image");
    }
  }
  const selected = supported.slice(0, MAX_INSPECTED_FILES);
  if (selected.length) {
    const started = performance.now();
    const timeout = AbortSignal.timeout(20_000);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const outcomes = await Promise.all(selected.map(async ({ item, format, metadata }) => {
      try {
        metadata.inspection = await inspectDocument(item, format, headers, signal, options.deliver || deliverClientDocument);
        return metadata.inspection ? "read" : timeout.aborted ? "read_timeout" : "unsupported_content";
      } catch (error) {
        metadata.inspection = null;
        if (timeout.aborted) return "read_timeout";
        const code = error?.publicDetails?.code;
        return typeof code === "string" && /^[a-z][a-z0-9_]{1,48}$/.test(code) ? code : "preview_failed";
      }
    }));
    if (selected.some(({ metadata }) => metadata.inspection)) {
      // The read deadline limits Storage I/O. The completed previews still
      // need fresh publication checks, even if that timer fires afterward.
      const current = await list(headers, clientId, 0, {}, { includeJourney: false });
      const scopes = new Map(current.items.map(item => [item.id, item.downloadUrl]));
      selected.forEach(({ item, metadata }, index) => {
        if (!metadata.inspection) return;
        if (options.signal?.aborted || scopes.get(item.id) !== item.downloadUrl) {
          delete metadata.inspection;
          outcomes[index] = options.signal?.aborted ? "request_cancelled" : "publication_changed";
        }
      });
    }
    const attached = outcomes.filter(outcome => outcome === "read").length;
    if (attached !== selected.length && !options.signal?.aborted) {
      console.warn("ChatKit shared document preview results", {
        selected: selected.length, attached, outcomes, elapsedMs: Math.round(performance.now() - started),
      });
    }
  }
  return {
    available: true,
    has_more: catalog.hasMore || candidates.length > MAX_DOCUMENTS,
    inspection_requested: inspectionRequested,
    items: visible.map(candidate => candidate.metadata),
  };
}

export function serializeChatWithSharedDocuments(envelope, evidence) {
  const original = JSON.stringify(envelope);
  if (!evidence || Buffer.byteLength(original) > MAX_METADATA_ENVELOPE_BYTES) return original;
  let items = evidence.items;
  const serialize = () => JSON.stringify({
    ...envelope,
    shared_documents: { ...evidence, items, has_more: evidence.has_more || items.length < evidence.items.length },
  });
  let body = serialize();
  if (Buffer.byteLength(body) <= (items.some(item => item.inspection)
    ? MAX_INSPECTION_ENVELOPE_BYTES : MAX_METADATA_ENVELOPE_BYTES)) return body;

  items = items.map(item => ({ ...item }));
  for (const item of [...items].reverse()) {
    if (!item.inspection) continue;
    delete item.inspection;
    body = serialize();
    if (Buffer.byteLength(body) <= (items.some(item => item.inspection)
      ? MAX_INSPECTION_ENVELOPE_BYTES : MAX_METADATA_ENVELOPE_BYTES)) return body;
  }
  while (Buffer.byteLength(body) > MAX_METADATA_ENVELOPE_BYTES && items.length) {
    items = items.slice(0, Math.floor(items.length / 2));
    body = serialize();
  }
  return Buffer.byteLength(body) <= MAX_METADATA_ENVELOPE_BYTES ? body : original;
}
