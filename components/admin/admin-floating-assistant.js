"use client";

import Image from "next/image";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import aocIcon from "@/aoc-icon.png";
import AdminAssistant from "./admin-assistant";
import AiModelPicker from "./ai-model-picker";
import { ASSISTANT_LABEL, clampPoint, windowPoint, windowSize } from "@/lib/admin-assistant-window";
import styles from "./admin-floating-assistant.module.css";

function viewport() {
  return { width: window.visualViewport?.width || window.innerWidth, height: window.visualViewport?.height || window.innerHeight };
}

const SIDEBAR_ROUTE = "/admin?view=assistant";
const DOCK_MIN_WIDTH = 1240;
const LAYOUT_OPTIONS = [
  { value: "dock", label: "Right panel", detail: "Full-height chat alongside the admin workspace" },
  { value: "sidebar", label: "Sidebar page", detail: "Open AI Assistant from the admin sidebar" },
  { value: "floating", label: "Floating window", detail: "Open and move the assistant from the AOC logo" },
];
const LayoutContext = createContext(null);
export const useAdminAssistantLayout = () => useContext(LayoutContext);

function layoutKey(adminId) {
  return `aoc-assistant-layout:${adminId}`;
}

export function AdminAssistantDockButton() {
  const layout = useAdminAssistantLayout();
  if (layout?.mode !== "dock" || !layout.ready || layout.open) return null;
  return <button type="button" id="open-admin-ai-dock" className={styles.openButton} onClick={layout.show}
    aria-controls="aoc-floating-assistant">Open AI Assistant</button>;
}

export function AdminAssistantPage() {
  const layout = useAdminAssistantLayout();
  return <div ref={layout?.setSidebarSlot} className={styles.sidebarSlot}>
    {!layout?.ready ? <p role="status">Checking assistant access...</p> : layout.mode !== "sidebar" && (
      <button type="button" className={styles.openButton} onClick={layout.show}>Open AI Assistant</button>
    )}
  </div>;
}

