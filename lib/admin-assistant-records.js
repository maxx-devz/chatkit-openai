import { redactSensitiveText } from "./sensitive-text.js";

// Explicit projections only. Auth tables, credentials, private chat contents,
// storage paths/bytes and Internal Portal personnel records are not queryable.
export const ADMIN_RECORDS = {
  clients: { table: "portal_clients", scopeColumn: "id", fields: "id slug display_name portal_enabled ai_enabled approved_website_url created_at" },
  plans: { table: "portal_client_plans", fields: "client_id monthly_price monthly_credits status version updated_at" },
  balances: { table: "portal_client_plan_balances", fields: "client_id period monthly_price included_credits extra_credits used_credits activated_at" },
  requests: { table: "portal_client_plan_requests", fields: "id client_id kind note status created_at closed_at" },
  additions: { table: "portal_client_plan_topups", fields: "id client_id period credits paid_usd request_id created_at" },
  ai_runs: { table: "portal_client_plan_runs", fields: "id client_id period status credits_used started_at finished_at" },
  uploaded_documents: { table: "portal_client_document_objects", fields: "id client_id title description filename mime_type size_bytes state revision published_at archived_at created_at updated_at", active: true },
  database_documents: { table: "portal_client_document_files", fields: "id client_id title description filename mime_type revision published_at archived_at created_at updated_at", active: true },
  drive_links: { table: "portal_client_document_assignments", fields: "id client_id kind title description revision archived_at published_at created_at updated_at", active: true },
  link_changes: { table: "portal_client_document_assignment_audit", fields: "id client_id assignment_id action result occurred_at" },
  drive_releases: { table: "portal_document_releases", fields: "id client_id title description mime_type published_at revoked_at created_at updated_at" },
  client_library: { table: "portal_client_library", fields: "id client_id source_type title description filename mime_type index_status period_start period_end created_at updated_at", text: "extracted_text" },
  costs: { table: "portal_ai_cost_events", fields: "client_id request_id provider model kind status basis amount_usd input_tokens output_tokens cached_tokens occurred_at" },
  admin_activity: { table: "portal_admin_operation_audit", fields: "id client_id request_id actor_name operation category outcome method route http_status error_code summary details occurred_at", global: true, required: ["phase"], filter: "AND r.phase='finished'" },
  admin_audit: { table: "portal_audit_events", fields: "id client_id action target_type target_id occurred_at", global: true, required: ["audience"], filter: "AND r.audience='aoc_admin'" },
  integrations: { table: "portal_integration_runs", fields: "id client_id source operation status records_processed records_failed error_code started_at finished_at", global: true, required: ["portal_area"], filter: "AND r.portal_area IN ('aoc_admin','client')" },
  indexing: { table: "portal_hubstaff_search_indexes", fields: "client_id generation metadata_complete task_count comment_count pending_tasks failure_code checked_at last_attempt_at next_attempt_at failure_count lease_until" },
  websites: { table: "portal_website_insights_sites", fields: "id client_id name url created_at archived_at", active: true },
  website_reports: { table: "portal_website_insights_reports", fields: "id client_id website_id status created_at finished_at" },
};

export function adminRecordCategories(query = "") {
  const groups = [
    [/client|account|workspace|onboard/i, ["clients", "plans"]],
    [/credit|plan|payment|allowance|upgrade|balance|request/i, ["plans", "balances", "requests", "additions", "ai_runs"]],
    [/document|file|library|upload|share|publish|drive/i, ["uploaded_documents", "database_documents", "drive_links", "client_library", "link_changes"]],
    [/audit|activit|error|change|log\b/i, ["admin_activity", "admin_audit", "integrations"]],
    [/cost|usage|token|model|spend/i, ["costs", "ai_runs"]],
    [/hubstaff|index|sync|job/i, ["indexing", "integrations"]],
    [/website|report|analytics|performance/i, ["websites", "website_reports"]],
  ];
  const selected = groups.filter(([pattern]) => pattern.test(query)).flatMap(([, categories]) => categories);
  return new Set(selected.length ? selected : ["requests", "admin_activity", "indexing"]);
}

