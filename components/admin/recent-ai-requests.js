"use client";

import { useEffect, useState } from "react";
import SortableUsageTable from "./sortable-usage-table";
import { reportNumber } from "../../lib/openai-usage-format.js";
import styles from "./portal-usage.module.css";

const pollMs = 5000;
const dateSort = { key: "startedAt", direction: "descending" };
const scopes = { "client_ai.reply": "Client chat", "admin_ai.reply": "Admin assistant", "builder.preview": "Builder preview" };
const results = { succeeded: "Succeeded", failed: "Failed", cancelled: "Cancelled" };
const names = { openai: "OpenAI", openrouter: "OpenRouter" };
function utcTime(value) {
  return value ? <time dateTime={value}>{value.slice(0, 19).replace("T", " ")}</time> : "Not recorded";
}

const columns = [
  { key: "startedAt", label: "Requested at · UTC", format: utcTime },
  { key: "finishedAt", label: "Finished at · UTC", format: utcTime },
  { key: "action", label: "Source", value: row => scopes[row.action] },
  { key: "workspace", label: "Workspace" },
  { key: "actor", label: "Requested by" },
  { key: "provider", label: "Provider", value: row => names[row.provider] || row.provider },
  { key: "model", label: "Model" },
  { key: "status", label: "Result", value: row => results[row.status] },
  { key: "inputTokens", label: "Input", numeric: true, format: reportNumber },
  { key: "outputTokens", label: "Output", numeric: true, format: reportNumber },
  { key: "totalTokens", label: "Total tokens", numeric: true, format: reportNumber },
  { key: "requestId", label: "Request ID" },
];

export default function RecentAiRequests() {
  const [snapshot, setSnapshot] = useState({ data: null, error: "" });

  useEffect(() => {
    const controller = new AbortController();
    let inFlight = false;
    let pending = false;
    let denied = false;

    async function refresh() {
      if (document.hidden || denied || controller.signal.aborted) return;
      if (inFlight) {
        pending = true;
        return;
      }
      inFlight = true;
      try {
        const response = await fetch("/api/admin/ai-usage/recent", {
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        if (controller.signal.aborted) return;
        if (response.status === 401 || response.status === 403) {
          denied = true;
          setSnapshot({ data: null, error: "Sign in with an active AOC Admin account to view request activity." });
          return;
        }
        if (!response.ok) throw new Error("Could not refresh request activity.");
        const data = await response.json();
        if (!Array.isArray(data.rows)) throw new Error("Request activity is unavailable.");
        if (!controller.signal.aborted) setSnapshot({ data, error: "" });
      } catch {
        if (!controller.signal.aborted) setSnapshot(previous => ({ ...previous, error: "Could not refresh request activity. The portal will retry automatically." }));
      } finally {
        inFlight = false;
        if (pending) {
          pending = false;
          void refresh();
        }
      }
    }

    const timer = setInterval(() => { if (!inFlight) void refresh(); }, pollMs);
    void refresh();
    window.addEventListener("aoc:ai-usage-changed", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("aoc:ai-usage-changed", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  const { data, error } = snapshot;
  return (
    <section className={styles.recent} aria-labelledby="recent-ai-requests-title">
      <header className={styles.recentHeader}>
        <div>
          <h3 id="recent-ai-requests-title">Latest AI requests</h3>
          <p>Client chat and Admin assistant activity appears after requests finish. Showing up to 100 recent requests.</p>
        </div>
        <span className={styles.recentStatus} data-state={error ? "error" : data ? "live" : "loading"}>
          {error ? "Refresh unavailable" : data ? "Auto-refresh · 5 sec" : "Updating…"}
        </span>
      </header>
      {error && <p role="alert" className={styles.error}>{error} {data && "Last successful activity is shown below."}</p>}
      {data?.rows.length > 0 ? <SortableUsageTable caption="Recent portal AI requests" columns={columns} rows={data.rows}
        defaultSort={dateSort} newestKey="startedAt" rowKey={row => row.requestId} /> :
        data ? <p className={styles.note}>No request activity has been recorded yet.</p> :
        !error && <p role="status" className={styles.note}>Loading recent requests…</p>}
    </section>
  );
}
