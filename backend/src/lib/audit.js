export async function audit(c, req, { action, entityType, entityId = null, summary = null, before = null, after = null }) {
  await c.query(
    `INSERT INTO audit_event (tenant_id, actor_user_id, action, entity_type, entity_id, summary, before_json, after_json, request_id)
     VALUES (current_setting('app.tenant_id')::uuid, $1, $2, $3, $4, $5, $6, $7, $8)`,
    [req?.user?.id ?? null, action, entityType, entityId, summary, before, after, req?.requestId ?? null],
  );
}
