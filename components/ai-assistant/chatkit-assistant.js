"use client";

import { ChatKit, useChatKit } from "@openai/chatkit-react";
import Script from "next/script";
import {useAssistantAccess} from "./use-assistant-access";
import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_COUNT, UPLOAD_ACCEPT } from "@/lib/chatkit-uploads";
import { isReplyFetch, observeWorkflowStream } from "@/lib/chatkit-workflow";
import { PORTAL_CONFIG } from "@/config/portal";
import {
  ClientAiWorkflowProvider,
  createClientAiWorkflowStore,
  useClientAiWorkflowActions,
} from "@/components/portal/client-ai-workflow-store";
import ClientAiWorkflowCard from "@/components/portal/client-ai-workflow-card";
import styles from "./chatkit-assistant.module.css";
import AssistantOutputPanel from "./assistant-output-panel";
import {OUTPUT_ID} from "@/lib/assistant-output-format";

const CONVERSATION_SIDEBAR_DEFAULT = 188;
const CONVERSATION_SIDEBAR_MIN = 176;
const CONVERSATION_SIDEBAR_MAX = 420;
const CONVERSATION_SIDEBAR_COLLAPSE_AT = 112;

function conversationDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date);
}

function ConversationSidebar({ activeId, collapsed, mode, onDelete, onNew, onRename, onSelect, onReload, state }) {
  const [editingId, setEditingId] = useState("");
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");

  function beginRename(conversation) {
    setEditingId(conversation.id);
    setTitle(conversation.title);
    setActionError("");
  }

  async function saveRename(event) {
    event.preventDefault();
    const nextTitle = title.trim();
    if (!editingId || !nextTitle || saving) return;
    setSaving(true);
    setActionError("");
    try {
      await onRename(editingId, nextTitle);
      setEditingId("");
    } catch (error) {
      setActionError(error.message || "The conversation could not be renamed.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <aside className={`${styles.conversationSidebar} ${collapsed ? styles.conversationSidebarCollapsed : ""}`} aria-label="Conversation history">
      <div className={styles.conversationHeader}>
        <div><span>{mode === "work" ? "Work questions" : "General chat"}</span><h3>Conversations</h3></div>
        <button type="button" onClick={onNew} aria-label="Start a new conversation" title="New conversation">+</button>
      </div>
      <div className={styles.conversationList}>
        {state.loading ? <p className={styles.conversationState}>Loading conversations...</p> : null}
        {state.error ? (
          <div className={styles.conversationState} role="alert">
            <span>{state.error}</span>
            <button type="button" onClick={onReload}>Try again</button>
          </div>
        ) : null}
        {!state.loading && !state.error && !state.items.length ? (
          <p className={styles.conversationState}>No saved conversations yet.</p>
        ) : null}
        {state.items.map((conversation) => (
          <div className={`${styles.conversationRow} ${conversation.id === activeId ? styles.activeConversation : ""}`} key={conversation.id}>
            {editingId === conversation.id ? (
              <form className={styles.renameForm} onSubmit={saveRename}>
                <input
                  autoFocus
                  maxLength={100}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") setEditingId("");
                  }}
                  aria-label="Conversation name"
                />
                <button type="submit" disabled={saving || !title.trim()}>Save</button>
                <button type="button" onClick={() => setEditingId("")}>Cancel</button>
              </form>
            ) : (
              <>
                <button className={styles.conversationSelect} type="button" onClick={() => onSelect(conversation.id)}>
                  <strong>{conversation.title}</strong>
                  <small>{conversationDate(conversation.createdAt)}{conversation.messageCount ? ` - ${conversation.messageCount} items` : ""}</small>
                </button>
                <div className={styles.conversationActions}>
                  <button type="button" onClick={() => beginRename(conversation)} aria-label={`Rename ${conversation.title}`} title="Rename conversation">&#9998;</button>
                  <button type="button" onClick={() => onDelete(conversation)} aria-label={`Delete ${conversation.title}`} title="Delete conversation">&times;</button>
                </div>
              </>
            )}
          </div>
        ))}
      </div>
      {actionError ? <p className={styles.sidebarError} role="alert">{actionError}</p> : null}
      <p className={styles.conversationNote}>Saved privately to this client workspace.</p>
    </aside>
  );
}

