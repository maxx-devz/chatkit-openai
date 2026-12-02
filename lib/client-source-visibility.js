// Read-only source queries mirror the client document panel publication policy.
// tests/client-source-documents.test.mjs checks equality with the canonical
// panel clauses; keep this small module free of route/authentication imports.
export const publishedSourceLinks = `FROM portal_client_document_assignments a
 JOIN LATERAL (SELECT approval.result->>'category' AS category,approval.result->>'description' AS description,approval.occurred_at AS published_at
 FROM portal_client_document_assignment_audit approval
 JOIN portal_admins publisher ON publisher.user_id=approval.actor_user_id AND publisher.is_active
 WHERE approval.assignment_id=a.id AND approval.client_id=a.client_id
 AND approval.result->>'id'=a.id::text
 AND approval.result->>'revision'=a.revision::text
 AND approval.result->>'status'='published_link'
 AND NOT EXISTS(SELECT 1 FROM portal_internal_users internal WHERE internal.user_id=publisher.user_id) ORDER BY approval.id DESC LIMIT 1) publication ON true
 WHERE a.client_id=$1 AND a.archived_at IS NULL AND a.kind='document'`;

export const publishedSourceFiles = `FROM portal_client_document_files f JOIN portal_admins uploader ON uploader.user_id=f.published_by AND uploader.is_active WHERE f.client_id=$1 AND f.published_at IS NOT NULL AND f.archived_at IS NULL AND NOT EXISTS(SELECT 1 FROM portal_internal_users i WHERE i.user_id=f.published_by)`;

export const publishedSourceObjects = `FROM portal_client_document_objects f JOIN portal_admins p ON p.user_id=f.published_by AND p.is_active WHERE f.client_id=$1 AND f.state='ready' AND f.published_at IS NOT NULL AND f.archived_at IS NULL AND NOT EXISTS(SELECT 1 FROM portal_internal_users i WHERE i.user_id=f.published_by)`;
