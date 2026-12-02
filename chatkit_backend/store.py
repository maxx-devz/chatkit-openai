"""PostgreSQL-backed ChatKit Store. All queries include the server-established scope."""
from dataclasses import dataclass, field
from uuid import uuid4

from chatkit.store import NotFoundError, Store
from chatkit.types import Page, ThreadItem, ThreadMetadata
from psycopg import AsyncConnection
from psycopg.sql import SQL
from psycopg.types.json import Jsonb
from pydantic import TypeAdapter
from uploads import attachment_metadata, load_upload, UploadError
from sensitive_text import sanitize_assistant_item

ITEM = TypeAdapter(ThreadItem)


@dataclass
class Context:
    db: AsyncConnection
    client_id: str
    user_id: str
    instructions: str
    client: dict
    config: dict = field(default_factory=dict)
    preview: bool = False
    portal_origin: str = ""
    hubstaff: dict | None = None
    thread_id: str | None = None
    artifacts: list = field(default_factory=list)
    cost_events: list = field(default_factory=list)
    tool_calls: int = 0
    request_attachment_ids: list = field(default_factory=list)
    ai_model: str | None = None
    ai_provider: object = field(default=None, repr=False)
    ai_client: object = field(default=None, repr=False)
    hosted_client: object = field(default=None, repr=False)
    response_route: str = "work"
    chat_mode: str = "work"
    response_query: str = ""
    hubstaff_inlined: bool = False
    hubstaff_index_binding: str = ""
    source_references: list = field(default_factory=list, repr=False)
    shared_documents: dict | None = field(default=None, repr=False)
    website_selector: dict | None = field(default=None, repr=False)
    shared_document_contents_inlined: bool = False

    @property
    def scope(self):
        return (self.client_id, self.user_id)


