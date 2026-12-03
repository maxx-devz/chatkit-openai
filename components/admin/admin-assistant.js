"use client";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";

import aocIcon from "@/aoc-icon.png";
import { assistantHistoryKey } from "@/lib/admin-assistant-window";
import styles from "./admin-assistant.module.css";
import { openaiIssue, providerBillingUrl } from "@/lib/openai-issues";
import AdminAssistantComposer, {WidgetText} from "./admin-assistant-composer";
import AdminAssistantDashboard, {
  AdminOutputCard,
} from "./admin-assistant-dashboard";
import {validOutput} from "@/lib/assistant-output-format";
import {widgetById} from "@/lib/admin-assistant-widgets";
import {normalizeAdminDashboardView} from "@/lib/admin-dashboard-view";
import {adminOutputReference, savedAdminOutputsForRequest, boundedAdminRequestHistory} from "@/lib/admin-assistant-context";

const STARTERS = [
  "Give me a concise operations summary for the selected client.",
  "What should I check before enabling a client's AI Assistant?",
  "Suggest a safe monthly usage policy for our client portal.",
];

const MAX_HISTORY_SESSIONS = 30;
const MAX_HISTORY_MESSAGES = 40;
function widgetConfirmation(text = "") {
  return text
    .replace(
      /^Your widget is ready (?:in the dashboard )?(?:above|below)\./i,
      "Your generated output is ready to view."
    )
    .replace(
      /^Your verified project-hours widget is ready (?:above|below)\./i,
      "Your project-hours report is ready to view."
    )
    .replace(
      "See the widget below for details.",
      "Open the report card for details."
    )
    .replace(
      "See the widget below.",
      "Open the preview for details."
    )
    .replace(
      "See the notice below",
      "Open the preview"
    );
}

const PAUSED_RESPONSE_MESSAGE =
  "Response paused. Choose Retry response to try again.";

function messageId() {
  return globalThis.crypto?.randomUUID?.()
    || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function sessionId() {
  return `admin-session-${messageId()}`;
}

function createSession(overrides = {}) {
  return {
    id: sessionId(),
    title: "New conversation",
    clientSlug: "",
    updatedAt: new Date().toISOString(),
    messages: [],
    ...overrides,
  };
}

function normalizeHistory(value) {
  if (!Array.isArray(value)) return [];

  return value.slice(0, MAX_HISTORY_SESSIONS).flatMap((candidate) => {
    if (!candidate || typeof candidate !== "object") return [];
    const messages = Array.isArray(candidate.messages)
      ? candidate.messages.slice(-MAX_HISTORY_MESSAGES).flatMap((message) => {
          const interrupted = message?.role === "assistant"
            && (message?.paused === true
              || (typeof message?.errorMessage === "string" && message.errorMessage.trim()));
          if (
            (message?.role !== "user" && message?.role !== "assistant")
            || typeof message?.content !== "string"
            || (!message.content.trim() && !interrupted)
          ) return [];

          return [{
            id: typeof message.id === "string" ? message.id.slice(0, 100) : messageId(),
            role: message.role,
            content: validOutput(message.dashboard)?widgetConfirmation(message.content.slice(0,12000)):message.content.slice(0,12000),
            ...(widgetById(message.widgetType)?{widgetType:message.widgetType}:{}),
            ...(Array.isArray(message.attachments)?{attachments:message.attachments.slice(0,3).filter(f=>typeof f?.name==="string").map(f=>({name:f.name.slice(0,180)}))}:{}),
            ...(message.role==="assistant"&&validOutput(message.dashboard)?{dashboard:message.dashboard}:{}),
            ...(message.paused === true ? { paused: true } : {}),
            ...(typeof message.errorMessage === "string" && message.errorMessage.trim()
              ? { errorMessage: message.errorMessage.trim().slice(0, 500) }
              : {}),
            ...(typeof message.errorCode === "string" ? { errorCode: message.errorCode.slice(0, 80) } : {}),
          }];
        })
      : [];
    const id = typeof candidate.id === "string" && candidate.id
      ? candidate.id.slice(0, 100)
      : sessionId();

    return [{
      id,
      title: typeof candidate.title === "string" && candidate.title.trim()
        ? candidate.title.trim().slice(0, 70)
        : "New conversation",
      customTitle: candidate.customTitle === true,
      ...(normalizeAdminDashboardView(candidate.dashboardView)?{dashboardView:normalizeAdminDashboardView(candidate.dashboardView)}:{}),
      clientSlug: typeof candidate.clientSlug === "string"
        ? candidate.clientSlug.slice(0, 50)
        : "",
      updatedAt: typeof candidate.updatedAt === "string"
        ? candidate.updatedAt
        : new Date().toISOString(),
      messages,
    }];
  });
}

function compactEmptySessions(sessions) {
  const emptyContexts = new Set();
  return sessions.filter((session) => {
    if (session.messages.length) return true;
    const contextKey = session.clientSlug || "__all_aoc__";
    if (emptyContexts.has(contextKey)) return false;
    emptyContexts.add(contextKey);
    return true;
  });
}

function historyDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date);
}

