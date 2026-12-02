"""Private FastAPI backend for the Next.js /api/chatkit proxy."""
import asyncio
import base64
import json
import logging
import os
import re
from uuid import uuid4
from typing import Literal

import anyio
from chatkit.server import StreamingResult
from chatkit.store import NotFoundError
from chatkit.types import ChatKitReq, ErrorEvent, UserMessageItem
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError, model_validator

from assistant import PortalChatKitServer
from security import verify_signature
from debugger_trace import inline_debug_events, verified_debug_context
from store import Context, PostgresStore
from builder_config import load_config
from database import connect_database
from preview import router as preview_router
from uploads import (MAX_ATTACHMENTS, MAX_FILE_BYTES, UPLOAD_ID, PrivateAttachmentStore,
                     UploadError, load_upload, upload_file, uploads_enabled)
from ai_provider import provider_config
from provider_settings import load_provider_settings, ProviderSettingsError
from client_plans import reserve_plan_reply, finish_plan_reply

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(preview_router)
store = PostgresStore()
server = PortalChatKitServer(store, attachment_store=PrivateAttachmentStore())
logger = logging.getLogger(__name__)
NO_STORE = {"Cache-Control": "private, no-store", "X-Accel-Buffering": "no"}
GENERATE = {"threads.create", "threads.add_user_message", "threads.retry_after_item"}
MUTATE = GENERATE | {"threads.update", "threads.delete", "attachments.delete"}
ALLOWED = MUTATE | {"threads.list", "threads.get_by_id", "items.list"}