function ClientLibrary({ onUseChat }) {
  const [state, setState] = useState({ loading: true, items: [], error: "" });
  const [showLink, setShowLink] = useState(false);
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/client-library", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "The document library could not be loaded.");
      setState({ loading: false, items: data.items || [], error: "" });
    } catch (error) { setState((current) => ({ ...current, loading: false, error: error.message })); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function addLink(event) {
    event.preventDefault();
    setSaving(true);
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/client-library", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(form)), cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "The link could not be saved.");
      event.currentTarget.reset();
      setShowLink(false);
      await load();
    } catch (error) { setState((current) => ({ ...current, error: error.message })); }
    finally { setSaving(false); }
  }
  async function remove(item) {
    if (!window.confirm(`Remove "${item.title}" from this client's library?`)) return;
    const response = await fetch("/api/client-library", { method: "DELETE", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: item.id }), cache: "no-store" });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      setState((current) => ({ ...current, error: data.error || "The item could not be removed." }));
      return;
    }
    setState((current) => ({ ...current, items: current.items.filter((entry) => entry.id !== item.id), error: "" }));
  }
  return (
    <div className={styles.library}>
      <div className={styles.libraryIntro}>
        <div><h3>Client knowledge library</h3><p>Permanent files and reference links available across conversations.</p></div>
        <div className={styles.libraryActions}>
          <button type="button" onClick={onUseChat}>Attach in Chat</button>
          <button type="button" onClick={() => setShowLink((value) => !value)}>{showLink ? "Cancel" : "Add link"}</button>
        </div>
      </div>
      <p className={styles.libraryHint}>To store a file, attach it in Chat and say: <strong>Save this to the client library for 2026.</strong></p>
      {showLink && <form className={styles.linkForm} onSubmit={addLink}>
        <label>Title<input name="title" required maxLength={180} /></label>
        <label>HTTPS link<input name="url" type="url" required maxLength={1000} placeholder="https://..." /></label>
        <label className={styles.fullField}>Description<textarea name="description" maxLength={4000} rows={2} /></label>
        <label>Period starts<input name="periodStart" type="date" /></label>
        <label>Period ends<input name="periodEnd" type="date" /></label>
        <button type="submit" disabled={saving}>{saving ? "Saving..." : "Save reference"}</button>
      </form>}
      {state.error && <div className={styles.libraryError} role="alert">{state.error}</div>}
      {state.loading ? <div className={styles.state} role="status">Loading client library...</div>
        : !state.items.length ? <div className={styles.emptyLibrary}><strong>No permanent references yet</strong><span>Chat attachments remain in their conversation until you explicitly save them here.</span></div>
          : <ul className={styles.libraryList}>{state.items.map((item) => <li key={item.id}>
            <div className={styles.fileMark} aria-hidden="true">{item.type === "file" ? "F" : "L"}</div>
            <div className={styles.libraryCopy}>
              <strong>{item.title}</strong>
              <span>{item.filename || item.url}</span>
              <small>{item.periodStart || item.periodEnd ? `${item.periodStart || "Earlier"} to ${item.periodEnd || "present"}` : "No reporting period"}
                {item.type === "file" ? ` - ${item.indexStatus === "ready" ? "Searchable" : item.indexStatus === "not_applicable" ? "Saved; content is not searchable" : "Saved; indexing needs attention"}` : " - Reference link"}</small>
            </div>
            <div className={styles.itemActions}>
              {item.type === "file" ? <a href={item.downloadUrl}>Download</a> : <a href={item.url} target="_blank" rel="noreferrer">Open</a>}
              {item.canRemove ? <button type="button" onClick={() => void remove(item)}>Remove</button> : null}
            </div>
          </li>)}</ul>}
    </div>
  );
}

