"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { modelBlocked, modelAvailabilityLabel } from "@/lib/model-availability";
import { modelReasoningEfforts } from "@/lib/provider-generation-options";
import AiModelPicker from "./ai-model-picker";
import styles from "./ai-model-controls.module.css";

const efforts = {
  auto: ["Auto", "Use the model default"],
  low: ["Low", "Faster, lighter reasoning"],
  medium: ["Medium", "Balance depth and speed"],
  high: ["High", "Deeper reasoning; may take longer"],
  xhigh: ["Extra high", "More reasoning; may use more time and tokens"],
};

async function request(method, body, signal) {
  const response = await fetch("/api/admin/provider-settings", {
    method, credentials: "same-origin", cache: "no-store",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "AI settings could not be updated.");
  return data;
}

export default function AiModelControls() {
  const [settings, setSettings] = useState(null), [models, setModels] = useState([]);
  const [model, setModel] = useState(""), [effort, setEffort] = useState("auto");
  const [busy, setBusy] = useState("load"), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const controller = useRef(null);
  const saved = settings?.providers.find(item => item.id === settings.activeProvider);
  const selected = models.find(item => item.id === model);
  const effortOptions = modelReasoningEfforts(settings?.activeProvider, selected);
  const savedEffort = saved?.generationOptions?.reasoningEffort || "auto";
  const changed = Boolean(saved && (model !== saved.model || effort !== savedEffort));
  const canConfigure = settings?.ready && saved?.configured
    && (settings.activeProvider !== "openai" || (settings.reportingReady && saved.reporting?.paired));

  const load = useCallback(async () => {
    controller.current?.abort();
    const pending = new AbortController(); controller.current = pending;
    try {
      const state = await request("GET", null, pending.signal);
      if (pending.signal.aborted) return;
      setSettings(state); setModels([]);
      const active = state.providers.find(item => item.id === state.activeProvider);
      setModel(active?.model || ""); setEffort(active?.generationOptions?.reasoningEffort || "auto");
      setError(""); setNotice("");
      if (!state.ready || !active?.configured) return;
      const catalog = await request("POST", { provider: state.activeProvider }, pending.signal);
      if (pending.signal.aborted) return;
      if (!catalog.verified || catalog.provider !== state.activeProvider) throw new Error("Model verification changed. Reload models before saving.");
      setModels(catalog.models);
    } catch (failure) {
      if (!pending.signal.aborted) setError(failure.name === "TimeoutError" ? "Loading models timed out. Try again." : failure.message);
    } finally { if (!pending.signal.aborted) setBusy(""); }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => { if (active) void load(); });
    const external = event => { if (event.detail?.source === "usage-model-controls") return; setBusy("load"); setError(""); setNotice(""); void load(); };
    window.addEventListener("aoc:provider-settings-changed", external);
    return () => { active = false; controller.current?.abort(); window.removeEventListener("aoc:provider-settings-changed", external); };
  }, [load]);

  async function save(event) {
    event.preventDefault();
    if (!canConfigure || busy || !changed || !selected || modelBlocked(selected)) return;
    const pending = new AbortController(); controller.current = pending;
    setBusy("save"); setError(""); setNotice("");
    try {
      const data = await request("PATCH", {
        provider: settings.activeProvider, model, generationOptions: { reasoningEffort: effort },
      }, pending.signal);
      if (pending.signal.aborted) return;
      const active = data.providers.find(item => item.id === data.activeProvider);
      if (data.activeProvider !== settings.activeProvider || active?.model !== model
        || active?.generationOptions?.reasoningEffort !== effort) throw new Error("The server did not confirm these settings. Reload and check the active configuration.");
      setSettings(data);
      setNotice(`Saved: ${selected.label || model} · ${efforts[effort]?.[0] || effort} reasoning. Applies to new AI requests across the portal. Existing replies continue with their original settings. No test prompt was sent.`);
      window.dispatchEvent(new CustomEvent("aoc:provider-settings-changed", { detail: { source: "usage-model-controls" } }));
      window.dispatchEvent(new Event("aoc:ai-usage-changed"));
    } catch (failure) {
      if (!pending.signal.aborted) setError(failure.name === "TimeoutError"
        ? "Save confirmation timed out. Reload models to check whether the change was saved before trying again."
        : failure.message);
    } finally { if (!pending.signal.aborted) setBusy(""); }
  }

  return <section className={styles.card} aria-labelledby="usage-model-title">
    <div className={styles.heading}>
      <div className={styles.title}><span className={styles.icon} aria-hidden="true">✦</span><div>
        <h3 id="usage-model-title">AI model & reasoning</h3>
        <p>Shared chat settings for this portal. Image generation uses its separate image model.</p>
      </div></div>
      <span className={styles.badge}>{busy === "load" ? "Loading settings…" : saved?.configured ? `${settings.activeProvider === "openai" ? "OpenAI" : "OpenRouter"} · Saved configuration` : "Setup needed"}</span>
    </div>
    {settings && !canConfigure && <p role="status" className={styles.warning}>
      {settings.setupMessage || "Connect a saved AI provider and its required reporting connection before changing models here."}{" "}
      <Link href="/admin?view=security">Open connection settings</Link>
    </p>}
    <form onSubmit={save}>
      <div className={styles.controls}>
        <AiModelPicker label="Chat model" value={model} searchable disabled={Boolean(busy) || !canConfigure || !models.length}
          options={models.length ? models.map(item => ({ value: item.id, label: item.label || item.id,
            detail: `${item.id}${modelBlocked(item) ? ` · ${modelAvailabilityLabel(item)}` : ""}`, disabled: modelBlocked(item) }))
            : model ? [{ value: model, label: model }] : []}
          onChange={value => { setModel(value); setEffort("auto"); setNotice(""); }} />
        <AiModelPicker label="Reasoning effort" value={effort} disabled={Boolean(busy) || !canConfigure || !selected || effortOptions.length < 2}
          options={effortOptions.map(value => ({ value, label: efforts[value][0], detail: efforts[value][1] }))}
          onChange={value => { setEffort(value); setNotice(""); }} />
        <button type="submit" className={styles.apply} disabled={Boolean(busy) || !canConfigure || !changed || !selected || modelBlocked(selected)}>
          {busy === "save" ? "Saving settings…" : "Apply settings"}
        </button>
      </div>
      <div className={styles.footer}>
        <p>{changed ? "Unsaved changes. Apply settings to activate." : saved?.model ? `Saved model: ${saved.model} · ${efforts[savedEffort]?.[0] || savedEffort} reasoning` : "Choose from the models available to your saved connection."}
          <br />Higher effort can take longer and use more tokens. Cost reporting does not guarantee quota or model access.
          {selected && effortOptions.length === 1 && " This model uses provider defaults; custom reasoning is not verified."}
        </p>
        <button className={styles.reload} type="button" disabled={Boolean(busy)} onClick={() => { setBusy("load"); setError(""); setNotice(""); void load(); }}>
          {busy === "load" ? "Loading models…" : changed ? "Discard & reload" : "Reload models"}
        </button>
      </div>
    </form>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.success} role="status">{notice}</p>}
  </section>;
}
