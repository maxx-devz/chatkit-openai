import {toResponseInputItems} from "openai/lib/responses/ResponseInputItems";
import {redactSensitiveText} from "./sensitive-text.js";

function responseError(code) {
  return Object.assign(new Error("AI response failed"), {code});
}

export async function consumeAdminResponse(events, {
  onDelta, onUsage, onVisual, onTool, onDeferredVisual, knownSecrets = [],
}) {
  let completed = false, hasText = false, candidate = "", output = [];
  const calls = new Map();
  const collect = item => {
    if (item?.type !== "function_call") return;
    if (typeof item.arguments !== "string" || item.arguments.length > 60000) {
      throw responseError("invalid_dashboard");
    }
    // Equal arguments under distinct IDs still require distinct tool results.
    const key = item.call_id || item.id;
    if (!key) throw responseError("invalid_dashboard");
    const existing = calls.get(key);
    if (existing && (existing.name !== item.name || existing.arguments !== item.arguments)) {
      throw responseError("invalid_dashboard");
    }
    calls.set(key, item);
  };

  for await (const event of events) {
    if (event.response?.usage) onUsage?.(event.response.usage);
    if (event.type === "error") throw responseError(event.code || event.error?.code);
    if (event.type === "response.failed") throw responseError(event.response?.error?.code);
    if (event.type === "response.incomplete") {
      throw responseError(event.response?.incomplete_details?.reason === "max_output_tokens"
        ? "output_limit" : "response_incomplete");
    }
    if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
      hasText ||= Boolean(event.delta.trim());
      candidate += event.delta;
      if (candidate.length > 100000) throw responseError("output_limit");
    }
    if (event.type === "response.output_item.done") collect(event.item);
    if (event.type === "response.completed") {
      completed = true;
      if (Array.isArray(event.response?.output)) {
        output = event.response.output;
        // The completed snapshot is authoritative; provider stream item IDs
        // can differ from its final IDs. Argument-based deduplication is unsafe.
        calls.clear();
        output.forEach(collect);
      }
    }
  }
  if (!completed || (!hasText && !calls.size)) throw responseError("response_incomplete");
  const visual = [...calls.values()].filter(item => item.name === "render_admin_dashboard");
  const reads = [...calls.values()].filter(item => item.name !== "render_admin_dashboard");
  if (visual.length > 1 || (!onTool && reads.length) || (!onVisual && visual.length) || reads.length > 8) {
    throw responseError("invalid_dashboard");
  }
  if (reads.length) {
    if (visual.length && !onDeferredVisual) throw responseError("invalid_dashboard");
    for (const item of reads) await onTool(item);
    // Defer a simultaneous preview until it can use the returned evidence.
    for (const item of visual) await onDeferredVisual(item);
  } else {
    for (const item of visual) await onVisual(item);
    if (hasText) await onDelta?.(redactSensitiveText(candidate, knownSecrets));
  }
  return {
    output: toResponseInputItems(output.length ? output : [...calls.values()]),
    hasReads: reads.length > 0,
  };
}