function ChatSurface({
  activeThreadId,
  appearance,
  clientId,
  clientName,
  domainKey,
  mode,
  nonce,
  onConversationsChanged,
  onOutputsChanged,
  onShowOutput,
  onResponseBusy,
  onThreadChange,
  pageScroll,
  onResumeChat,
  responseBusy,
  refreshAccess,
  threadSelectionVersion,
  uploadsEnabled,
  workflow,
}) {
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const activeWorkflowRef = useRef(null);
  const streamErrorShownRef = useRef(false);
  const abortCleanupRef = useRef(null);
  const finishWorkflow = useCallback((outcome = "complete", requestId = null) => {
    if (requestId && activeWorkflowRef.current !== requestId) return;
    abortCleanupRef.current?.();
    abortCleanupRef.current = null;
    if (activeWorkflowRef.current) workflow?.finish(activeWorkflowRef.current, outcome);
    activeWorkflowRef.current = null;
    onResponseBusy(false);
  }, [onResponseBusy, workflow]);
  const fetchChatKit = useCallback(async (input, init) => {
    const reply = await isReplyFetch(input, init);
    if (reply) streamErrorShownRef.current = false;
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers).forEach((value, name) => headers.set(name, value));
    headers.set("x-aoc-client", clientId);
    headers.set("x-aoc-chat-mode", mode);
    headers.set("x-aoc-workflow", "1");
    if (reply && workflow) {
      if (!activeWorkflowRef.current) activeWorkflowRef.current = workflow.start(mode);
      onResponseBusy(true);
    }
    const requestWorkflowId = reply ? activeWorkflowRef.current : null;
    if (reply && requestWorkflowId) {
      const signal = init?.signal || (input instanceof Request ? input.signal : null);
      if (signal) {
        abortCleanupRef.current?.();
        const onAbort = () => finishWorkflow("cancelled", requestWorkflowId);
        signal.addEventListener("abort", onAbort, { once: true });
        abortCleanupRef.current = () => signal.removeEventListener("abort", onAbort);
        if (signal.aborted) onAbort();
      }
    }
    let response;
    try {
      response = await fetch(input, { ...init, headers, credentials: "same-origin", cache: "no-store" });
    } catch (failure) {
      if (reply) finishWorkflow(failure?.name === "AbortError" ? "cancelled" : "error", requestWorkflowId);
      throw failure;
    }
    if (!response.ok) {
      const data = await response.clone().json().catch(() => ({}));
      setError(data.error || "The assistant could not connect. Please try again.");
      void refreshAccess();
      if (reply) finishWorkflow("error", requestWorkflowId);
    } else {
      setError("");
    }
    if (!reply || !requestWorkflowId || !response.ok) return response;
    return observeWorkflowStream(response, (stage) => {
      if (requestWorkflowId && activeWorkflowRef.current === requestWorkflowId) {
        workflow?.advance(requestWorkflowId, stage);
      }
    }, () => {
      if (activeWorkflowRef.current !== requestWorkflowId) return;
      streamErrorShownRef.current = true;
      setError("");
      finishWorkflow("error", requestWorkflowId);
    });
  }, [clientId, finishWorkflow, mode, onResponseBusy, refreshAccess, workflow]);
  const { control, setThreadId } = useChatKit({
    api: { url: "/api/chatkit", domainKey, fetch: fetchChatKit,
      ...(uploadsEnabled ? { uploadStrategy: { type: "direct", uploadUrl: "/api/chatkit/upload" } } : {}) },
    theme: {
      colorScheme: "light", radius: "soft", density: "normal",
      color: { accent: { primary: appearance?.accent || "#1765ca", level: 2 } },
      typography: { baseSize: 14, fontFamily: 'Consolas, "Liberation Mono", Menlo, monospace', fontFamilyMono: 'Consolas, "Liberation Mono", Menlo, monospace' },
    },
    frameTitle: `${clientName} AI assistant`,
    initialThread: activeThreadId,
    header: { enabled: false },
    history: { enabled: false, showDelete: false, showRename: false },
    startScreen: {
      greeting: mode === "general" ? "What would you like to ask?" : appearance?.greeting || "What can we work on today?",
      prompts: mode === "general" ? [
        { label: "Ask a question", prompt: "I have a question.", icon: "sparkle" },
        { label: "Brainstorm an idea", prompt: "Help me brainstorm an idea.", icon: "lightbulb" },
      ] : appearance?.starters ? appearance.starters.map((prompt) => ({ label: prompt, prompt, icon: "sparkle" })) : [
        { label: "Plan my next steps", prompt: "Help me plan the next steps for my ecommerce project. Ask me what you need to know.", icon: "lightbulb" },
        { label: "Improve my store", prompt: "Help me identify ways to improve my online store. Start by asking about my goals.", icon: "sparkle" },
        { label: "Draft a message", prompt: "Help me write a clear message to the AOC team about my project.", icon: "write" },
      ],
    },
    composer: { placeholder: uploadsEnabled ? "Ask a question or attach a file…" : "Ask a question or share an idea…",
      attachments: { enabled: Boolean(uploadsEnabled), maxSize: MAX_UPLOAD_BYTES, maxCount: MAX_UPLOAD_COUNT, accept: UPLOAD_ACCEPT } },
    threadItemActions: { feedback: false, retry: true },
    widgets: { onAction: async (action) => {
      if (action.type === "show_visual_output" && OUTPUT_ID.test(action.payload?.output?.id || "")) {
        onShowOutput(action.payload.output.id);
      }
      if (action.type === "download_file" && /^[0-9a-f-]{36}$/i.test(action.payload?.id || "")) {
        window.open(`/api/assistant-files/${action.payload.id}`, "_blank", "noopener,noreferrer");
      }
    } },
    onReady: () => { setReady(true); },
    onThreadChange: ({ threadId }) => {
      onThreadChange(threadId);
      void onConversationsChanged();
    },
    onResponseStart: () => {
      onResponseBusy(true);
      if (!activeWorkflowRef.current && workflow) activeWorkflowRef.current = workflow.start(mode);
    },
    onResponseEnd: () => {
      finishWorkflow("complete");
      onOutputsChanged();
      window.dispatchEvent(new Event("aoc:ai-usage-changed"));
      void refreshAccess();
      void onConversationsChanged();
    },
    onError: ({ error: chatError } = {}) => {
      window.dispatchEvent(new Event("aoc:ai-usage-changed"));
      const cancelled = chatError?.name === "AbortError" || chatError?.cause?.name === "AbortError";
      const streamErrorShown = streamErrorShownRef.current;
      streamErrorShownRef.current = false;
      finishWorkflow(cancelled ? "cancelled" : "error");
      if (!cancelled && !streamErrorShown) {
        setError((previous) => previous || "Chat could not load or finish the request. Please try again.");
      }
    },
  });
  useEffect(() => () => {
    abortCleanupRef.current?.();
    if (activeWorkflowRef.current) workflow?.finish(activeWorkflowRef.current, "cancelled");
    activeWorkflowRef.current = null;
  }, [workflow]);
  useEffect(() => {
    if (ready) return;
    const timer = window.setTimeout(() => setError("Chat is taking longer than expected to load. Check your connection and try again."), 20_000);
    return () => window.clearTimeout(timer);
  }, [ready]);
  useEffect(() => {
    if (!ready) return;
    void setThreadId(activeThreadId);
  }, [activeThreadId, ready, setThreadId, threadSelectionVersion]);
  // The hosted chat frame owns its internal scrolling. Keep unused space on the
  // portal page in a new conversation; never inspect or patch its private DOM.
  const emptyThread = ready && !activeThreadId && !responseBusy;
  const starterCount = mode === "general" ? 2 : (appearance?.starters?.length ?? 3);
  const emptyFrameHeight = Math.min(600, 260 + Math.max(3, starterCount) * 48);
  return (
    <div className={styles.surface}>
      <Script
        src="https://cdn.platform.openai.com/deployments/chatkit/chatkit.js"
        strategy="afterInteractive"
        nonce={nonce}
        onError={() => setError("Chat could not load. Check your connection and refresh the page.")}
      />
      {error && <div className={styles.error} role="alert">{error}</div>}
      {!ready && <div className={styles.loading} role="status">Opening your assistant…</div>}
      <div className={`${styles.chatViewport} ${emptyThread ? styles.emptyViewport : ""}`}
        style={{ "--chat-start-height": `${emptyFrameHeight}px` }} data-chat-viewport>
        {emptyThread && <div className={styles.emptyChatSpace} data-chat-empty-scroll-space aria-hidden="true" />}
        <div className={styles.chatFrame} data-chat-frame inert={pageScroll}>
          <ChatKit control={control} className={styles.chat} />
        </div>
        {pageScroll && <button type="button" className={styles.pageScrollLayer}
          aria-label="Resume chat" onClick={onResumeChat}>
          <span>Page scrolling enabled · Click to resume chat</span>
        </button>}
      </div>
      {PORTAL_CONFIG.assistantPanel.waitingType === "flying_plane" && (
        <ClientAiWorkflowProvider value={workflow}>
          <div className={styles.workflowViewport}><ClientAiWorkflowCard /></div>
        </ClientAiWorkflowProvider>
      )}
    </div>
  );
}

