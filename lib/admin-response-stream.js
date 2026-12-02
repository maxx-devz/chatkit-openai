import { redactSensitiveText } from "./sensitive-text.js";

function responseError(code) {
  return Object.assign(new Error("OpenAI response failed"), { code });
}

// Stream failures can arrive after HTTP 200. A closed connection alone does
// not prove successful completion, even if some text has already arrived.
export async function consumeAdminResponse(events, { onDelta, onUsage, knownSecrets = [], allowToolCalls = false }) {
  let completed = false;
  let hasText = false;
  let candidate = "";
  let output = [];
  const calls = new Map();
  for await (const event of events) {
    if (event.response?.usage) onUsage(event.response.usage);
    if (event.type === "error") throw responseError(event.code || event.error?.code);
    if (event.type === "response.failed") throw responseError(event.response?.error?.code);
    if (event.type === "response.incomplete") {
      throw responseError(event.response?.incomplete_details?.reason === "max_output_tokens" ? "output_limit" : "response_incomplete");
    }
    if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
      hasText ||= Boolean(event.delta.trim());
      candidate += event.delta;
      if (candidate.length > 100_000) throw responseError("output_limit");
    }
    if (event.type === "response.output_item.done" && event.item?.type === "function_call") calls.set(event.item.call_id, event.item);
    if (event.type === "response.completed") {
      completed = true;
      output = Array.isArray(event.response?.output) ? event.response.output : [...calls.values()];
      for (const item of output) if (item.type === "function_call") calls.set(item.call_id, item);
    }
  }
  if (!completed || (!hasText && !(allowToolCalls && calls.size))) throw responseError("response_incomplete");
  if (hasText) await onDelta(redactSensitiveText(candidate, knownSecrets));
  return { output, toolCalls: [...calls.values()] };
}
