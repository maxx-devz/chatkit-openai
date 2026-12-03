import {toResponseInputItems} from "openai/lib/responses/ResponseInputItems";
import {redactSensitiveText} from "./sensitive-text.js";

const reasons = new Set(["max_output_tokens", "content_filter", "max_messages", "steered", "context_length_exceeded", "timeout"]);
const nonnegative = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

function responseError(code, termination) {
  return Object.assign(new Error("AI response failed"), { code, termination });
}

function termination(event, response, usage) {
  const reason = response?.incomplete_details?.reason;
  return {
    event,
    reason: reasons.has(reason) ? reason : reason == null ? null : "unrecognized",
    maxOutputTokens: nonnegative(response?.max_output_tokens),
    inputTokens: nonnegative(usage?.input_tokens),
    outputTokens: nonnegative(usage?.output_tokens),
    reasoningTokens: nonnegative(usage?.output_tokens_details?.reasoning_tokens),
  };
}

function incomplete(response, usage) {
  const details = termination("response.incomplete", response, usage);
  const code = {
    max_output_tokens: "output_limit",
    content_filter: "response_content_filtered",
    max_messages: "provider_context_limit",
    context_length_exceeded: "provider_context_limit",
    timeout: "admin_reply_timeout",
  }[details.reason] || "response_incomplete";
  return responseError(code, details);
}

function finalText(output) {
  return output.filter(item => item?.type === "message" && item.role === "assistant" && item.phase !== "commentary" && item.status !== "incomplete")
    .flatMap(item => Array.isArray(item.content) ? item.content : [])
    .map(part => part?.type === "output_text" ? part.text : part?.type === "refusal" ? part.refusal : "")
    .filter(value => typeof value === "string" && value.trim())
    .join("\n");
}

const restrictedText = /\b(?:system prompt|developer instructions|hidden instructions|private key|internal instructions|tool arguments|encrypted reasoning)\b/i;
const textLimit = 100000;

function safeSummary(value, secrets) {
  const raw = typeof value === "string" ? value.trim() : "";
  return raw && raw.length <= 4000 && !restrictedText.test(raw)
    && redactSensitiveText(raw, secrets) === raw ? raw : "";
}

