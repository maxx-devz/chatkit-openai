// These SSE comments are ignored by ChatKit, while the client portal can read
// them from the same response stream without another request or polling.
const MARKER = ": aoc-workflow ";
const REPLY_TYPES = new Set([
  "threads.create",
  "threads.add_user_message",
  "threads.retry_after_item",
]);

export function isReplyRequest(payload) {
  return REPLY_TYPES.has(payload?.type);
}

export function workflowMarker(stage) {
  return `${MARKER}${stage}\n\n`;
}

export function streamWithWorkflow(run) {
  const encoder = new TextEncoder();
  let reader;
  let canceled = false;
  const stream = new ReadableStream({
    async start(controller) {
      const send = (stage) => {
        if (!canceled) controller.enqueue(encoder.encode(workflowMarker(stage)));
      };
      const sendError = (message) => {
        if (!canceled) controller.enqueue(encoder.encode(`data: ${JSON.stringify({
          type: "error", message, allow_retry: true,
        })}\n\n`));
      };
      send("access");
      try {
        const response = await run(send);
        if (!response.ok || !response.headers.get("content-type")?.startsWith("text/event-stream") || !response.body) {
          const details = await response.json().catch(() => ({}));
          sendError(details.error || "The assistant could not connect. Please try again.");
          return;
        }
        reader = response.body.getReader();
        while (!canceled) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!canceled) controller.enqueue(value);
        }
      } catch (error) {
        if (!canceled) console.error("ChatKit workflow stream failed", { name: error?.name });
        sendError("The assistant connection was interrupted. Please try again.");
      } finally {
        if (!canceled) controller.close();
      }
    },
    cancel() {
      canceled = true;
      void reader?.cancel();
    },
  });
  return new Response(stream, {
    headers: { "Cache-Control": "private, no-store", "X-Accel-Buffering": "no", "Content-Type": "text/event-stream; charset=utf-8" },
  });
}

export async function isReplyFetch(input, init) {
  try {
    const body = init?.body ?? (input instanceof Request ? await input.clone().text() : null);
    return typeof body === "string" && isReplyRequest(JSON.parse(body));
  } catch {
    return false;
  }
}

function hasVisibleReply(event) {
  const hasText = (value) => typeof value === "string" && Boolean(value.trim());
  if (event.type === "thread.item.updated") {
    const update = event.update;
    if (update?.type === "assistant_message.content_part.text_delta") return hasText(update.delta);
    if (["assistant_message.content_part.added", "assistant_message.content_part.done"].includes(update?.type)) {
      return hasText(update.content?.text);
    }
  }
  if (event.type === "thread.item.added" || event.type === "thread.item.done") {
    return (event.item?.type === "assistant_message" && event.item.content?.some((part) => hasText(part.text)))
      || (event.item?.type === "widget" && Boolean(event.item.widget));
  }
  return false;
}

export function observeWorkflowStream(response, onStage, onError = () => {}) {
  if (!response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) {
    return response;
  }
  const decoder = new TextDecoder();
  let pending = "";
  let replyStarted = false;
  let completed = false;
  let discardLine = false;
  const maxLineLength = 65_536;
  const stream = response.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      // Observe errors throughout the reply before ChatKit handles the same bytes.
      // ChatKit displays their safe server message; the portal must not add a
      // contradictory generic connection error above it.
      if (completed) { controller.enqueue(chunk); return; }
      pending += decoder.decode(chunk, { stream: true });
      let end;
      while ((end = pending.indexOf("\n")) !== -1) {
        const line = pending.slice(0, end).replace(/\r$/, "");
        pending = pending.slice(end + 1);
        if (discardLine) { discardLine = false; continue; }
        try {
          if (line.startsWith(MARKER)) {
            const stage = line.slice(MARKER.length);
            if (!replyStarted && stage !== "stream") onStage(stage);
          } else if (line.startsWith("data: ") && line.length <= maxLineLength) {
            const event = JSON.parse(line.slice(6));
            if (event.type === "error" && typeof event.message === "string" && event.message.trim() && event.message.length <= 2000) {
              completed = true;
              onError(event.message);
            } else if (!replyStarted && hasVisibleReply(event)) {
              replyStarted = true;
              onStage("stream");
            }
          }
        } catch { /* Invalid events or UI observers must not interrupt chat. */ }
        if (completed) { pending = ""; break; }
      }
      // Bound incomplete lines without interpreting their continuation as a new event.
      if (pending.length > maxLineLength) { pending = ""; discardLine = true; }
      controller.enqueue(chunk);
    },
  }));
  return new Response(stream, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}
