import { createHmac, timingSafeEqual } from "node:crypto";

const PURPOSE = "aoc-source-read-v1\n";

export function signPortalSourceRead(body, secret, timestamp = Math.floor(Date.now() / 1000)) {
  if (typeof secret !== "string" || secret.length < 32) throw new Error("Backend secret is not configured.");
  const date = String(timestamp);
  return {
    "x-aoc-tool-timestamp": date,
    "x-aoc-tool-signature": createHmac("sha256", secret).update(PURPOSE + date + "\n").update(body).digest("hex"),
  };
}

export function verifyPortalSourceRead(body, headers, secret, now = Date.now()) {
  const timestamp = headers.get("x-aoc-tool-timestamp") || "";
  const signature = headers.get("x-aoc-tool-signature") || "";
  if (typeof secret !== "string" || secret.length < 32 || !/^\d{1,12}$/.test(timestamp)
      || !/^[a-f0-9]{64}$/.test(signature) || Math.abs(now / 1000 - Number(timestamp)) > 60) return false;
  const expected = signPortalSourceRead(body, secret, Number(timestamp))["x-aoc-tool-signature"];
  return timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(signature, "hex"));
}

export function portalSourceCommand(input) {
  const fail = () => { throw Object.assign(new Error("Use a supported client source read."), { status: 400 }); };
  if (!input || typeof input !== "object" || Array.isArray(input)) fail();
  const allowed = new Set(["clientId", "userId", "threadId", "operation", "query", "path", "offset"]);
  if (Object.keys(input).some(key => !allowed.has(key))) fail();
  const id = value => typeof value === "string" && /^[1-9]\d{0,14}$/.test(value) && Number.isSafeInteger(Number(value));
  if (!id(input.clientId) || !id(input.userId) || typeof input.threadId !== "string"
      || !/^thr_[a-f0-9]{32}$/.test(input.threadId)) fail();
  if (!["documents", "document", "website", "knowledge"].includes(input.operation)) fail();
  for (const field of ["query", "path"]) {
    if (input[field] != null && (typeof input[field] !== "string" || input[field].length > 600
        || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(input[field]))) fail();
  }
  const offset = input.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > (input.operation === "document" ? 2_000_000 : 10_000)) fail();
  if (input.operation === "document" && (!input.query || input.query.length > 180
      || !["library", "upload", "storage"].includes(input.path))) fail();
  return { ...input, query: input.query || "", path: input.path || "", offset };
}