export default function ChatKitAssistant({ clientId, clientName, domainKey, nonce, appearance }) {
  const dashboardWorkflow = useClientAiWorkflowActions();
  const [localWorkflow] = useState(createClientAiWorkflowStore);
  const workflow = dashboardWorkflow || localWorkflow;
  const [tab, setTab] = useState("chat");
  const [mode, setMode] = useState("work");
  const [responseBusy, setResponseBusy] = useState(false);
  const [pageScroll, setPageScroll] = useState(false);
  const scrollToggleRef = useRef(null);
  function resumeChat() {
    setPageScroll(false);
    scrollToggleRef.current?.focus({ preventScroll: true });
  }
  const {access,error:accessError,refreshAccess}=useAssistantAccess(clientId);
  const [attempt, setAttempt] = useState(0);
  const [activeThreadId, setActiveThreadId] = useState(null);
  const [outputRevision, setOutputRevision] = useState(0);
  const [outputFocus, setOutputFocus] = useState(null);
  const [threadSelectionVersion, setThreadSelectionVersion] = useState(0);
  const [conversationState, setConversationState] = useState({ loading: true, items: [], error: "" });
  const [sidebarLayout, setSidebarLayout] = useState({ collapsed: false, width: CONVERSATION_SIDEBAR_DEFAULT });
  const sidebarStorageClient = useRef(null);
  const chatPanelRef = useRef(null);
  const resizePointer = useRef(null);
  const conversationRequest = useRef(0);
  const conversationPending = useRef(null);
  const modeRef = useRef("work");
  useEffect(() => {
    if (sidebarStorageClient.current !== clientId) {
      sidebarStorageClient.current = clientId;
      try {
        const saved = JSON.parse(window.localStorage.getItem(`aoc-conversation-sidebar-v1:${clientId}`) || "null");
        const width = Number(saved?.width);
        setSidebarLayout({
          collapsed: saved?.collapsed === true,
          width: Number.isFinite(width)
            ? Math.min(CONVERSATION_SIDEBAR_MAX, Math.max(CONVERSATION_SIDEBAR_MIN, Math.round(width)))
            : CONVERSATION_SIDEBAR_DEFAULT,
        });
      } catch {
        setSidebarLayout({ collapsed: false, width: CONVERSATION_SIDEBAR_DEFAULT });
      }
      return;
    }
    try {
      window.localStorage.setItem(`aoc-conversation-sidebar-v1:${clientId}`, JSON.stringify(sidebarLayout));
    } catch {
      // Storage can be unavailable in private browsing; resizing still works for this page.
    }
  }, [clientId, sidebarLayout]);

  const sidebarMaximum = useCallback(() => {
    const panelWidth = chatPanelRef.current?.getBoundingClientRect().width || 0;
    return Math.min(CONVERSATION_SIDEBAR_MAX, Math.max(CONVERSATION_SIDEBAR_MIN, panelWidth - 360));
  }, []);
  const resizeSidebar = useCallback((clientX) => {
    const bounds = chatPanelRef.current?.getBoundingClientRect();
    if (!bounds) return;
    const requested = clientX - bounds.left;
    if (requested < CONVERSATION_SIDEBAR_COLLAPSE_AT) {
      setSidebarLayout((current) => ({ ...current, collapsed: true }));
      return;
    }
    const width = Math.min(sidebarMaximum(), Math.max(CONVERSATION_SIDEBAR_MIN, Math.round(requested)));
    setSidebarLayout({ collapsed: false, width });
  }, [sidebarMaximum]);
  const finishSidebarResize = useCallback((event) => {
    const active = resizePointer.current;
    if (!active || (event.pointerId != null && event.pointerId !== active.pointerId)) return;
    try { active.element.releasePointerCapture(active.pointerId); } catch {}
    resizePointer.current = null;
  }, []);
  const startSidebarResize = useCallback((event) => {
    if (event.button !== 0 || sidebarLayout.collapsed) return;
    event.preventDefault();
    resizePointer.current = { element: event.currentTarget, pointerId: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeSidebar(event.clientX);
  }, [resizeSidebar, sidebarLayout.collapsed]);
  const handleSidebarResizeKey = useCallback((event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    if (event.key === "Home" || (event.key === "ArrowLeft" && sidebarLayout.width <= CONVERSATION_SIDEBAR_MIN)) {
      setSidebarLayout((current) => ({ ...current, collapsed: true }));
      return;
    }
    const maximum = sidebarMaximum();
    const width = event.key === "End" ? maximum : Math.min(maximum, Math.max(
      CONVERSATION_SIDEBAR_MIN,
      sidebarLayout.width + (event.key === "ArrowRight" ? 24 : -24),
    ));
    setSidebarLayout({ collapsed: false, width });
  }, [sidebarLayout.width, sidebarMaximum]);
  const loadConversations = useCallback(async (selectedMode = mode) => {
    if (selectedMode !== modeRef.current) return;
    if (conversationPending.current?.mode === selectedMode) return conversationPending.current.promise;
    const requestId = ++conversationRequest.current;
    const request = (async () => {
      try {
        const response = await fetch(`/api/conversations?mode=${selectedMode}`, { cache: "no-store" });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Conversation history could not be loaded.");
        if (conversationRequest.current === requestId && selectedMode === modeRef.current) setConversationState({ loading: false, items: data.conversations || [], error: "" });
      } catch (error) {
        if (conversationRequest.current === requestId && selectedMode === modeRef.current) setConversationState((current) => ({
          ...current,
          loading: false,
          error: error.message || "Conversation history could not be loaded.",
        }));
      } finally {
        if (conversationPending.current?.id === requestId) conversationPending.current = null;
      }
    })();
    conversationPending.current = { id: requestId, mode: selectedMode, promise: request };
    return request;
  }, [mode]);
  useEffect(() => {
    setConversationState({ loading: true, items: [], error: "" });
    void loadConversations(mode);
  }, [loadConversations, mode]);

  function selectMode(nextMode) {
    if (nextMode === mode || responseBusy) return;
    modeRef.current = nextMode;
    setPageScroll(false);
    setMode(nextMode);
    setActiveThreadId(null);
    setThreadSelectionVersion((value) => value + 1);
    setTab("chat");
  }

  function startNewConversation() {
    setPageScroll(false);
    setActiveThreadId(null);
    setThreadSelectionVersion((value) => value + 1);
    setTab("chat");
  }

  function selectConversation(threadId) {
    setPageScroll(false);
    setActiveThreadId(threadId);
    setThreadSelectionVersion((value) => value + 1);
    setTab("chat");
  }

  async function renameConversation(threadId, title) {
    const response = await fetch("/api/conversations", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: threadId, title }),
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "The conversation could not be renamed.");
    setConversationState((current) => ({
      ...current,
      items: current.items.map((item) => (
        item.id === threadId ? { ...item, title: data.conversation.title } : item
      )),
      error: "",
    }));
  }

  async function deleteConversation(conversation) {
    if (!window.confirm(`Delete "${conversation.title}"? This conversation cannot be recovered.`)) return;
    const response = await fetch("/api/conversations", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: conversation.id }),
      cache: "no-store",
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      setConversationState((current) => ({ ...current, error: data.error || "The conversation could not be deleted." }));
      return;
    }
    setConversationState((current) => ({
      ...current,
      items: current.items.filter((item) => item.id !== conversation.id),
      error: "",
    }));
    if (activeThreadId === conversation.id) startNewConversation();
  }
  const blocked = accessError || (!access ? "Checking assistant access…"
    : !access.enabled ? "Your AI assistant is paused. Contact Always Open Commerce to resume access."
      : !domainKey ? "Your assistant is being set up. Please contact Always Open Commerce." : "");
  return (
    <div className={styles.stack}>
    {tab === "chat" && access?.enabled && <AssistantOutputPanel clientId={clientId} threadId={activeThreadId} mode={mode} revision={outputRevision} focusRequest={outputFocus?.threadId === activeThreadId && outputFocus?.mode === mode ? outputFocus : null}/>}
    <div className={styles.root} onKeyDown={(event) => {
      if (event.key === "Escape" && pageScroll) { event.preventDefault(); resumeChat(); }
    }}>
      <div className={styles.modeBar}>
        <div className={styles.modeSwitch} role="group" aria-label="Choose what to ask about">
          <button type="button" className={mode === "work" ? styles.modeActive : ""} aria-pressed={mode === "work"} disabled={responseBusy} onClick={() => selectMode("work")}>Work questions</button>
          <button type="button" className={mode === "general" ? styles.modeActive : ""} aria-pressed={mode === "general"} disabled={responseBusy} onClick={() => selectMode("general")}>General chat</button>
        </div>
        <span className={styles.modeHint}>{mode === "work" ? "Can use your project and Hubstaff context" : "Quick answers and visual outputs without live project data"}</span>
      </div>
      {access?.plan?.configured && !access.plan.canGenerate && (
        <p role="status">
          {access.plan.message}
          {access.plan.code !== "plan_pending" && (
            <>{" "}<a href="/credits">{access.plan.code === "plan_exhausted" ? "Request more credits" : "Review plan"}</a></>
          )}
        </p>
      )}
      <div className={styles.toolbar}>
        <div className={styles.tabs} role="tablist" aria-label="Assistant conversations" onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const tabs = ["chat", "library"];
          const index = tabs.indexOf(tab);
          const next = event.key === "Home" ? tabs[0] : event.key === "End" ? tabs.at(-1)
            : tabs[(index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
          setTab(next);
          document.getElementById(`${next}-tab`)?.focus();
        }}>
          <button id="chat-tab" role="tab" tabIndex={tab === "chat" ? 0 : -1} aria-selected={tab === "chat"} aria-controls="assistant-chat" type="button" onClick={() => setTab("chat")}>Chat</button>
          <button id="library-tab" role="tab" tabIndex={tab === "library" ? 0 : -1} aria-selected={tab === "library"} aria-controls="assistant-library" type="button" onClick={() => setTab("library")}>Library</button>
        </div>
        <span className={styles.allowance}>Private workspace</span>
        {tab === "chat" && !blocked && <button ref={scrollToggleRef} className={styles.scrollToggle} type="button"
          aria-pressed={pageScroll} title="Scroll the portal page over the chat. Click again or press Escape to resume chatting."
          onClick={() => setPageScroll(value => !value)}>Scroll page</button>}
        {tab === "chat" && <button className={styles.reload} type="button" aria-label="Reconnect assistant" disabled={responseBusy} onClick={() => { setPageScroll(false); setAttempt((value) => value + 1); void refreshAccess(); }}>Reconnect</button>}
      </div>
      <div id="assistant-chat" ref={chatPanelRef} role="tabpanel" aria-labelledby="chat-tab"
        className={`${styles.content} ${styles.chatPanel} ${sidebarLayout.collapsed ? styles.chatPanelCollapsed : ""}`}
        style={{ "--conversation-sidebar-width": `${sidebarLayout.width}px` }} hidden={tab !== "chat"}>
        <ConversationSidebar
          activeId={activeThreadId}
          collapsed={sidebarLayout.collapsed}
          mode={mode}
          state={conversationState}
          onDelete={(conversation) => void deleteConversation(conversation)}
          onNew={startNewConversation}
          onReload={() => {
            setConversationState((current) => ({ ...current, loading: true, error: "" }));
            void loadConversations();
          }}
          onRename={renameConversation}
          onSelect={selectConversation}
        />
        <div className={`${styles.conversationResizeRail} ${sidebarLayout.collapsed ? styles.conversationResizeRailCollapsed : ""}`}
          {...(!sidebarLayout.collapsed ? {
            role: "separator",
            tabIndex: 0,
            "aria-label": "Resize conversation history",
            "aria-orientation": "vertical",
            "aria-valuemin": CONVERSATION_SIDEBAR_MIN,
            "aria-valuemax": sidebarMaximum(),
            "aria-valuenow": sidebarLayout.width,
            "aria-valuetext": `${sidebarLayout.width} pixels wide. Drag left to hide or right to show more of conversation names.`,
            title: "Drag left to hide or right to widen conversation history",
          } : {})}
          onDoubleClick={() => setSidebarLayout((current) => ({ ...current, collapsed: true }))}
          onKeyDown={handleSidebarResizeKey}
          onPointerDown={startSidebarResize}
          onPointerMove={(event) => { if (resizePointer.current?.pointerId === event.pointerId) resizeSidebar(event.clientX); }}
          onPointerUp={finishSidebarResize}
          onPointerCancel={finishSidebarResize}>
          {sidebarLayout.collapsed ? (
            <button type="button" className={styles.conversationRestore} aria-label="Show conversation history"
              title="Show conversation history" onClick={() => setSidebarLayout((current) => ({ ...current, collapsed: false }))}>
              <span className={styles.hamburgerIcon} aria-hidden="true"><i /><i /><i /></span>
            </button>
          ) : (
            <span className={styles.resizeGrip} aria-hidden="true"><i /><i /><i /></span>
          )}
        </div>
        <div className={styles.chatStage}>
          {blocked ? <div className={styles.state} role="status">{blocked}</div> : (
            <ChatSurface
              key={`${mode}:${attempt}`}
              activeThreadId={activeThreadId}
              appearance={appearance}
              clientId={clientId}
              clientName={clientName}
              domainKey={domainKey}
              mode={mode}
              nonce={nonce}
              onConversationsChanged={() => loadConversations(mode)}
              onOutputsChanged={() => setOutputRevision(v => v + 1)}
              onShowOutput={(id) => { setOutputFocus(previous => ({id,threadId:activeThreadId,mode,at:(previous?.at||0)+1})); setOutputRevision(v => v + 1); }}
              onResponseBusy={setResponseBusy}
              onThreadChange={setActiveThreadId}
              pageScroll={pageScroll}
              onResumeChat={resumeChat}
              responseBusy={responseBusy}
              refreshAccess={refreshAccess}
              threadSelectionVersion={threadSelectionVersion}
              uploadsEnabled={access.uploadsEnabled}
              workflow={workflow}
            />
          )}
        </div>
      </div>
      {tab === "library" && <div id="assistant-library" role="tabpanel" aria-labelledby="library-tab" className={styles.content}><ClientLibrary onUseChat={() => setTab("chat")} /></div>}
    </div>
    </div>
  );
}
