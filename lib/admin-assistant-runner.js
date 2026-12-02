import { toResponseInputItems } from "openai/lib/responses/ResponseInputItems";
import { consumeAdminResponse } from "./admin-response-stream.js";

const maxLookupRounds = 2;

function failure(code) { return Object.assign(new Error("The authorized admin lookup could not be completed."), { code }); }

function addUsage(total, usage) {
  if (!["input_tokens", "output_tokens", "total_tokens"].every(key => Number.isSafeInteger(usage?.[key]) && usage[key] >= 0)) return null;
  return {
    input_tokens: (total?.input_tokens || 0) + usage.input_tokens,
    output_tokens: (total?.output_tokens || 0) + usage.output_tokens,
    total_tokens: (total?.total_tokens || 0) + usage.total_tokens,
    input_tokens_details: { cached_tokens: (total?.input_tokens_details?.cached_tokens || 0) + (usage.input_tokens_details?.cached_tokens || 0) },
    output_tokens_details: { reasoning_tokens: (total?.output_tokens_details?.reasoning_tokens || 0) + (usage.output_tokens_details?.reasoning_tokens || 0) },
  };
}

// One reply, at most two authorized lookup rounds. Never execute model SQL or
// follow model-supplied URLs. Every lookup is reauthorized by readRecords.
export async function runAdminReadTools({ result, input, requestNext, readRecords, onDelta, onUsage, onStatus, knownSecrets }) {
  const history = [...input];
  let total = null, completeUsage = true;
  for (let round = 0; round <= maxLookupRounds; round++) {
    let usage = null, parsed;
    try {
      parsed = await consumeAdminResponse(result.data, {
        onDelta, onUsage: value => { usage = value; }, knownSecrets, allowToolCalls: true,
      });
    } finally {
      const sum = addUsage(total, usage);
      if (!sum) completeUsage = false;
      else total = sum;
      onUsage(completeUsage ? total : null);
    }
    if (!parsed.toolCalls.length) return result;
    if (round === maxLookupRounds || parsed.toolCalls.length > 2 || !readRecords) throw failure("admin_lookup_limit");
    history.push(...toResponseInputItems(parsed.output));
    for (const call of parsed.toolCalls) {
      if (call.name !== "read_admin_portal_records" || typeof call.call_id !== "string") throw failure("unsupported_admin_tool");
      let args;
      try { args = JSON.parse(call.arguments); } catch { throw failure("invalid_admin_lookup"); }
      onStatus?.("Reading current authorized portal records…");
      const records = await readRecords(args);
      history.push({ type: "function_call_output", call_id: call.call_id, output: JSON.stringify(records) });
    }
    result = await requestNext(history, { final: round + 1 === maxLookupRounds });
  }
  throw failure("admin_lookup_limit");
}