class PostgresStore(Store[Context]):
    def generate_thread_id(self, context):
        return "thr_" + uuid4().hex

    def generate_item_id(self, item_type, thread, context):
        return item_type + "_" + uuid4().hex

    async def load_thread(self, thread_id, context):
        cursor = await context.db.execute(
            "SELECT data FROM portal_chatkit_threads WHERE client_id=%s AND user_id=%s AND id=%s AND chat_mode=%s",
            (*context.scope, thread_id, context.chat_mode),
        )
        row = await cursor.fetchone()
        if not row:
            raise NotFoundError("Conversation not found")
        return ThreadMetadata.model_validate(row["data"])

    async def save_thread(self, thread, context):
        await context.db.execute("""
            INSERT INTO portal_chatkit_threads (client_id, user_id, id, data, created_at, chat_mode)
            VALUES (%s, %s, %s, %s, %s, %s)
            ON CONFLICT (client_id, user_id, id) DO UPDATE SET data=EXCLUDED.data
        """, (*context.scope, thread.id, Jsonb(thread.model_dump(mode="json")), thread.created_at,
              context.chat_mode))

    async def load_threads(self, limit, after, order, context):
        limit = max(1, min(limit, 100))
        comparison = SQL(">") if order == "asc" else SQL("<")
        direction = SQL("ASC") if order == "asc" else SQL("DESC")
        params = [*context.scope]
        clause = SQL("")
        if after:
            await self.load_thread(after, context)
            clause = SQL("""AND (created_at, id) {} (
                SELECT created_at, id FROM portal_chatkit_threads
                WHERE client_id=%s AND user_id=%s AND id=%s)
            """).format(comparison)
            params.extend((*context.scope, after))
        params.append(limit + 1)
        cursor = await context.db.execute(SQL("""
            SELECT data FROM portal_chatkit_threads WHERE client_id=%s AND user_id=%s
              AND chat_mode=%s {}
            ORDER BY created_at {}, id {} LIMIT %s
        """).format(clause, direction, direction), [*params[:2], context.chat_mode, *params[2:]])
        rows = await cursor.fetchall()
        data = [ThreadMetadata.model_validate(row["data"]) for row in rows[:limit]]
        return Page(data=data, has_more=len(rows) > limit,
                    after=data[-1].id if len(rows) > limit else None)

    async def load_thread_items(self, thread_id, after, limit, order, context):
        await self.load_thread(thread_id, context)
        limit = max(1, min(limit, 100))
        comparison = SQL(">") if order == "asc" else SQL("<")
        direction = SQL("ASC") if order == "asc" else SQL("DESC")
        params = [*context.scope, thread_id]
        clause = SQL("")
        if after:
            await self.load_item(thread_id, after, context)
            clause = SQL("""AND sequence {} (SELECT sequence FROM portal_chatkit_items
                WHERE client_id=%s AND user_id=%s AND thread_id=%s AND id=%s)
            """).format(comparison)
            params.extend((*context.scope, thread_id, after))
        params.append(limit + 1)
        cursor = await context.db.execute(SQL("""
            SELECT data FROM portal_chatkit_items
            WHERE client_id=%s AND user_id=%s AND thread_id=%s {}
            ORDER BY sequence {} LIMIT %s
        """).format(clause, direction), params)
        rows = await cursor.fetchall()
        data = [sanitize_assistant_item(ITEM.validate_python(row["data"]), context) for row in rows[:limit]]
        return Page(data=data, has_more=len(rows) > limit,
                    after=data[-1].id if len(rows) > limit else None)

    async def add_thread_item(self, thread_id, item, context):
        await self.save_item(thread_id, item, context)

    async def save_item(self, thread_id, item, context):
        item = sanitize_assistant_item(item, context)
        if item.thread_id != thread_id:
            raise NotFoundError("Conversation not found")
        cursor = await context.db.execute("""
            INSERT INTO portal_chatkit_items (client_id, user_id, thread_id, id, data)
            SELECT %s, %s, %s, %s, %s
            WHERE EXISTS (
                SELECT 1 FROM portal_chatkit_threads
                WHERE client_id=%s AND user_id=%s AND id=%s
            )
            ON CONFLICT (client_id, user_id, thread_id, id) DO UPDATE SET data=EXCLUDED.data
            RETURNING id
        """, (*context.scope, thread_id, item.id, Jsonb(item.model_dump(mode="json")),
              *context.scope, thread_id))
        if not await cursor.fetchone():
            raise NotFoundError("Conversation not found")

    async def load_item(self, thread_id, item_id, context):
        cursor = await context.db.execute("""
            SELECT data FROM portal_chatkit_items
            WHERE client_id=%s AND user_id=%s AND thread_id=%s AND id=%s
        """, (*context.scope, thread_id, item_id))
        row = await cursor.fetchone()
        if not row:
            raise NotFoundError("Message not found")
        return sanitize_assistant_item(ITEM.validate_python(row["data"]), context)

    async def delete_thread(self, thread_id, context):
        await self.load_thread(thread_id, context)
        await context.db.execute(
            "DELETE FROM portal_chatkit_threads WHERE client_id=%s AND user_id=%s AND id=%s",
            (*context.scope, thread_id),
        )

    async def delete_thread_item(self, thread_id, item_id, context):
        await self.load_item(thread_id, item_id, context)
        await context.db.execute("""
            DELETE FROM portal_chatkit_items
            WHERE client_id=%s AND user_id=%s AND thread_id=%s AND id=%s
        """, (*context.scope, thread_id, item_id))

    async def save_attachment(self, attachment, context):
        row = await load_upload(context, attachment.id)
        if not attachment.thread_id or row["thread_id"] not in (None, attachment.thread_id):
            raise UploadError("upload_already_attached", 409)
        await self.load_thread(attachment.thread_id, context)
        cursor = await context.db.execute("""UPDATE portal_chatkit_uploads SET thread_id=%s
            WHERE client_id=%s AND user_id=%s AND id=%s AND (thread_id IS NULL OR thread_id=%s)
            RETURNING id""", (attachment.thread_id, *context.scope, attachment.id, attachment.thread_id))
        if not await cursor.fetchone():
            raise NotFoundError("Attachment not found")

    async def load_attachment(self, attachment_id, context):
        return attachment_metadata(await load_upload(context, attachment_id))

    async def delete_attachment(self, attachment_id, context):
        # The AttachmentStore deletes unattached bytes first. Attached files are
        # removed with their conversation by the database foreign key.
        await context.db.execute("DELETE FROM portal_chatkit_uploads WHERE client_id=%s AND user_id=%s AND id=%s AND thread_id IS NULL",
                                 (*context.scope, attachment_id))
