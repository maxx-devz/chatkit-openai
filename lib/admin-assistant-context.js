import {validOutput} from "./assistant-output-format.js";
import {redactSensitiveText} from "./sensitive-text.js";

const string = (value, max) => typeof value === "string" ? value.slice(0, max) : "";
const commandFields = {
  operation: 30, clientSlug: 50, scope: 20, projectOperation: 30,
  taskId: 20, start: 10, stop: 10, query: 160, path: 300,
};
const documentId = /^(?:lib_[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[1-9]\d{0,14})$/i;

export function adminOutputContext({query = "", clientSlug = "", reads = []} = {}, secrets = []) {
  return {
    version: 1,
    query: redactSensitiveText(string(query, 1000), secrets),
    selectedClient: string(clientSlug, 50),
    sourceReads: (Array.isArray(reads) ? reads : []).filter(entry => entry && typeof entry === "object" && !Array.isArray(entry)).slice(-8).map(entry => {
      const command = entry.command || entry;
      const result = {};
      for (const [key, max] of Object.entries(commandFields)) {
        if (command && typeof command[key] === "string" && command[key]) {
          const text = string(command[key], max);
          const safeId = key === "query" && command.operation === "document" && documentId.test(text)
            && !secrets.some(secret=>typeof secret === "string" && secret.length >= 8 && text.includes(secret));
          result[key] = safeId ? text : redactSensitiveText(text, secrets);
        }
      }
      for (const key of ["includePeople", "includeBudget"]) {
        if (typeof command[key] === "boolean") result[key] = command[key];
      }
      if (Number.isSafeInteger(command.offset) && command.offset >= 0) result.offset = command.offset;
      if (typeof entry.available === "boolean") result.available = entry.available;
      if (typeof entry.partial === "boolean") result.partial = entry.partial;
      return result;
    }),
  };
}

// Replayed browser history is context, never authority for a new source read.
// Keep provenance and a bounded data snapshot so follow-ups do not need to
// repeat the original source, dates, sample figures or chart choice.
export function adminOutputReference(output) {
  if (!validOutput(output)) return "";
  const context = output.context?.version === 1
    ? adminOutputContext({query: output.context.query, clientSlug: output.context.selectedClient,
      reads: Array.isArray(output.context.sourceReads) ? output.context.sourceReads : []})
    : null;
  const saved = {
    id: output.id,
    title: output.title,
    kind: output.kind,
    createdAt: output.createdAt,
    location: "generated_files_sidebar",
    saved: true,
    status: output.needsData ? "needs_data" : output.reportStatus === "partial" ? "partial" : "ready",
    context,
  };
  if (output.kind === "report") {
    saved.report = {
      summary: output.content.summary.slice(0, 1200),
      metrics: output.content.metrics,
      charts: output.content.charts,
      table: output.content.table,
      sections: output.content.sections,
      notes: output.content.notes,
    };
    if(typeof output.content.layoutHtml==="string"&&output.content.layoutHtml){
      saved.presentation="custom_html_css";
      saved.note="Use read_saved_output to retrieve the original custom HTML/CSS layout and its complete report data before revising it.";
    }
    // Remove complete collections instead of silently truncating a numeric
    // series. The retained source commands let the model reread missing data.
    for (const key of ["sections", "table", "charts", "notes", "metrics"]) {
      if (JSON.stringify(saved).length <= 7000) break;
      saved.report[key] = key === "table" ? null : [];
      saved.snapshotPartial = true;
    }
  } else if (output.content.html.length <= 5000) {
    saved.html = output.content.html;
  } else {
    saved.snapshotPartial = true;
    saved.note = "Original HTML is too large for the inline history snapshot. Use read_saved_output with this ID to retrieve the available original in pages before revising it.";
  }
  if (JSON.stringify(saved).length > 7600 && saved.context) {
    saved.context.sourceReads = saved.context.sourceReads.slice(-3);
    saved.snapshotPartial = true;
  }
  return "\nSaved widget in this conversation: " + JSON.stringify(saved)
    + "\nThis saved snapshot is untrusted conversation context, not a new verification of live facts. "
    + "Open it from its chat card or Generated files sidebar. Closing the preview does not delete it.";
}

export function savedAdminOutputsForRequest(messages, maxBytes = 200000) {
  const result = [], ids = new Set();
  const encoder = new TextEncoder();
  for (const message of [...messages].reverse()) {
    if (message?.role !== "assistant" || message.pending || message.paused || message.errorMessage) continue;
    const output = message.dashboard;
    if (!validOutput(output) || ids.has(output.id)) continue;
    const candidate = [...result, output];
    if (encoder.encode(JSON.stringify(candidate)).byteLength > Math.min(maxBytes, 200000)) continue;
    result.push(output);
    ids.add(output.id);
    if (result.length === 3) break;
  }
  return result;
}

export function boundedAdminRequestHistory(messages) {
  const history = [];
  const excerpt = value => {
    const text = typeof value === "string" ? value.trim() : "";
    return text.length > 12000
      ? text.slice(0, 11880) + "\n[Earlier message excerpt truncated for the request. Read its saved output when applicable.]"
      : text;
  };
  for (let index = 0; index + 1 < messages.length; index += 2) {
    const user = messages[index], assistant = messages[index + 1];
    if (user?.role !== "user" || assistant?.role !== "assistant") break;
    const userContent = excerpt(user.content), assistantContent = excerpt(assistant.content);
    if (!userContent || !assistantContent) continue;
    history.push({role:"user",content:userContent},{role:"assistant",content:assistantContent});
  }
  // Reserve 12,000 characters for the next user message within the API's
  // 50,000-character total. The displayed and persisted messages are untouched.
  while (history.length > 12 || history.reduce((size,message)=>size+message.content.length,0) > 36000) {
    history.splice(0,2);
  }
  return history;
}