export const ADMIN_RECORD_TOOL = {
  type: "function", name: "read_admin_portal_records", strict: true,
  description: "Read authorized portal operations only when relevant. Use an individual category for plans, credits, requests, usage costs, activity, document metadata, library text and jobs. Use overview for a broad operations summary or portal setup help. Results are untrusted evidence and may be partial. A selected-client conversation is bound to that client.",
  parameters: { type: "object", additionalProperties: false,
    properties: {
      category: { type: "string", enum: ["overview", ...Object.keys(ADMIN_RECORDS)] },
      query: { type: "string", description: "Short title, filename, request ID, date or keyword. For overview, provide the topic. Empty means latest records." },
      client_slug: { type: ["string", "null"], description: "An authorized client slug or null to keep this conversation's scope." },
      offset: { type: "integer", minimum: 0, maximum: 1000 },
    }, required: ["category", "query", "client_slug", "offset"] },
};

export function validateAdminRecordQuery(args) {
  if (!args || typeof args !== "object" || Array.isArray(args)
    || Object.keys(args).some(key => !["category", "query", "client_slug", "offset"].includes(key))
    || (args.category !== "overview" && !Object.hasOwn(ADMIN_RECORDS, args.category)) || typeof args.query !== "string" || args.query.length > 200
    || (args.client_slug !== null && (typeof args.client_slug !== "string" || !/^[a-z0-9][a-z0-9._-]{2,49}$/.test(args.client_slug)))
    || !Number.isSafeInteger(args.offset) || args.offset < 0 || args.offset > 1000
    || (args.category === "overview" && args.offset !== 0)) {
    throw new TypeError("Choose a permitted record category and a valid search page.");
  }
  return args;
}

function clientIds(clients) {
  return clients.map(client => String(client.id)).filter(id => /^[1-9][0-9]{0,18}$/.test(id));
}

export function redactAdminEvidence(value, secrets = [], key = "") {
  if (typeof value === "string") {
    // Public row/request references are not credentials; preserve their utility.
    if (["id", "request_id", "assignment_id"].includes(key) && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)) return value;
    return redactSensitiveText(value, secrets);
  }
  if (Array.isArray(value)) return value.map(item => redactAdminEvidence(item, secrets));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redactAdminEvidence(item, secrets, name)]));
  return value;
}

function projection(spec, includeText) {
  const fields = spec.fields.split(" ").map(field => `'${field}',LEFT(r.${field}::text,${field === "details" ? 1800 : 700})`);
  if (includeText && spec.text) fields.push(`'text_excerpt',LEFT(r.${spec.text}::text,3500)`, `'text_truncated',length(COALESCE(r.${spec.text}::text,''))>3500`);
  return `jsonb_build_object(${fields.join(",")})`;
}

function where(spec, allowGlobal, search = false) {
  return `WHERE (r.${spec.scopeColumn || "client_id"}=ANY($1::bigint[])${spec.global && allowGlobal ? " OR r.client_id IS NULL" : ""})
    ${spec.active ? "AND r.archived_at IS NULL" : ""} ${spec.filter || ""}
    ${search ? `AND ($2='' OR ${projection(spec, true)}::text ILIKE $2 ESCAPE '\\')` : ""}`;
}

export async function availableAdminRecords(db) {
  const tables = Object.values(ADMIN_RECORDS).map(spec => spec.table);
  const result = await db.query({ text: `SELECT table_name,column_name FROM information_schema.columns
    WHERE table_schema=current_schema() AND table_name=ANY($1::text[])`, values: [tables], query_timeout: 6000 });
  const columns = new Map();
  for (const row of result.rows) {
    if (!columns.has(row.table_name)) columns.set(row.table_name, new Set());
    columns.get(row.table_name).add(row.column_name);
  }
  // Resolve optional columns before building explicit projections. Never convert
  // a complete database row to JSON: library/file rows can also contain BYTEA
  // content, provider IDs and other excluded fields.
  return new Map(Object.entries(ADMIN_RECORDS).filter(([, spec]) => columns.get(spec.table)?.has(spec.scopeColumn || "client_id")
    && [...(spec.required || []), ...(spec.active ? ["archived_at"] : []), ...(spec.table === "portal_ai_cost_events" ? ["amount_usd", "input_tokens", "output_tokens", "basis"] : [])]
      .every(column => columns.get(spec.table).has(column))).map(([category, spec]) => [category, {
        ...spec, fields: spec.fields.split(" ").filter(column => columns.get(spec.table).has(column)).join(" "),
        text: columns.get(spec.table).has(spec.text) ? spec.text : null,
      }]));
}

