import "server-only";
import { publishedSourceLinks, publishedSourceFiles, publishedSourceObjects } from "./client-source-visibility.js";

// Callers must first authorize a live client binding. This reads shared portal
// documents, never another member's private ChatKit composer attachments.
const TABLES = new Set([
  "portal_client_library",
  "portal_client_document_assignments",
  "portal_client_document_files",
  "portal_client_document_objects",
]);
const PAGE_SIZE = 3;

export async function listClientSourceDocuments(db, client, command = {}, { clientVisibleOnly = false } = {}) {
  if (!client?.id) throw new Error("A verified client is required.");
  const query = String(command.query || "").replace(/[\\%_]/g, " ").trim().slice(0, 160);
  const offset = command.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10000) {
    throw new Error("Use a valid document page.");
  }
  const items = [];
  let hasMore = false;
  const exists = async name => {
    if (!TABLES.has(name)) throw new Error("Unsupported document source.");
    return (await db.query("SELECT to_regclass($1) IS NOT NULL AS ready", [name])).rows[0]?.ready === true;
  };
  const append = (rows, metadata) => {
    hasMore ||= rows.length > PAGE_SIZE;
    for (const item of rows.slice(0, PAGE_SIZE)) {
      items.push({ ...item, ...metadata, contentAvailable: Boolean(item.text) });
    }
  };
  const params = [client.id, query, `%${query}%`, offset];
  if (await exists("portal_client_library")) {
    const result = await db.query(`SELECT id,title,description,source_url,filename,mime_type,
      left(extracted_text,2000) AS text,(char_length(extracted_text)>2000) AS text_truncated,index_status,updated_at
      FROM portal_client_library WHERE client_id=$1 AND ($2=''
        OR to_tsvector('simple',title||' '||description||' '||extracted_text) @@ websearch_to_tsquery('simple',$2)
        OR title ILIKE $3) ORDER BY updated_at DESC,id LIMIT 4 OFFSET $4`, params);
    append(result.rows, { source: "Client library", storageKind: "library" });
  }
  if (await exists("portal_client_document_assignments")) {
    const scope = clientVisibleOnly ? publishedSourceLinks
      : "FROM portal_client_document_assignments a WHERE a.client_id=$1 AND a.archived_at IS NULL";
    const result = await db.query(`SELECT a.id,a.title,a.kind,a.source_url,a.updated_at ${scope}
        AND ($2='' OR a.title ILIKE $3) ORDER BY a.updated_at DESC,a.id LIMIT 4 OFFSET $4`, params);
    append(result.rows, { source: "Assigned reference", storageKind: "link" });
  }
  for (const [table, source, storageKind] of [
    ["portal_client_document_files", "Uploaded document", "upload"],
    ["portal_client_document_objects", "Private storage document", "storage"],
  ]) {
    if (!await exists(table)) continue;
    const ready = storageKind === "storage" ? "AND f.state='ready'" : "";
    const scope = clientVisibleOnly
      ? storageKind === "storage" ? publishedSourceObjects : publishedSourceFiles
      : `FROM ${table} f WHERE f.client_id=$1 AND f.archived_at IS NULL ${ready}`;
    // The scopes reuse the portal's publication rules and never model input.
    const result = await db.query(`SELECT f.id,f.title,f.description,f.filename,f.mime_type,f.updated_at ${scope}
        AND ($2='' OR f.title ILIKE $3 OR f.description ILIKE $3 OR f.filename ILIKE $3)
      ORDER BY f.updated_at DESC,f.id LIMIT 4 OFFSET $4`, params);
    append(result.rows, { source, storageKind });
  }
  return {
    available: true,
    items,
    offset,
    hasMore,
    nextOffset: hasMore ? offset + PAGE_SIZE : null,
    notice: "Text excerpts are readable evidence. Other filenames and links are metadata only. "
      + "Read a document using its returned ID and storageKind to retrieve actual supported contents. "
      + "Link-only external documents need approved prepared text or an upload. These are shared client documents, not private conversation attachments.",
  };
}
