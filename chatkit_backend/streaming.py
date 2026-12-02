"""Request-scoped cleanup for the pinned ChatKit 1.6.5 event bridge."""
import asyncio
from dataclasses import replace

from chatkit.agents import AgentContext, stream_agent_response
from pydantic import PrivateAttr
from chatkit.types import (ThreadItemAddedEvent, ThreadItemRemovedEvent, ThreadItemUpdatedEvent, AssistantMessageContent,
                           AssistantMessageContentPartAdded, AssistantMessageContentPartTextDelta)
from sensitive_text import (environment_secrets, sanitize_assistant_item, stream_reply_prefix,
                            stream_sensitive_start)


async def unique_message_events(events, generate_id):
    """Replace the Chat Completions adapter's shared placeholder at our boundary.

    ChatKit reuses Responses item IDs. The Agents SDK's Chat Completions bridge
    emits __fake_id__ for every assistant message, including later tool turns.
    Generate a fresh portal ID per message, not just per request, and keep it
    stable across all its updates. Leave native OpenAI IDs and tool IDs alone.
    """
    current_id = None
    completed = False
    introduced_ids = []
    try:
        async for event in events:
            item = getattr(event, "item", None)
            if (item is not None and item.type == "assistant_message"
                    and item.id == "__fake_id__"):
                if (event.type == "thread.item.added" or current_id is None
                        or (event.type == "thread.item.done" and completed)):
                    current_id = generate_id()
                    introduced_ids.append(current_id)
                    completed = False
                event = event.model_copy(update={"item": item.model_copy(update={"id": current_id})})
                if event.type == "thread.item.done":
                    completed = True
            elif getattr(event, "item_id", None) == "__fake_id__" and current_id:
                if event.type == "thread.item.removed":
                    # Guardrail cleanup can refer to the original placeholder
                    # once for several messages. Remove only this run's items,
                    # never the old legacy placeholder stored in its history.
                    for identifier in introduced_ids:
                        yield event.model_copy(update={"item_id": identifier})
                    current_id, completed, introduced_ids = None, False, []
                    continue
                if (event.type == "thread.item.updated"
                        and event.update.type.startswith("assistant_message.")):
                    event = event.model_copy(update={"item_id": current_id})
            yield event
    finally:
        close = getattr(events, "aclose", None)
        if close is not None:
            await close()


async def sanitized_message_events(events, request_context=None):
    """Forward checked prose before completion and redact uncertain text as a whole."""
    secrets = environment_secrets(request_context)
    sensitive_start = stream_sensitive_start(request_context, secrets)
    pending = {}
    sent = {}

    def start_item(item):
        return (
            ThreadItemAddedEvent(item=item.model_copy(update={"content": []})),
            ThreadItemUpdatedEvent(item_id=item.id, update=AssistantMessageContentPartAdded(
                content_index=0, content=AssistantMessageContent(text=""))),
        )

    def text_delta(item_id, text):
        return ThreadItemUpdatedEvent(item_id=item_id, update=AssistantMessageContentPartTextDelta(
            content_index=0, delta=text))

    try:
        async for event in events:
            item = getattr(event, "item", None)
            update = getattr(event, "update", None)
            if item is not None and item.type == "assistant_message":
                if event.type == "thread.item.done":
                    pending.pop(item.id, None)
                    previous = sent.pop(item.id, "")
                    safe = sanitize_assistant_item(item, request_context)
                    if not previous:
                        for start in start_item(safe):
                            yield start
                    final = safe.content[0].text
                    if final.startswith(previous) and len(final) > len(previous):
                        yield text_delta(item.id, final[len(previous):])
                    yield event.model_copy(update={"item": safe})
                elif event.type == "thread.item.added":
                    pending[item.id] = (item, item.content[0].text if item.content else "")
                continue
            item_id = getattr(event, "item_id", None)
            if update is not None and update.type.startswith("assistant_message."):
                if item_id in pending and update.content_index == 0:
                    original, accumulated = pending[item_id]
                    if update.type == "assistant_message.content_part.added":
                        # Some providers introduce the part with existing text.
                        if not accumulated:
                            pending[item_id] = (original, update.content.text)
                        continue
                    if update.type != "assistant_message.content_part.text_delta":
                        continue
                    accumulated += update.delta
                    pending[item_id] = (original, accumulated)
                    previous = sent.get(item_id, "")
                    if len(accumulated) < len(previous) + 16:
                        continue
                    prefix = stream_reply_prefix(accumulated, request_context, secrets, sensitive_start)
                    if len(prefix) >= len(previous) + 16 and prefix.startswith(previous):
                        if not previous:
                            for start in start_item(original):
                                yield start
                        sent[item_id] = prefix
                        yield text_delta(item_id, prefix[len(previous):])
                continue
            if event.type == "thread.item.removed":
                pending.pop(item_id, None)
                sent.pop(item_id, None)
            if item is not None and item.type == "workflow" and item.workflow.type == "reasoning":
                # Reasoning can quote raw candidates and arrive split across deltas.
                event = event.model_copy(update={"item": item.model_copy(update={
                    "workflow": item.workflow.model_copy(update={"tasks": []})})})
            elif update is not None and getattr(update, "task", None) is not None and update.task.type == "thought":
                event = event.model_copy(update={"update": update.model_copy(update={
                    "task": update.task.model_copy(update={"content": "Reviewing the request"})})})
            yield event
    except Exception:
        # ChatKit only saves completed items on errors. Clear any unfinished
        # reply we introduced so the error card applies to the last user turn.
        for item_id in sent:
            yield ThreadItemRemovedEvent(item_id=item_id)
        raise
    finally:
        close = getattr(events, "aclose", None)
        if close is not None:
            await close()


class ClientReplyEvents:
    """Exclude provider citation payloads before ChatKit validates them.

    Client replies already render checked plain text and links. Citation
    metadata is private and a mismatched SDK annotation shape can interrupt
    the stream before the normal message redactor sees it.
    """

    def __init__(self, result):
        self.result = result

    async def stream_events(self):
        async for event in self.result.stream_events():
            if event.type != "raw_response_event":
                yield event
                continue
            data = event.data
            if data.type == "response.output_text.annotation.added":
                continue
            if data.type == "response.content_part.added" and data.part.type == "output_text":
                part = data.part.model_copy(update={"annotations": []})
                event = replace(event, data=data.model_copy(update={"part": part}))
            elif data.type in ("response.output_item.added", "response.output_item.done") and data.item.type == "message":
                parts = [part.model_copy(update={"annotations": []}) if part.type == "output_text" else part
                         for part in data.item.content]
                event = replace(event, data=data.model_copy(update={"item": data.item.model_copy(update={"content": parts})}))
            yield event


def stream_portal_response(context, result):
    events = unique_message_events(stream_agent_response(context, ClientReplyEvents(result)), lambda: context.generate_id("message"))
    return sanitized_message_events(events, context.request_context)


class RequestEventQueue(asyncio.Queue):
    def __init__(self):
        super().__init__()
        self.readers = set()

    async def get(self):
        reader = asyncio.current_task()
        self.readers.add(reader)
        try:
            return await super().get()
        finally:
            self.readers.discard(reader)

    async def close(self):
        # ChatKit's merge iterator leaves a queue reader running when the model
        # stream raises. Cancel and await only readers owned by this request.
        readers = list(self.readers)
        for reader in readers:
            reader.cancel()
        if readers:
            await asyncio.gather(*readers, return_exceptions=True)


class PortalAgentContext(AgentContext):
    _events: RequestEventQueue = PrivateAttr(default_factory=RequestEventQueue)

    async def close_stream(self):
        await self._events.close()