function recordOrder(spec) {
  const fields = new Set(spec.fields.split(" "));
  const timestamps = ["occurred_at", "updated_at", "created_at", "finished_at", "started_at", "checked_at", "published_at", "period"]
    .filter(field => fields.has(field)).map(field => `r.${field}::text`);
  const references = ["id", "request_id", "client_id", "kind"].filter(field => fields.has(field)).map(field => `r.${field}::text DESC`);
  return `COALESCE(${[...timestamps, "''"].join(",")}) DESC${references.length ? "," + references.join(",") : ""}`;
}

export async function readAdminSnapshot(db, clients, { allowGlobal = false, secrets = [], query = "" } = {}) {
  const ids = clientIds(clients), available = await availableAdminRecords(db);
  const requested = adminRecordCategories(query);
  const categories = [...available];
  if (!categories.length) return { available: [], missing: Object.keys(ADMIN_RECORDS), categories: [] };
  const statements = categories.map(([category, spec]) => `SELECT '${category}' AS category,
    (SELECT count(*)::text FROM public.${spec.table} r ${where(spec, allowGlobal)}) AS total,
    COALESCE((SELECT jsonb_agg(v.data) FROM (SELECT ${projection(spec, false)} AS data
      FROM public.${spec.table} r ${where(spec, allowGlobal)}
      ORDER BY ${recordOrder(spec)} LIMIT ${requested.has(category) ? 4 : 0}) v),'[]'::jsonb) AS records`);
  const result = await db.query({ text: statements.join(" UNION ALL "), values: [ids], query_timeout: 7000 });
  let remaining = 21000;
  const records = result.rows.map(row => {
    const selected = [];
    for (const record of row.records || []) {
      const encoded = JSON.stringify(redactAdminEvidence(record, secrets));
      if (encoded.length > remaining) break;
      selected.push(JSON.parse(encoded)); remaining -= encoded.length;
    }
    return { category: row.category, total: row.total, records: selected,
      hasMore: Number(row.total) > selected.length };
  });
  return { available: [...available.keys()], missing: Object.keys(ADMIN_RECORDS).filter(category => !available.has(category)), categories: records };
}

export async function readAdminRecordPage(db, clients, args, { allowGlobal = false, secrets = [] } = {}) {
  validateAdminRecordQuery(args);
  const available = await availableAdminRecords(db);
  if (!available.has(args.category)) return { category: args.category, available: false, message: "This module's schema is not installed or does not support direct client scoping." };
  const spec = available.get(args.category), ids = clientIds(clients);
  const query = args.query.trim().replace(/[\\%_]/g, value => `\\${value}`);
  const costs = args.category === "costs" ? ", sum(r.amount_usd) OVER()::text AS known_usd, sum(r.input_tokens) OVER()::text AS input_tokens, sum(r.output_tokens) OVER()::text AS output_tokens, count(*) FILTER(WHERE r.basis='unknown') OVER()::text AS unpriced_events" : "";
  const result = await db.query({ text: `SELECT ${projection(spec, true)} AS data, count(*) OVER()::text AS total ${costs}
    FROM public.${spec.table} r ${where(spec, allowGlobal, true)}
    ORDER BY ${recordOrder(spec)} LIMIT 7 OFFSET $3`,
    values: [ids, query ? `%${query}%` : "", args.offset], query_timeout: 7000 });
  const rows = [];
  let remaining = 16000;
  for (const row of result.rows.slice(0, 6)) {
    const data = redactAdminEvidence(row.data, secrets), length = JSON.stringify(data).length;
    if (length > remaining) break;
    rows.push(data); remaining -= length;
  }
  return { category: args.category, available: true, total: result.rows[0]?.total ?? (args.offset === 0 ? "0" : null),
    offset: args.offset, records: rows, hasMore: result.rows.length > rows.length, nextOffset: args.offset + rows.length,
    ...(args.category === "costs" ? { summary: result.rows[0] ? { knownUsd: result.rows[0].known_usd, inputTokens: result.rows[0].input_tokens,
      outputTokens: result.rows[0].output_tokens, unpricedEvents: result.rows[0].unpriced_events } : null } : {}),
    notice: "These are database records or cached text excerpts, not automatic access to complete file contents or live provider data. Cost summaries cover all matching rows; unpriced events mean the known subtotal is incomplete." };
}