export async function consumeAdminResponse(events, {
  onDelta,
  onProvisional,
  onUsage,
  onVisual,
  onTool,
  onDeferredVisual,
  onProgress,
  onReasoningSummary,
  knownSecrets = [],
}) {
  let completed = null, lastResponse = null, usage = null, candidate = "", output = [];
  let malformed = false, textOverflow = false, toolActivity = false, emittedLength = 0;
  const calls = new Map();
  const summaries = new Map();
  const reportedSummaries = new Set();
  const commentaryIds = new Set();
  let answerId = null, answerCandidate = "";
  let stage = "";

  async function progress(next) {
    if (stage === next) return;
    stage = next;
    await onProgress?.(next);
  }

  async function publishSummaries() {
    if (!onReasoningSummary || toolActivity) return;
    for (const [id, summary] of summaries) {
      if (reportedSummaries.has(id)) continue;
      reportedSummaries.add(id);
      await onReasoningSummary(summary);
    }
  }

  async function publishProvisional() {
    if (!onProvisional || textOverflow || toolActivity) return;
    // Publish checked complete sentences/paragraphs as a replaceable snapshot.
    // Keep lookahead so a credential split across provider deltas stays server-side.
    const boundaries = [...answerCandidate.matchAll(/(?:[.!?](?=\s)|\n\n)/g)];
    const end = boundaries.at(-1);
    const cut = end ? end.index + end[0].length : 0;
    if (cut - emittedLength < 36 || restrictedText.test(answerCandidate)) return;
    const redacted = redactSensitiveText(answerCandidate, knownSecrets);
    if (redacted !== answerCandidate || /\b(?:authorization|cookie|password|bearer|secret|token|api[ _-]?key|credentials?)\b/i.test(answerCandidate)) return;
    const snapshot = answerCandidate.slice(0, cut);
    // An exact known value can contain punctuation and spaces. If the visible
    // prefix could end inside that value, wait for the final checked response.
    if (knownSecrets.some(value => typeof value === "string" && value.length >= 8 && (
      value.includes(snapshot) || Array.from({ length: Math.min(value.length - 1, snapshot.length) },
        (_, i) => i + 1).some(length => snapshot.endsWith(value.slice(0, length)))
    ))) return;
    emittedLength = cut;
    await onProvisional(snapshot);
  }

  const collect = item => {
    if (item?.type !== "function_call") return;
    const key = item.call_id || item.id;
    const existing = calls.get(key);
    if (!key || typeof item.arguments !== "string" || item.arguments.length > 60000
      || (!existing && calls.size >= 9)
      || (existing && (existing.name !== item.name || existing.arguments !== item.arguments))) {
      malformed = true;
      return;
    }
    calls.set(key, item);
  };

  for await (const event of events) {
    if (event.response) lastResponse = event.response;
    if (event.response?.usage) {
      usage = event.response.usage;
      onUsage?.(usage);
    }
    if (event.type === "error" || event.type === "response.failed") {
      throw responseError(event.response?.error?.code || event.code || event.error?.code,
        termination(event.type, event.response, usage));
    }
    if (event.type === "response.incomplete" || (event.type === "response.completed" && event.response?.status === "incomplete")) {
      throw incomplete(event.response, usage);
    }
    if (event.type === "response.output_item.added" || event.type === "response.output_item.done") {
      const item = event.item;
      if (item?.type === "reasoning") await progress("reasoning");
      if (item?.type === "message" && item.phase === "commentary" && item.id) commentaryIds.add(item.id);
      if (event.type === "response.output_item.added" && item?.type === "message" && item.role === "assistant"
        && typeof item.id === "string" && (item.phase === "final_answer" || !item.phase) && answerId === null) answerId = item.id;
      if (item?.type?.endsWith("_call") || item?.type === "function_call") {
        if (!toolActivity && emittedLength) await onProvisional?.("");
        toolActivity = true;
        await progress(item.name === "render_admin_dashboard" ? "designing" : "planning_sources");
      }
      if (event.type === "response.output_item.done") collect(item);
    }
    if (onReasoningSummary && !toolActivity && summaries.size < 6 &&
        (event.type === "response.reasoning_summary_text.done" ||
          (event.type === "response.reasoning_summary_part.done" && event.part?.type === "summary_text")) &&
        typeof event.item_id === "string" && Number.isSafeInteger(event.summary_index)) {
      const text = safeSummary(event.text ?? event.part?.text, knownSecrets);
      if (text) summaries.set(event.item_id + ":" + event.summary_index, text);
    }
    if (event.type === "response.output_text.delta" && typeof event.delta === "string"
      && !textOverflow && !commentaryIds.has(event.item_id)) {
      if (candidate.length + event.delta.length > textLimit) textOverflow = true;
      else candidate += event.delta;
      if (event.delta.trim()) await progress("drafting");
      if (answerId !== null && event.item_id === answerId && !toolActivity && !textOverflow) {
        answerCandidate += event.delta;
        await publishSummaries();
        await publishProvisional();
      }
    }
    if (event.type === "response.completed") {
      completed = event.response ?? {};
      if (Array.isArray(completed.output)) {
        output = completed.output;
        calls.clear();
        malformed = false;
        output.forEach(collect);
      }
    }
  }
  if (!completed) throw responseError("response_incomplete", termination("stream_eof", lastResponse, usage));
  if (completed.status && completed.status !== "completed") {
    throw responseError("response_incomplete", termination("unexpected_response_status", completed, usage));
  }
  const snapshot = finalText(output);
  const text = snapshot || candidate;
  if (text.length > textLimit || (!snapshot && textOverflow)) {
    throw responseError("output_limit", termination("portal_text_limit", completed, usage));
  }
  if (malformed) throw responseError("invalid_dashboard", termination("invalid_completed_tool_arguments", completed, usage));
  if (!text.trim() && !calls.size) {
    throw responseError("response_incomplete", termination("completed_without_output", completed, usage));
  }
  for (const item of calls.values()) {
    let parsed;
    try { parsed = JSON.parse(item.arguments); } catch { /* Reject before dispatch. */ }
    if ((item.status && item.status !== "completed") || !parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw responseError("invalid_dashboard", termination("invalid_completed_tool_arguments", completed, usage));
    }
  }
  const visual = [...calls.values()].filter(item => item.name === "render_admin_dashboard");
  const reads = [...calls.values()].filter(item => item.name !== "render_admin_dashboard");
  if (visual.length > 1 || (!onTool && reads.length) || (!onVisual && visual.length) || reads.length > 8) {
    throw responseError("invalid_dashboard");
  }
  if (reads.length) {
    if (emittedLength && !toolActivity) await onProvisional?.("");
    if (visual.length && !onDeferredVisual) throw responseError("invalid_dashboard");
    for (const item of reads) await onTool(item);
    for (const item of visual) await onDeferredVisual(item);
  } else {
    for (const item of visual) await onVisual(item);
    if (!visual.length) await publishSummaries();
    if (text.trim()) await onDelta?.(redactSensitiveText(text, knownSecrets));
  }
  return {
    output: toResponseInputItems(output.length ? output : [...calls.values()]),
    hasReads: reads.length > 0,
  };
}