class SourceReference(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(max_length=500)
    revision: str = Field(pattern=r"^[0-9]{1,40}$")
    text: str = Field(max_length=2000)
    citation: str = Field(pattern=r"^SRC-[A-Za-z0-9_-]{12}$")
    excerpt: bool
    usage: Literal["reference", "company_guidance"] = "reference"


class SharedInspection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["image", "file", "text"]
    data: str = Field(min_length=1, max_length=1_000_000)
    partial: bool
    mime_type: str | None = Field(default=None, max_length=150)
    extension: str | None = Field(default=None, max_length=5)

    @model_validator(mode="after")
    def validate_content(self):
        file_types = {
            "pdf": "application/pdf",
            "doc": "application/msword",
            "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "xls": "application/vnd.ms-excel",
            "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "ppt": "application/vnd.ms-powerpoint",
            "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            "rtf": "application/rtf",
            "odt": "application/vnd.oasis.opendocument.text",
        }
        if self.kind == "file":
            if self.extension not in file_types or self.mime_type != file_types[self.extension]:
                raise ValueError("Unsupported inspected document")
        elif self.mime_type is not None or self.extension is not None:
            raise ValueError("Unexpected inspected document format")
        if self.kind == "text":
            if len(self.data) > 16_000:
                raise ValueError("Inspected text is too long")
        elif len(self.data) % 4 or not re.fullmatch(r"[A-Za-z0-9+/]+={0,2}", self.data):
            raise ValueError("Invalid inspected file data")
        return self


class SharedDocument(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(max_length=180)
    filename: str | None = Field(max_length=200)
    description: str = Field(max_length=240)
    mime_type: str | None = Field(max_length=200)
    published_at: str = Field(max_length=30)
    inspection: SharedInspection | None = None


class SharedDocuments(BaseModel):
    model_config = ConfigDict(extra="forbid")
    available: bool
    has_more: bool
    inspection_requested: bool = False
    items: list[SharedDocument] = Field(max_length=25)

    @model_validator(mode="after")
    def validate_inspections(self):
        count = sum(item.inspection is not None for item in self.items)
        if count > 3 or (count and (not self.inspection_requested or not self.available)):
            raise ValueError("Invalid shared document inspection")
        return self


class WebsiteSelectorEvidence(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["invalid_selector", "not_configured", "outside_website", "blocked", "unavailable", "no_match", "matched"]
    page: str | None = Field(max_length=1000)
    selector: str = Field(max_length=80)
    match_count: int = Field(ge=0, le=750_000)
    texts: list[str] = Field(max_length=5)

    @model_validator(mode="after")
    def validate_evidence(self):
        if (any(len(text) > 500 for text in self.texts) or len(self.texts) > self.match_count
                or (self.status == "matched") != bool(self.match_count)
                or (self.status in ("matched", "no_match") and not self.page)):
            raise ValueError("Invalid public website selector evidence")
        return self


class Envelope(BaseModel):
    model_config = ConfigDict(extra="forbid")
    client_id: str = Field(pattern=r"^[1-9][0-9]{0,18}$")
    user_id: str = Field(pattern=r"^[1-9][0-9]{0,18}$")
    instructions: str = Field(max_length=30_000)
    portal_origin: str = Field(default="", max_length=300)
    hubstaff: dict | None = None
    hubstaff_index_binding: str = Field(default="", pattern=r"^(?:[0-9a-f]{64})?$")
    chat_mode: str = Field(default="work", pattern=r"^(work|general)$")
    source_references: list[SourceReference] = Field(default_factory=list, max_length=4)
    shared_documents: SharedDocuments | None = None
    website_selector: WebsiteSelectorEvidence | None = None
    payload: dict


def validate_payload(payload):
    parsed = TypeAdapter(ChatKitReq).validate_python(payload)
    if parsed.type not in ALLOWED:
        raise ValueError("Unsupported chat operation")
    message = getattr(parsed.params, "input", None)
    if message is not None:
        if message.inference_options.model or message.inference_options.tool_choice:
            raise ValueError("Client model overrides are not enabled")
        if (len(message.attachments) > MAX_ATTACHMENTS
                or len(set(message.attachments)) != len(message.attachments)
                or any(not UPLOAD_ID.fullmatch(identifier) for identifier in message.attachments)):
            raise ValueError("Invalid attachments")
        if any(part.type != "input_text" for part in message.content):
            raise ValueError("Only text messages are enabled")
        text = "".join(part.text for part in message.content)
        if (not text.strip() and not message.attachments) or len(text) + len(message.quoted_text or "") > 12_000:
            raise ValueError("Invalid message length")
    limit = getattr(parsed.params, "limit", None)
    if limit is not None:
        if limit < 1:
            raise ValueError("Invalid page size")
        # ChatKit requests 9999 threads on startup. Return a bounded page with
        # the Store's has_more/after cursor instead of rejecting the request.
        parsed.params.limit = min(limit, 100)
    title = getattr(parsed.params, "title", None)
    if title is not None and (not title.strip() or len(title) > 160):
        raise ValueError("Invalid title")
    return parsed


async def load_client(db, envelope):
    cursor = await db.execute("""
        SELECT client.* FROM portal_clients AS client
        JOIN portal_memberships AS member ON member.client_id=client.id
        WHERE client.id=%s AND member.user_id=%s AND member.is_active=TRUE
          AND member.role IN ('member','client_admin','aoc_admin')
          AND client.portal_enabled=TRUE AND client.ai_enabled=TRUE
    """, (envelope.client_id, envelope.user_id))
    client = await cursor.fetchone()
    if not client:
        raise HTTPException(403, "Assistant access is unavailable")
    return client


async def acquire_lease(context, token):
    cursor = await context.db.execute("""
        INSERT INTO portal_chatkit_leases (client_id, user_id, token, expires_at)
        VALUES (%s, %s, %s, NOW()+INTERVAL '180 seconds')
        ON CONFLICT (client_id, user_id) DO UPDATE
          SET token=EXCLUDED.token, expires_at=EXCLUDED.expires_at
          WHERE portal_chatkit_leases.expires_at < NOW()
        RETURNING token
    """, (*context.scope, token))
    if not await cursor.fetchone():
        raise HTTPException(409, "Another request is still running")


async def cleanup(db, context, token):
    with anyio.CancelScope(shield=True):
        try:
            if context:
                try:
                    await finish_plan_reply(context)
                except Exception as error:
                    logger.error("Client reply settlement will recover on next request: %s",type(error).__name__)
            if context and token:
                await db.execute("""
                    DELETE FROM portal_chatkit_leases WHERE client_id=%s AND user_id=%s AND token=%s
                """, (*context.scope, token))
        except Exception as error:
            logger.error("ChatKit lease cleanup failed: %s", type(error).__name__)
        finally:
            if getattr(context, "debug_trace", None):
                for client in (getattr(context, "ai_client", None), getattr(context, "hosted_client", None)):
                    if client is not None:
                        try:
                            await client.close()
                        except Exception:
                            pass
            await db.close()


@app.get("/health")
async def health():
    return {"status": "ok", "service": "aoc-chatkit", "monthly_request_cap": False}


@app.post("/chatkit")
async def chatkit(request: Request):
    secret = os.getenv("CHATKIT_BACKEND_SECRET", "")
    if len(secret) < 32:
        return JSONResponse({"error": "Backend is not configured"}, status_code=503, headers=NO_STORE)
    timestamp = request.headers.get("x-chatkit-timestamp", "")
    signature = request.headers.get("x-chatkit-signature", "")
    body_limit = 1_500_000 if timestamp and len(signature) == 64 else 250_000
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > body_limit:
            return JSONResponse({"error": "Request too large"}, status_code=413, headers=NO_STORE)
    if not verify_signature(bytes(body), timestamp, signature, secret):
        return JSONResponse({"error": "Unauthorized"}, status_code=401, headers=NO_STORE)
    try:
        envelope = Envelope.model_validate_json(body)
        parsed = validate_payload(envelope.payload)
        if len(body) > 250_000 and not (
            parsed.type in GENERATE and envelope.chat_mode == "work" and envelope.shared_documents
            and any(item.inspection for item in envelope.shared_documents.items)
        ):
            return JSONResponse({"error": "Request too large"}, status_code=413, headers=NO_STORE)
    except (ValidationError, ValueError):
        return JSONResponse({"error": "Invalid chat request"}, status_code=400, headers=NO_STORE)
    if not os.getenv("DATABASE_URL"):
        return JSONResponse({"error": "Backend is not configured"}, status_code=503, headers=NO_STORE)

    db = None
    context = None
    token = None
    streaming = False
    try:
        db = await connect_database(os.environ["DATABASE_URL"])
        client = await load_client(db, envelope)
        context = Context(db, envelope.client_id, envelope.user_id, envelope.instructions, client)
        if parsed.type in GENERATE:
            await reserve_plan_reply(context)
        context.debug_trace = verified_debug_context(request.headers)
        context.chat_mode = envelope.chat_mode
        if parsed.type in GENERATE and context.chat_mode == "work":
            if envelope.website_selector is not None:
                context.website_selector = envelope.website_selector.model_dump()
            elif envelope.shared_documents is not None:
                context.shared_documents = envelope.shared_documents.model_dump(exclude_unset=True)
        context.source_references = [reference.model_dump() for reference in envelope.source_references]
        # History and conversation-management requests do not use assistant
        # settings. Fetch them only when a reply will be generated.
        if parsed.type in GENERATE:
            context.config = await load_config(db, client)
        context.portal_origin = envelope.portal_origin.rstrip("/")
        context.hubstaff = envelope.hubstaff if envelope.chat_mode == "work" else None
        context.hubstaff_index_binding = envelope.hubstaff_index_binding if envelope.chat_mode == "work" else ""
        if parsed.type in MUTATE:
            token = uuid4().hex
            await acquire_lease(context, token)
        thread_id = getattr(parsed.params, "thread_id", None)
        # The SDK's Store calls verify the scoped thread as each operation is
        # processed; preloading it here added a duplicate database query.
        if parsed.type == "threads.retry_after_item":
            item = await store.load_item(thread_id, parsed.params.item_id, context)
            if not isinstance(item, UserMessageItem):
                raise HTTPException(400, "Retry requires a user message")
        if parsed.type in GENERATE:
            context.ai_provider = await load_provider_settings(db)
            if not provider_config(context).api_key:
                context.plan_reply_outcome = "failed"
                context.plan_failure = {"code":"provider_configuration_failed"}
                raise HTTPException(503, "Backend is not configured")
            context.ai_model = context.ai_provider.model
            message = getattr(parsed.params, "input", None)
            if message and message.attachments:
                if not uploads_enabled():
                    raise UploadError("uploads_not_configured", 503)
                for identifier in message.attachments:
                    attachment = await load_upload(context, identifier)
                    if attachment["thread_id"] is not None and attachment["thread_id"] != thread_id:
                        raise UploadError("upload_already_attached", 409)
        # Strip unused browser metadata before handing the request to the SDK.
        data = parsed.model_dump(mode="json")
        data["metadata"] = {}
        result = await server.process(json.dumps(data), context)
        if isinstance(result, StreamingResult):
            async def events():
                try:
                    async with asyncio.timeout(95):
                        async for event in inline_debug_events(result, context.debug_trace):
                            yield event
                except asyncio.CancelledError:
                    raise
                except Exception as error:
                    context.plan_reply_outcome = "failed"
                    if not getattr(context,"plan_failure",None):
                        context.plan_failure = {"code":"request_timeout" if isinstance(error,TimeoutError) else "request_failed"}
                    logger.error("ChatKit stream failed: %s", type(error).__name__)
                    event = ErrorEvent(message="The reply was interrupted. Please try again.", allow_retry=True)
                    yield ("data: " + event.model_dump_json() + "\n\n").encode()
                finally:
                    await cleanup(db, context, token)
            streaming = True
            return StreamingResponse(events(), media_type="text/event-stream", headers=NO_STORE)
        return Response(result.json, media_type="application/json", headers=NO_STORE)
    except ProviderSettingsError as error:
        if context:
            context.plan_reply_outcome = "failed"
            context.plan_failure = {"code":"provider_configuration_failed"}
        logger.error("ChatKit provider configuration failed: %s", error.code)
        return JSONResponse({"code": error.code, "error": "The assistant needs an administrator configuration update."},
                            status_code=503, headers=NO_STORE)
    except UploadError as error:
        return JSONResponse({"code": error.code}, status_code=error.status, headers=NO_STORE)
    except NotFoundError:
        return JSONResponse({"error": "Conversation not found"}, status_code=404, headers=NO_STORE)
    except HTTPException as error:
        return JSONResponse(error.detail if isinstance(error.detail, dict) else {"error": error.detail}, status_code=error.status_code, headers=NO_STORE)
    except Exception as error:
        logger.error("ChatKit request failed: %s", type(error).__name__)
        return JSONResponse({"error": "Assistant unavailable"}, status_code=503, headers=NO_STORE)
    finally:
        if db and not streaming:
            await cleanup(db, context, token)


@app.post("/chatkit/upload")
async def upload(request: Request):
    # JSON/base64 is used only between the two authenticated servers, staying
    # below Vercel's body limit. Browser uploads use ChatKit's direct multipart API.
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > 2_900_000:
            return JSONResponse({"code": "upload_too_large"}, 413, headers=NO_STORE)
    if not verify_signature(bytes(body), request.headers.get("x-chatkit-timestamp", ""),
                            request.headers.get("x-chatkit-signature", ""), os.getenv("CHATKIT_BACKEND_SECRET", "")):
        return JSONResponse({"error": "Unauthorized"}, 401, headers=NO_STORE)
    try:
        envelope = Envelope.model_validate_json(body)
        payload = envelope.payload
        if set(payload) != {"filename", "content"} or not isinstance(payload["content"], str):
            raise ValueError("Invalid upload")
        content = base64.b64decode(payload["content"], validate=True)
        if len(content) > MAX_FILE_BYTES:
            raise UploadError("upload_too_large", 413)
        stage="connect"
        async with asyncio.timeout(30):
            async with await connect_database(os.environ["DATABASE_URL"]) as db:
                stage="authorize"
                client = await load_client(db, envelope)
                context = Context(db, envelope.client_id, envelope.user_id, "", client)
                stage="store"
                attachment = await upload_file(context, payload["filename"], content)
                return JSONResponse(attachment.model_dump(mode="json", exclude_none=True,
                    context={"exclude_metadata": True}), headers=NO_STORE)
    except TimeoutError:
        logger.warning("WARN: ChatKit upload timed out stage=%s code=upload_timeout",locals().get("stage","request"))
        return JSONResponse({"code":"upload_timeout"},504,headers=NO_STORE)
    except UploadError as error:
        return JSONResponse({"code": error.code}, error.status, headers=NO_STORE)
    except (ValueError, ValidationError):
        return JSONResponse({"code": "upload_invalid_file"}, 400, headers=NO_STORE)
    except HTTPException as error:
        return JSONResponse({"error": error.detail}, error.status_code, headers=NO_STORE)
    except Exception as error:
        sqlstate=getattr(error,"sqlstate",None)
        if sqlstate in ("55P03","40P01","57014"):
            code="upload_timeout" if sqlstate=="57014" else "upload_busy"
            logger.warning("WARN: ChatKit upload interrupted stage=%s code=%s sqlstate=%s",locals().get("stage","request"),code,sqlstate)
            return JSONResponse({"code":code},504 if code=="upload_timeout" else 409,headers=NO_STORE)
        logger.error("ChatKit upload failed: %s stage=%s", type(error).__name__,locals().get("stage","request"))
        code = "uploads_not_configured" if sqlstate == "42P01" else "upload_failed"
        return JSONResponse({"code": code}, 503, headers=NO_STORE)