function completedRequestHistory(messages) {
  const history = [];

  for (let index = 0; index + 1 < messages.length; index += 2) {
    const userMessage = messages[index];
    const assistantMessage = messages[index + 1];
    const userContent = typeof userMessage?.content === "string"
      ? userMessage.content.trim()
      : "";
    let assistantContent = typeof assistantMessage?.content === "string"
      ? assistantMessage.content.trim()
      : "";

    if (
      userMessage?.role !== "user"
      || assistantMessage?.role !== "assistant"
    ) {
      break;
    }

    // Interrupted or failed responses stay visible in the UI, but should not
    // be sent back to OpenAI as if they were completed answers.
    if (
      !userContent
      || !assistantContent
      || assistantMessage.pending
      || assistantMessage.paused
      || assistantMessage.errorMessage
    ) {
      continue;
    }

    const reference = adminOutputReference(assistantMessage.dashboard);
    if (reference) {
      assistantContent = widgetConfirmation(assistantContent)
        .slice(0, 12000 - reference.length) + reference;
    }
    history.push(
      { role: "user", content: userContent },
      { role: "assistant", content: assistantContent },
    );
  }

  return boundedAdminRequestHistory(history);
}

function pauseMessages(messages, assistantMessageId) {
  return messages.map((message) => {
    if (message.id !== assistantMessageId) return message;

    const partial = typeof message.content === "string"
      ? message.content.trim()
      : "";
    return {
      ...message,
      content: partial
        ? `${partial}\n\n${PAUSED_RESPONSE_MESSAGE}`
        : PAUSED_RESPONSE_MESSAGE,
      pending: false,
      paused: true,
    };
  });
}

async function readJsonLines(response, onEvent) {
  if (!response.body) throw new Error("The server returned an empty response.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let receivedDone = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        onEvent(event);
        receivedDone ||= event.type === "done";
      }
      if (done) break;
    }
    if (buffer.trim()) {
      const event = JSON.parse(buffer);
      onEvent(event);
      receivedDone ||= event.type === "done";
    }
  } finally {
    if (!receivedDone) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }

  if (!receivedDone) throw new Error("The response ended before it was complete.");
}

const processingLabels = {
  thinking: "Preparing request",
  reasoning_preview: "Starting local reasoning preview",
  reasoning: "Processing request",
  planning_sources: "Selecting sources",
  retrieving: "Reading connected sources",
  designing: "Building the preview",
  drafting: "Writing response",
  retrying: "Recovering the response",
};