export default function AdminFloatingAssistant({ children }) {
  const router = useRouter();
  const [mode, setMode] = useState("dock");
  const [host, setHost] = useState(null);
  const [sidebarSlot, setSidebarSlot] = useState(null);
  const windowSlot = useRef(null);
  const [context, setContext] = useState(null), [open, setOpen] = useState(false), [maximized, setMaximized] = useState(false);
  const [view, setView] = useState({ width: 1024, height: 768 });
  const [launcher, setLauncher] = useState({ x: 20, y: 680 }), [position, setPosition] = useState({ x: 20, y: 20 });
  const [error, setError] = useState("");
  const request = useRef(null), drag = useRef(null), suppressClick = useRef(false), initialized = useRef("");
  const launcherRef = useRef(null), panel = useRef(null);
  const size = windowSize(view);
  const adminId = context?.admin.id;
  const sidebar = mode === "sidebar";
  const dock = mode === "dock";
  const modalDock = dock && view.width < DOCK_MIN_WIDTH;
  const visible = sidebar ? Boolean(sidebarSlot) : open;

  useLayoutEffect(() => {
    const target = sidebar && sidebarSlot ? sidebarSlot : windowSlot.current;
    if (host && target && host.parentNode !== target) target.appendChild(host);
  }, [host, sidebar, sidebarSlot]);

  useEffect(() => {
    let active = true;
    // Moving this same portal host preserves the composer and active stream.
    const mount = document.createElement("div");
    mount.className = styles.host;
    const refresh = async () => {
      request.current?.abort(); const controller = new AbortController(); request.current = controller;
      try {
        const response = await fetch("/api/admin/assistant/context", { credentials: "same-origin", cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) });
        if (response.status === 401 || response.status === 403) { if (active) { setContext(null); setOpen(false); } return; }
        const data = await response.json();
        if (!response.ok || !data.admin?.id || !Array.isArray(data.clients)) throw new Error("The assistant's admin context could not be loaded.");
        if (!active || controller.signal.aborted) return;
        setHost(mount); setContext(data); setError("");
        if (initialized.current !== data.admin.id) {
          initialized.current = data.admin.id;
          const nextView = viewport();
          let point, savedLayout;
          try {
            savedLayout = localStorage.getItem(layoutKey(data.admin.id));
            point = JSON.parse(localStorage.getItem(`aoc-assistant-position:${data.admin.id}`));
          } catch { /* Use the default layout and launcher position. */ }
          const initialMode = LAYOUT_OPTIONS.some(option => option.value === savedLayout) ? savedLayout : "dock";
          const assistantPage = window.location.pathname === "/admin"
            && new URLSearchParams(window.location.search).get("view") === "assistant";
          setMode(initialMode);
          setOpen(assistantPage || (initialMode === "dock" && window.innerWidth >= DOCK_MIN_WIDTH));
          const next = clampPoint(point, nextView);
          setView(nextView); setLauncher(next); setPosition(windowPoint(next, nextView)); setMaximized(false);
        }
      } catch { if (active && !controller.signal.aborted) setError("Assistant context is temporarily unavailable. Reopen the window to retry."); }
    };
    const show = () => { setOpen(true); void refresh(); };
    const resize = () => {
      const next = viewport(); setView(next); setLauncher(current => clampPoint(current, next));
      setPosition(current => clampPoint(current, next, windowSize(next)));
    };
    void refresh();
    window.addEventListener("aoc:open-admin-assistant", show);
    window.addEventListener("focus", refresh);
    window.addEventListener("resize", resize); window.visualViewport?.addEventListener("resize", resize);
    return () => { active = false; mount.remove(); request.current?.abort(); window.removeEventListener("aoc:open-admin-assistant", show);
      window.removeEventListener("focus", refresh); window.removeEventListener("resize", resize); window.visualViewport?.removeEventListener("resize", resize); };
  }, []);

  useEffect(() => {
    if (visible && adminId && (mode === "floating" || modalDock)) panel.current?.querySelector("textarea")?.focus({ preventScroll: true });
  }, [visible, adminId, mode, modalDock]);

  function show() {
    window.dispatchEvent(new Event("aoc:open-admin-assistant"));
  }

  function changeLayout(next) {
    if (next === mode) return;
    try { localStorage.setItem(layoutKey(adminId), next); } catch { /* Switch for this visit. */ }
    setMode(next);
    setMaximized(false);
    setOpen(true);
    if (next === "sidebar" && !sidebarSlot) router.push(SIDEBAR_ROUTE);
    if (next !== "sidebar" && sidebarSlot) router.push("/admin");
  }

  function persist(point) {
    if (!context) return;
    try { localStorage.setItem(`aoc-assistant-position:${context.admin.id}`, JSON.stringify(point)); } catch { /* Movement still works without storage. */ }
  }
  function startDrag(event, kind) {
    if (event.button !== 0 || (kind === "panel" && maximized)) return;
    const origin = kind === "launcher" ? launcher : position;
    drag.current = { pointerId: event.pointerId, kind, startX: event.clientX, startY: event.clientY, origin, moved: false, point: origin };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event) {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointerId) return;
    const dx = event.clientX - current.startX, dy = event.clientY - current.startY;
    if (Math.hypot(dx, dy) < 5 && !current.moved) return;
    current.moved = true;
    const point = clampPoint({ x: current.origin.x + dx, y: current.origin.y + dy }, view, current.kind === "panel" ? size : undefined);
    current.point = point;
    if (current.kind === "launcher") setLauncher(point); else setPosition(point);
  }
  function endDrag(event) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (current.kind === "launcher") {
      suppressClick.current = current.moved && event.type !== "pointercancel"; persist(current.point);
      setTimeout(() => { suppressClick.current = false; }, 0);
    }
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }
  function keyboardMove(event, kind) {
    if (!event.altKey || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const origin = kind === "launcher" ? launcher : position, amount = event.shiftKey ? 40 : 10;
    const point = clampPoint({ x: origin.x + (event.key === "ArrowLeft" ? -amount : event.key === "ArrowRight" ? amount : 0),
      y: origin.y + (event.key === "ArrowUp" ? -amount : event.key === "ArrowDown" ? amount : 0) }, view, kind === "panel" ? size : undefined);
    if (kind === "launcher") { setLauncher(point); persist(point); } else setPosition(point);
  }
  function minimize() {
    setOpen(false);
    requestAnimationFrame(() => {
      const trigger = dock ? document.getElementById("open-admin-ai-dock") : launcherRef.current;
      trigger?.focus({ preventScroll: true });
    });
  }
  function toggle() {
    if (suppressClick.current) { suppressClick.current = false; return; }
    if (!open) { setPosition(windowPoint(launcher, view)); show(); }
    else minimize();
  }

  return <LayoutContext.Provider value={{ mode, open, ready: Boolean(context), show, setSidebarSlot }}>
    <div className={styles.workspace} data-dock-open={dock && visible && Boolean(context)}>
      <div className={styles.page} inert={modalDock && visible && Boolean(context)}>{children}</div>
      <div ref={windowSlot} className={styles.windowSlot} />
    </div>
    {context && mode === "floating" && <button type="button" ref={launcherRef} className={styles.launcher} style={{ left: launcher.x, top: launcher.y }}
      aria-label={`Toggle ${ASSISTANT_LABEL}`} title={`${ASSISTANT_LABEL} · Drag to move; Alt + arrows for keyboard movement`}
      aria-expanded={open} aria-controls="aoc-floating-assistant" onClick={toggle}
      onPointerDown={event => startDrag(event, "launcher")} onPointerMove={move} onPointerUp={endDrag} onPointerCancel={endDrag}
      onKeyDown={event => keyboardMove(event, "launcher")}>
      <Image src={aocIcon} alt="" width={38} height={38} /><span className={styles.online} aria-hidden="true" />
    </button>}
    {context && host && createPortal(<section id="aoc-floating-assistant" ref={panel}
      role={sidebar ? "region" : "dialog"} aria-modal={modalDock || undefined} aria-label={ASSISTANT_LABEL} data-portal-ui="admin"
      hidden={!visible} className={styles.panel} data-mode={mode} data-maximized={maximized}
      style={mode !== "floating" ? undefined : maximized
        ? { left: 8, top: 8, width: view.width - 16, height: view.height - 16 }
        : { left: position.x, top: position.y, width: size.width, height: size.height }}>
      <header className={styles.bar}>
        {mode === "floating" ? <button type="button" className={styles.grip} aria-label="Move assistant window" title="Drag to move; Alt + arrows for keyboard movement"
          onPointerDown={event => startDrag(event, "panel")} onPointerMove={move} onPointerUp={endDrag} onPointerCancel={endDrag}
          onKeyDown={event => keyboardMove(event, "panel")}>
          <Image src={aocIcon} alt="" width={28} height={28} /><span><strong>AOC-AI Assistant</strong><small>Super Administrator · Private operations copilot</small></span>
        </button> : <div className={styles.identity}>
          <Image src={aocIcon} alt="" width={28} height={28} /><strong>AOC-AI Assistant</strong>
        </div>}
        <div className={styles.actions}>
          <div className={styles.layoutPicker}>
            <AiModelPicker label="Assistant layout" value={mode} options={LAYOUT_OPTIONS} onChange={changeLayout} />
          </div>
          {mode === "floating" && <button type="button" aria-label={maximized ? "Restore assistant window" : "Maximize assistant window"}
            onClick={() => setMaximized(value => !value)}>{maximized ? "❐" : "□"}</button>}
          {!sidebar && <button type="button" aria-label={dock ? "Close AI Assistant panel" : "Minimize assistant"}
            onClick={minimize}>{dock ? "×" : "—"}</button>}
        </div>
      </header>
      {error && <p role="status" className={styles.warning}>{error}</p>}
      <div className={styles.content}>
        <AdminAssistant key={context.admin.id} clients={context.clients} historyOwnerId={context.admin.id} embedded visible={visible} />
      </div>
    </section>, host)}
  </LayoutContext.Provider>;
}