function AdminMessage({
  message,
  onRetry,
  onOpenWidget,
  provider,
  activity,
}) {
  const isUser = message.role === "user";
  const shownContent=validOutput(message.dashboard)?widgetConfirmation(message.content):message.content;
  const canRetry = !isUser && !message.pending && (message.paused || message.errorMessage);
  const issue = message.errorCode ? openaiIssue({ code: message.errorCode }, provider) : null;

  return (
    <div className={`${styles.messageRow} ${isUser ? styles.userRow : styles.assistantRow}`}>
      {!isUser ? (
        <span className={styles.messageAvatar}>
          <Image src={aocIcon} alt="AOC" width={24} height={24} />
        </span>
      ) : null}
      <div className={styles.messageBubble}>
        <span className={styles.messageAuthor}>{isUser ? "You" : "AOC Admin Assistant"}</span>
        {!isUser && message.pending && (
          <p className={styles.inlineActivity} role="status">
            <span className={styles.reasoningSpinner} aria-hidden="true" />
            {processingLabels[activity?.phase] ?? processingLabels.thinking}
          </p>
        )}
        {!isUser && activity?.summaries.length > 0 && (
          <details className={styles.reasoningPanel}>
            <summary className={styles.reasoningHeading}>Reasoning summary</summary>
            <div className={styles.reasoningContent}>
              {activity.summaries.map(segment => <p key={segment}>{segment}</p>)}
            </div>
          </details>
        )}
        {(shownContent || activity?.provisional) && (
          <p className={activity?.provisional && message.pending ? styles.provisionalAnswer : undefined}>
            {isUser ? <WidgetText text={shownContent} /> : shownContent || activity?.provisional}
          </p>
        )}
        {isUser&&message.attachments?.length>0&&<ul aria-label="Message attachments">{message.attachments.map((file,i)=><li key={i}>{file.name}</li>)}</ul>}
        {!isUser &&
  validOutput(message.dashboard) &&
  !message.pending &&
  !message.paused &&
  !message.errorMessage && (
    <AdminOutputCard
      output={message.dashboard}
      onOpen={onOpenWidget}
    />
  )}
        {message.errorMessage ? <p role="alert">{message.errorMessage}</p> : null}
        {issue?.billing ? <a href={providerBillingUrl(provider)} target="_blank" rel="noreferrer">Open {provider === "openrouter" ? "OpenRouter credits" : "OpenAI billing"}</a> : null}
        {canRetry ? (
          <div className={styles.interruptedMessage}>
            {!message.errorMessage ? <span>This response is paused.</span> : null}
            <button type="button" onClick={() => onRetry(message.id)} disabled={!onRetry}>
              {issue?.retryLabel || "Retry response"}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function AdminAssistant({ clients = [], historyOwnerId = "unassigned", embedded = false, visible = true }) {
  const historyStorageKey = assistantHistoryKey(historyOwnerId);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [activity, setActivity] = useState(null);
  const conversationRef = useRef(null);
  const followLatest = useRef(true);
  const [messages, setMessages] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [activeSessionId, setActiveSessionId] = useState("");
  const [historyReady, setHistoryReady] = useState(false);
  const [input, setInput] = useState("");
  const [clientSlug, setClientSlug] = useState("");
  const [savedModel, setSavedModel] = useState("");
  const [provider, setProvider] = useState("openai");
  const blockedProvider = embedded && provider !== "openai";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [renamingSessionId, setRenamingSessionId] = useState("");
  const [renameValue, setRenameValue] = useState("");
  const activeRequestRef = useRef(null);
  const dashboardRef = useRef(null);
  const attachmentCache = useRef(new Map());

  const selectedClient = useMemo(
    () => clients.find((client) => client.slug === clientSlug) || null,
    [clients, clientSlug],
  );

  function persistHistory(nextSessions) {
    try {
      window.localStorage.setItem(
        historyStorageKey,
        JSON.stringify(nextSessions.slice(0, MAX_HISTORY_SESSIONS)),
      );
    } catch {
      // Browser storage may be disabled or full; the current session still works.
    }
  }

  useEffect(() => {
    let stored = [];
    try {
      stored = compactEmptySessions(
        normalizeHistory(JSON.parse(window.localStorage.getItem(historyStorageKey) || "[]")),
      );
    } catch {
      stored = [];
    }

    const nextSessions = stored.length ? stored : [createSession()];
    // Defer hydration updates until after the effect subscription is
    // established. This also avoids a synchronous cascading render under
    // React's hooks lint rules.
    queueMicrotask(() => {
      setSessions(nextSessions);
      setActiveSessionId(nextSessions[0].id);
      setMessages(nextSessions[0].messages);
      setClientSlug(nextSessions[0].clientSlug);
      setHistoryReady(true);
    });
  }, [historyStorageKey]);

  useEffect(() => {
    if (!historyReady || !activeSessionId) return;

    queueMicrotask(() => {
      setSessions((current) => {
        const updated = current.map((session) => {
          if (session.id !== activeSessionId) return session;
          const firstUserMessage = messages.find((message) => message.role === "user");
          return {
            ...session,
            title: session.customTitle
              ? session.title
              : firstUserMessage?.content?.trim().slice(0, 70) || "New conversation",
            clientSlug,
            messages: messages.slice(-MAX_HISTORY_MESSAGES),
            updatedAt: new Date().toISOString(),
          };
        });
        try {
          window.localStorage.setItem(historyStorageKey, JSON.stringify(updated.slice(0, MAX_HISTORY_SESSIONS)));
        } catch {
          // Browser storage may be disabled or full; the current session still works.
        }
        return updated;
      });
    });
  }, [activeSessionId, clientSlug, historyReady, messages, historyStorageKey]);

  useEffect(() => {
    let active = true;
    const refresh = () => fetch("/api/admin/provider-settings", { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((payload) => {
        if (!active || !payload) return;
        setProvider(payload.activeProvider);
        setSavedModel(payload.providers.find((item) => item.id === payload.activeProvider)?.model || "");
      }).catch(() => {});
    refresh();
    window.addEventListener("aoc:provider-settings-changed", refresh);
    return () => { active = false; window.removeEventListener("aoc:provider-settings-changed", refresh); };
  }, []);

  useEffect(() => () => { activeRequestRef.current?.controller.abort(); activeRequestRef.current = null; }, []);
  useEffect(() => {
    const node = conversationRef.current;
    if (visible && node?.clientHeight && followLatest.current) node.scrollTop = node.scrollHeight;
  }, [messages, activity, visible]);

  function trackConversationScroll(event) {
    const node = event.currentTarget;
    followLatest.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
  }

  function chooseClient(value) {
    if (value === clientSlug) return;
    const existingSession = sessions.find((session) => session.clientSlug === value);
    if (existingSession) {
      selectSession(existingSession);
      return;
    }
    startNewSession(value);
  }

  function startNewSession(nextClientSlug = "") {
    setActivity(null);
    followLatest.current = true;
    const activeSession = sessions.find((session) => session.id === activeSessionId);
    if (
      activeSession
      && !activeSession.messages.length
      && activeSession.clientSlug === nextClientSlug
    ) return;
    cancelActiveRequest();
    const nextSession = createSession({ clientSlug: nextClientSlug });
    setSessions((current) => [nextSession, ...current].slice(0, MAX_HISTORY_SESSIONS));
    setActiveSessionId(nextSession.id);
    setClientSlug(nextClientSlug);
    setMessages([]);
    setInput("");
    setError("");
  }

  function selectSession(session) {
    setActivity(null);
    followLatest.current = true;
    const pausedRequest = cancelActiveRequest();
    const nextMessages = pausedRequest?.sessionId === session.id
      ? pausedRequest.messages
      : session.messages || [];
    setActiveSessionId(session.id);
    setClientSlug(session.clientSlug || "");
    setMessages(nextMessages);
    setHistoryOpen(false);
    setInput("");
    setError("");
  }

  function beginRenameSession(session) {
    setRenamingSessionId(session.id);
    setRenameValue(session.title);
  }

  function saveSessionName(sessionIdToRename) {
    const nextTitle = renameValue.trim().slice(0, 70);
    if (!nextTitle) return;
    let nextSessions;
    setSessions((current) => {
      nextSessions = current.map((session) => (
        session.id === sessionIdToRename
          ? { ...session, title: nextTitle, customTitle: true }
          : session
      ));
      persistHistory(nextSessions);
      return nextSessions;
    });
    setRenamingSessionId("");
    setRenameValue("");
  }

  function deleteSession(sessionIdToDelete) {
    const target = sessions.find((session) => session.id === sessionIdToDelete);
    if (!target || !target.messages.length) return;

    const approved = window.confirm(
      `Delete “${target.title}”? This conversation cannot be recovered.`,
    );
    if (!approved) return;

    const pausedRequest = cancelActiveRequest();
    const remaining = sessions
      .filter((session) => session.id !== sessionIdToDelete)
      .map((session) => (
        pausedRequest?.sessionId === session.id && pausedRequest.messages
          ? { ...session, messages: pausedRequest.messages }
          : session
      ));
    const nextSessions = remaining.length ? remaining : [createSession({ clientSlug })];
    persistHistory(nextSessions);
    setSessions(nextSessions);

    if (sessionIdToDelete === activeSessionId) {
      setActiveSessionId(nextSessions[0].id);
      setMessages(nextSessions[0].messages);
      setClientSlug(nextSessions[0].clientSlug || "");
    }
    setError("");
  }

  function clearAdminHistory() {
    setActivity(null);
    followLatest.current = true;
    const savedCount = sessions.filter((session) => session.messages.length).length;
    if (!savedCount) return;

    const approved = window.confirm(
      `Delete all ${savedCount} saved admin conversation${savedCount === 1 ? "" : "s"}? This cannot be undone.`,
    );
    if (!approved) return;

    cancelActiveRequest();
    const nextSession = createSession({ clientSlug });
    persistHistory([nextSession]);
    setSessions([nextSession]);
    setActiveSessionId(nextSession.id);
    setMessages([]);
    setError("");
  }

  function cancelActiveRequest() {
    const activeRequest = activeRequestRef.current;
    if (!activeRequest) return;

    const pausedMessages = activeRequest.sessionId === activeSessionId
      ? pauseMessages(messages, activeRequest.assistantMessageId)
      : null;
    activeRequest.controller.abort();
    activeRequestRef.current = null;
    setBusy(false);
    setActivity(null);
    if (pausedMessages) setMessages(pausedMessages);
    let nextSessions;
    setSessions((current) => {
      nextSessions = current.map((session) => (
        session.id === activeRequest.sessionId
          ? {
              ...session,
              messages: pauseMessages(session.messages, activeRequest.assistantMessageId),
              updatedAt: new Date().toISOString(),
            }
          : session
      ));
      persistHistory(nextSessions);
      return nextSessions;
    });

    return {
      sessionId: activeRequest.sessionId,
      messages: pausedMessages,
    };
  }

  function sendMessage(rawContent, { retryAssistantId = "", attachments = [], widgetType = "" } = {}) {
    const content = rawContent.trim();
    if (!content || activeRequestRef.current || busy || blockedProvider) return false;

    const retryIndex = retryAssistantId
      ? messages.findIndex((message) => message.id === retryAssistantId)
      : -1;
    const retryUserMessage = retryIndex > 0 ? messages[retryIndex - 1] : null;
    const retrying = Boolean(
      retryUserMessage?.role === "user"
      && messages[retryIndex]?.role === "assistant"
      && (messages[retryIndex]?.paused || messages[retryIndex]?.errorMessage),
    );
    const baseMessages = retrying
      ? messages.filter((message) => message.id !== retryUserMessage.id && message.id !== retryAssistantId)
      : messages;
    const userMessage = { id: messageId(), role: "user", content,
      ...(widgetType?{widgetType}:{}),...(attachments.length?{attachments:attachments.map(file=>({name:file.name}))}:{}) };
    if(attachments.length){attachmentCache.current.set(userMessage.id,attachments);while(attachmentCache.current.size>3)attachmentCache.current.delete(attachmentCache.current.keys().next().value);}
    const assistantMessageId = messageId();
    const requestId = messageId();
    const controller = new AbortController();
    const requestMessages = [
      ...completedRequestHistory(baseMessages),
      { role: "user", content: userMessage.content },
    ];

    setInput("");
    setError("");
    setBusy(true);
    followLatest.current = true;
    setActivity({ messageId: assistantMessageId, phase: "thinking", summaries: [], provisional: "" });
    setMessages((current) => {
      const next = retrying
        ? current.filter((message) => message.id !== retryUserMessage.id && message.id !== retryAssistantId)
        : current;
      return [...next, userMessage, {
        id: assistantMessageId,
        role: "assistant",
        content: "",
        pending: true,
      }];
    });

    activeRequestRef.current = {
      id: requestId,
      controller,
      sessionId: activeSessionId,
      userMessageId: userMessage.id,
      assistantMessageId,
    };

    const previewRequested = process.env.NODE_ENV === "development"
      && new URLSearchParams(window.location.search).get("reasoningPreview") === "1";
    const payload={messages:requestMessages,...(previewRequested?{reasoningPreview:true}:{}),...(embedded?{operationalContext:true}:{}),...(clientSlug?{clientSlug}:{}),...(widgetType?{widgetType}:{})};
    const payloadBytes = new TextEncoder().encode(JSON.stringify(payload)).byteLength;
    const savedOutputs = savedAdminOutputsForRequest(baseMessages, Math.max(0, 280000 - payloadBytes));
    if (savedOutputs.length) payload.savedOutputs = savedOutputs;
    let requestBody=JSON.stringify(payload);
    if(attachments.length){requestBody=new FormData();requestBody.append("payload",JSON.stringify(payload));for(const file of attachments)requestBody.append("files",file);}
    fetch("/api/admin/assistant", {
      method: "POST",
      ...(attachments.length?{}:{headers:{"Content-Type":"application/json"}}),
      body: requestBody,
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          const diagnostic = payload?.diagnostic?.requestId
            ? ` (Request ID: ${payload.diagnostic.requestId})`
            : "";
          throw Object.assign(new Error(`${payload?.error || "The assistant could not respond."}${diagnostic}`), { code: payload?.code });
        }
        return response;
      })
      .then(async (response) => {
        let receivedText = "";
        let receivedDashboard = null;
        let needsWidgetData = false;
        await readJsonLines(response, (event) => {
          if (activeRequestRef.current?.id !== requestId) return;
          if (event.type === "status" && Object.hasOwn(processingLabels, event.phase)) {
            setActivity(current => ({ ...current, phase: event.phase,
              ...(event.phase === "designing" || event.phase === "planning_sources" || event.phase === "retrieving"
                ? { summaries: [], provisional: "" } : {}) }));
          }
          if (event.type === "reasoning_summary" && typeof event.text === "string") {
            const text = event.text.trim().slice(0, 4000);
            setActivity(current => !current || !text || current.summaries.includes(text) || current.summaries.length >= 6
              ? current : { ...current, summaries: [...current.summaries, text] });
          }
          if (event.type === "provisional" && typeof event.text === "string") {
            setActivity(current => ({ ...current, provisional: event.text.slice(0, 100000),
              ...(event.resetSummary ? { summaries: [] } : {}) }));
          }
          if (event.type === "delta" && typeof event.delta === "string") {
            receivedText += event.delta;
            setActivity(current => ({ ...current, provisional: "" }));
          }
          if (
              event.type === "dashboard" &&
              validOutput(event.output)
            ) {
            receivedDashboard = event.output;
            needsWidgetData = event.output.needsData === true;
          }
          if (event.type === "error") {
            const reference = typeof event.reference === "string" ? ` (Request reference: ${event.reference})` : "";
            throw Object.assign(new Error(`${event.message || "The response stream failed."}${reference}`), { code: event.code });
          }
          if (event.type === "done") {
            if (typeof event.model === "string") setSavedModel(event.model);
            setActivity(current => ({ ...current, provisional: "", phase: "" }));
            setMessages(current => current.map(message => message.id === assistantMessageId ? {
              ...message,
              content: receivedText
                ? (receivedDashboard ? widgetConfirmation(receivedText) : receivedText)
                : receivedDashboard
                  ? (needsWidgetData ? "More data is needed. Open the preview for details." : "Your generated output is ready to view.")
                  : "No response returned.",
              pending: false,
              ...(receivedDashboard ? { dashboard: receivedDashboard } : {}),
            } : message));
          }
        });
      })
      .catch((requestError) => {
        if (activeRequestRef.current?.id !== requestId) return;
        const message = requestError.message || "The assistant could not respond.";
        setActivity(null);
        setMessages((current) => current.map((candidate) => (
          candidate.id === assistantMessageId
            ? {
                ...candidate,
                pending: false,
                errorMessage: message,
                errorCode: requestError.code || "",
              }
            : candidate
        )));
        setError("");
      })
      .finally(() => {
        if (activeRequestRef.current?.id !== requestId) return;
        activeRequestRef.current = null;
        setBusy(false);
        window.dispatchEvent(new Event("aoc:ai-usage-changed"));
      });
    return true;
  }

  function retryMessage(assistantMessageId) {
    const index = messages.findIndex((message) => message.id === assistantMessageId);
    const previous = index > 0 ? messages[index - 1] : null;
    if (
      previous?.role !== "user"
      || messages[index]?.role !== "assistant"
      || (!messages[index]?.paused && !messages[index]?.errorMessage)
    ) return;

    setError("");
    const files=attachmentCache.current.get(previous.id)||[];
    if(previous.attachments?.length&&!files.length){setInput(previous.content);setError("Reattach the original files before retrying this message; file contents are not saved in browser history.");return;}
    sendMessage(previous.content, {retryAssistantId:assistantMessageId,attachments:files,widgetType:previous.widgetType||""});
  }

  return (
    <section className={`${styles.card} ${embedded ? styles.embedded : ""}`} id="assistant" aria-labelledby={embedded ? undefined : "admin-assistant-title"}>
      <header className={styles.header}>
        {!embedded && <div className={styles.heading}>
          <span className={styles.headingIcon}>
            <Image src={aocIcon} alt="" width={30} height={30} />
          </span>
          <div>
            <p>Internal operations</p>
            <h2 id="admin-assistant-title">AOC Admin Assistant</h2>
            <span>Ask about portal operations, client controls, and approved knowledge.</span>
          </div>
        </div>
        }
        <div className={styles.contextControls}>
          <label>
            <span>Client context</span>
            <select value={clientSlug} onChange={(event) => chooseClient(event.target.value)}>
              <option value="">All AOC operations</option>
              {clients.map((client) => (
                <option key={client.slug} value={client.slug}>{client.name}</option>
              ))}
            </select>
          </label>
        </div>
      </header>
      {blockedProvider && <p className={styles.notice} role="status">Expanded operations context is approved for OpenAI only. Select your saved OpenAI connection in AI Usage to continue. Your history stays private here.</p>}
      <div className={styles.contextBar}>
        <p className={styles.modelStatus}>Active: {savedModel || "Configure a provider in Access & Security"}</p>
        {embedded && <button type="button" className={styles.historyToggle} aria-expanded={historyOpen}
          aria-controls="admin-assistant-history" onClick={() => setHistoryOpen(value => !value)}>{historyOpen ? "Hide history" : "Conversation history"}</button>}
      </div>

      <div className={`${styles.body} ${historyOpen ? styles.historyExpanded : ""}`}>
        <aside id="admin-assistant-history" className={styles.history} aria-label="Previous admin conversations">
          <div className={styles.historyHeader}>
            <div><span>Workspace</span><h3>Conversation history</h3></div>
            <div className={styles.historyActions}>
              <button
                className={styles.clearHistory}
                type="button"
                onClick={clearAdminHistory}
                disabled={!sessions.some((session) => session.messages.length)}
              >
                Clear
              </button>
              <button type="button" onClick={() => startNewSession(clientSlug)} aria-label="Start a new conversation">+</button>
            </div>
          </div>
          <div className={styles.historyList}>
            {sessions.map((session) => (
              <div
                className={session.id === activeSessionId ? styles.activeSession : ""}
                key={session.id}
              >
                {renamingSessionId === session.id ? (
                  <form className={styles.renameSessionForm} onSubmit={(event) => {
                    event.preventDefault();
                    saveSessionName(session.id);
                  }}>
                    <input
                      autoFocus
                      maxLength={70}
                      value={renameValue}
                      onChange={(event) => setRenameValue(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") setRenamingSessionId("");
                      }}
                      aria-label="Conversation name"
                    />
                    <button type="submit" disabled={!renameValue.trim()}>Save</button>
                    <button type="button" onClick={() => setRenamingSessionId("")}>Cancel</button>
                  </form>
                ) : (
                  <>
                    <button className={styles.sessionSelect} type="button" onClick={() => selectSession(session)}>
                      <strong>{session.title}</strong>
                      <small>{session.clientSlug ? clients.find((client) => client.slug === session.clientSlug)?.name || session.clientSlug : "All AOC operations"} · {historyDate(session.updatedAt)}</small>
                    </button>
                    <div className={styles.sessionActions}>
                      <button
                        className={styles.renameSession}
                        type="button"
                        onClick={() => beginRenameSession(session)}
                        aria-label={`Rename ${session.title}`}
                        title="Rename conversation"
                      >
                        &#9998;
                      </button>
                      {session.messages.length ? (
                        <button
                          className={styles.deleteSession}
                          type="button"
                          onClick={() => deleteSession(session.id)}
                          aria-label={`Delete ${session.title}`}
                          title="Delete conversation"
                        >
                          &times;
                        </button>
                      ) : null}
                    </div>
                  </>
                )}
              </div>
            ))}
            {!sessions.length ? <p className={styles.noHistory}>No previous conversations.</p> : null}
          </div>
          <p className={styles.historyNote}>Saved in this browser for this administrator.</p>
        </aside>

        <div className={styles.chatColumn}>
        <div ref={conversationRef} className={styles.conversation} onScroll={trackConversationScroll} aria-label="Conversation">
          {!messages.length ? (
            <div className={styles.emptyState}>
              <span className={styles.emptyIcon}><Image src={aocIcon} alt="" width={42} height={42} /></span>
              <h3>What would you like to review?</h3>
              <p>
                {selectedClient
                  ? `You are asking with ${selectedClient.name}'s approved context.`
                  : "Use this private workspace for AOC-level operational questions."}
              </p>
              <div className={styles.starters}>
                {STARTERS.map((starter) => (
                  <button key={starter} type="button" onClick={() => setInput(starter)}>{starter}</button>
                ))}
              </div>
            </div>
          ) : messages.map((message) => (
            <AdminMessage
              activity={activity?.messageId === message.id ? activity : null}
              key={message.id}
              message={message}
              onRetry={blockedProvider ? null : retryMessage}
              onOpenWidget={(id, trigger) =>
  dashboardRef.current?.open(id, trigger)
}
              provider={provider}
            />
          ))}
        </div>

          {error ? (
            <p className={styles.error} role="alert">
              {error}
            </p>
          ) : null}

          {historyReady ? (
            <AdminAssistantComposer
              key={activeSessionId}
              value={input}
              onChange={setInput}
              onSend={sendMessage}
              onStop={cancelActiveRequest}
              busy={busy}
              disabled={blockedProvider}
              provider={provider}
            />
          ) : (
            <p role="status">
              Loading your admin workspace...
            </p>
          )}

          <p className={styles.privacyNote}>
            Private admin session · Responses are not
            saved to a client workspace.
          </p>

        </div>

        <AdminAssistantDashboard
          ref={dashboardRef}
          key={activeSessionId + "-dashboard"}
          messages={messages}
        />

      </div>
    </section>
  );
}
