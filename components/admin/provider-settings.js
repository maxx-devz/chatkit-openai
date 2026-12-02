"use client";

import ActionCue from "@/components/portal-ui/action-cue";
import { useEffect, useRef, useState } from "react";
import { selectedProviderModel } from "../../lib/provider-configuration.js";
import { modelBlocked, modelAvailabilityLabel } from "../../lib/model-availability.js";
import { modelReasoningEfforts } from "../../lib/provider-generation-options.js";
import { isOpenRouterFreeModel, visibleProviderModels } from "../../lib/openrouter-setup.js";
import AiModelPicker from "./ai-model-picker";
import styles from "./provider-settings.module.css";

const names = { openai: "OpenAI", openrouter: "OpenRouter" };
const steps = {
  openai: ["Provider", "API key", "Reporting key", "Organization & project", "Model", "Review"],
  openrouter: ["Provider", "API key", "Model", "Review"],
};
const efforts = { auto: "Auto — model default", low: "Low — faster reasoning", medium: "Medium — balanced", high: "High — deeper reasoning", xhigh: "Extra high — more time and tokens" };
const emptyDraft = () => ({ key: "", adminKey: "", organizationId: "", projectId: "", model: "", reasoningEffort: "auto",
  models: [], verified: false, catalogProvider: "", freeOnly: true, query: "", account: null, reportingCheck: null });

function draftsFromSettings(settings) {
  const drafts = { openai: emptyDraft(), openrouter: emptyDraft() };
  for (const provider of settings.providers) {
    drafts[provider.id] = {
      ...emptyDraft(),
      model: provider.model,
      reasoningEffort: provider.generationOptions?.reasoningEffort || "auto",
      freeOnly: !provider.model || isOpenRouterFreeModel(provider.model),
      organizationId: provider.reporting?.organizationId || "",
      projectId: provider.reporting?.projectId || "",
    };
  }
  return drafts;
}

async function settingsRequest(method = "GET", body) {
  let response;
  try {
    response = await fetch("/api/admin/provider-settings", {
      method, cache: "no-store", signal: AbortSignal.timeout(55000), headers: { "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch (error) {
    throw new Error(error.name === "TimeoutError"
      ? "The server did not confirm this request in time. Your entries are kept here. Reload saved settings before retrying a save."
      : "The portal could not reach the server. Your entries are kept here; check your connection and retry.");
  }
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || "Provider settings could not be loaded.");
    error.modelAvailability = data.modelAvailability;
    throw error;
  }
  return data;
}

function SetupLoader({ mode, stage, provider, pairing }) {
  const messages = mode === "save" ? [
    "Rechecking your connection before saving…", "Waiting for provider verification and secure save…",
    "Keys are handled on the server, never displayed in the result.", "Still waiting for the server to confirm the active configuration…",
    "This is taking longer than usual. Please keep this page open.",
  ] : mode === "load" ? [
    "Connecting securely to the provider…", pairing ? "The server checks both chat access and Usage / Costs permissions." : "The server requests the models available to your key.",
    "Waiting for the provider to finish its checks…", "Verification does not save changes or generate an AI reply.",
    "This is taking longer than usual. Your entries are still here.",
  ] : [
    "Loading your saved connection…", "The portal checks administrator access and setup availability.",
    "Waiting for saved provider and model settings…", "Saved secret values will not be returned to this page.",
    "The server is taking longer than usual. You can retry if loading fails.",
  ];
  return <div className={styles.loader} role="status" aria-live="polite" aria-atomic="true">
    <span className={styles.spinner} aria-hidden="true" />
    <div><strong>{mode === "save" ? `Saving ${provider} settings` : mode === "load" ? `Verifying ${provider} connection` : "Getting your setup ready"}</strong>
      <p>{messages[Math.min(stage, messages.length - 1)]}</p>
      <small>{mode === "save" ? "The server verifies access, encrypts new keys and records the change. Wait for confirmation before trying again."
        : mode === "load" ? "These are read-only provider checks. Network latency and provider response time can delay the next step."
          : "Authentication and database response time can affect loading. No provider change is being made."}</small>
    </div>
  </div>;
}

function ActiveConnection({ provider, notice, onSetup, headingRef }) {
  const reporting = provider.reporting;
  const model = provider.model || "Model not recorded";
  const effort = (efforts[provider.generationOptions?.reasoningEffort] || efforts.auto).split(" — ")[0];
  return (
    <section className={styles.summary} id="ai-provider-settings" aria-labelledby="provider-settings-title">
      <header className={styles.summaryHeader}>
        <div className={styles.summaryTitle}>
          <span className={styles.monogram} aria-hidden="true">{provider.id === "openai" ? "AI" : "OR"}</span>
          <div>
            <h2 id="provider-settings-title" ref={headingRef} tabIndex={-1}>AI provider settings</h2>
            <p>{names[provider.id]} <span className={styles.activeIndicator}>Active</span></p>
          </div>
        </div>
        <button type="button" className={styles.primary} onClick={onSetup}>Set up a connection</button>
      </header>
      <dl className={styles.summaryGrid}>
        <div><dt>Chat model</dt><dd>{model}</dd></div>
        <div><dt>Reasoning effort</dt><dd>{effort === "Auto" ? "Model default" : effort}</dd></div>
        <div><dt>Chat API key</dt><dd>{provider.keySuffix ? `Saved ending in ${provider.keySuffix}` : "Saved"}</dd></div>
        {provider.id === "openai" && <div><dt>Usage & cost reporting</dt><dd>{reporting?.paired
          ? (reporting.scope === "project" || reporting.projectId ? "Selected project" : "Entire organization")
          : "Setup needed"}</dd></div>}
        {reporting?.organizationId && <div><dt>Organization ID</dt><dd>{reporting.organizationId}</dd></div>}
        {reporting?.projectId && <div><dt>Project ID</dt><dd>{reporting.projectId}</dd></div>}
        {reporting?.chatProjectId && !reporting.projectId && <div><dt>Chat project ID</dt><dd>{reporting.chatProjectId}</dd></div>}
      </dl>
      {notice && <p className={styles.summaryNotice} role="status">{notice}</p>}
    </section>
  );
}

export default function ProviderSettings() {
  const [settings, setSettings] = useState(null);
  const [selected, setSelected] = useState("openai");
  const [drafts, setDrafts] = useState({ openai: emptyDraft(), openrouter: emptyDraft() });
  const [step, setStep] = useState(0), [busy, setBusy] = useState("");
  const [notice, setNotice] = useState(""), [error, setError] = useState("");
  const [loadingStage, setLoadingStage] = useState(0), [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const summaryHeading = useRef(null), focusSummary = useRef(false);
  const mounted = useRef(false), stepHeading = useRef(null), progress = useRef(null);

  useEffect(() => {
    mounted.current = true;
    settingsRequest().then(data => {
      if (!mounted.current) return;
      setSettings(data); setSelected(data.activeProvider);
      setDrafts(draftsFromSettings(data));
    }).catch(failure => { if (mounted.current) setError(failure.message); });
    return () => { mounted.current = false; };
  }, [attempt]);

  const loading = busy || (!settings && !error ? "initial" : "");
  useEffect(() => {
    if (!loading) return;
    const timer = setInterval(() => setLoadingStage(value => Math.min(value + 1, 4)), 4500);
    return () => clearInterval(timer);
  }, [loading]);
  useEffect(() => {
    if (step > 0 || editing) stepHeading.current?.focus({ preventScroll: true });
    if (!editing && focusSummary.current) {
      summaryHeading.current?.focus({ preventScroll: true });
      focusSummary.current = false;
    }
    const currentStep = progress.current?.querySelector('[aria-current="step"]');
    if (currentStep) {
      const delta = currentStep.getBoundingClientRect().left - progress.current.getBoundingClientRect().left
        - (progress.current.clientWidth - currentStep.clientWidth) / 2;
      progress.current.scrollLeft += delta;
    }
  }, [step, selected, editing]);

  const saved = settings?.providers.find(item => item.id === selected);
  const active = settings?.providers.find(item => item.id === settings.activeProvider);
  const draft = drafts[selected];
  const selectedModel = draft.models.find(model => model.id === draft.model);
  const effortOptions = modelReasoningEfforts(selected, selectedModel);
  const titles = steps[selected], current = titles[step];
  const idsChanged = selected === "openai" && (draft.organizationId !== (saved?.reporting?.organizationId || "") || draft.projectId !== (saved?.reporting?.projectId || ""));
  const needsPair = selected === "openai" && Boolean(draft.key || draft.adminKey || idsChanged || !saved?.reporting?.paired);
  const pairComplete = !needsPair || Boolean(draft.adminKey);
  const reportingInput = selected === "openai" && draft.adminKey
    ? { reporting: { adminKey: draft.adminKey, organizationId: draft.organizationId, projectId: draft.projectId } } : {};
  const visibleModels = visibleProviderModels(draft.models, { freeOnly: selected === "openrouter" && draft.freeOnly, query: draft.query });
  const canVerify = settings?.ready && (draft.key || saved?.configured) && pairComplete && (selected !== "openai" || settings.reportingReady);
  const canSave = canVerify && draft.verified && draft.model && !modelBlocked(selectedModel)
    && (selected !== "openrouter" || !draft.freeOnly || selectedModel?.free);
  const reporting = draft.reportingCheck || saved?.reporting;

  function updateDraft(values) {
    setDrafts(previous => ({ ...previous, [selected]: { ...previous[selected], ...values } }));
    setNotice(""); setError("");
  }
  function editConnection(values) { updateDraft({ ...values, verified: false, models: [], catalogProvider: "", account: null, reportingCheck: null }); }
  function beginBusy(value) { setLoadingStage(0); setBusy(value); setNotice(""); setError(""); }
  function go(index) { if (!busy) { setStep(index); setError(""); setNotice(""); } }

  function startSetup() {
    setSelected(settings.activeProvider);
    setDrafts(draftsFromSettings(settings));
    go(0);
    setEditing(true);
  }

  function closeSetup(data, message = "") {
    setDrafts(draftsFromSettings(data));
    setSelected(data.activeProvider);
    setStep(0);
    setError("");
    setNotice(message);
    focusSummary.current = true;
    setEditing(false);
  }

  async function loadModels() {
    beginBusy("load");
    try {
      const catalog = await settingsRequest("POST", { provider: selected, apiKey: draft.key, ...reportingInput });
      if (!mounted.current) return;
      if (!catalog.verified || catalog.provider !== selected || !Array.isArray(catalog.models)) throw new Error("The provider did not return a verified model list. Please retry.");
      const allowed = catalog.models.filter(model => !modelBlocked(model) && (selected !== "openrouter" || !draft.freeOnly || model.free));
      const model = allowed.some(item => item.id === draft.model) ? draft.model
        : allowed.some(item => item.id === catalog.defaultModel) ? catalog.defaultModel : allowed[0]?.id || "";
      const supported = modelReasoningEfforts(selected, catalog.models.find(item => item.id === model));
      setDrafts(previous => ({ ...previous, [selected]: { ...previous[selected], models: catalog.models, model,
        reasoningEffort: supported.includes(previous[selected].reasoningEffort) ? previous[selected].reasoningEffort : "auto",
        verified: true, catalogProvider: catalog.provider, account: catalog.account || null, reportingCheck: catalog.reporting || null } }));
      setStep(titles.indexOf("Model"));
      setNotice(allowed.length ? "Connection verified. Choose the model for client chat and AOC Admin. Nothing has been saved yet."
        : "No eligible models were returned. Check the account permissions or adjust the model filter.");
    } catch (failure) { if (mounted.current) setError(failure.message); }
    finally { if (mounted.current) setBusy(""); }
  }

  async function save() {
    beginBusy("save");
    try {
      const modelId = selectedProviderModel(selected, draft);
      const data = await settingsRequest("PUT", { provider: selected, apiKey: draft.key, model: modelId,
        generationOptions: { reasoningEffort: draft.reasoningEffort }, ...reportingInput });
      if (!mounted.current) return;
      const confirmed = data.providers.find(item => item.id === selected);
      if (data.activeProvider !== selected || !confirmed?.configured || confirmed.model !== modelId || data.activation?.id !== modelId
        || data.activation?.provider !== selected || confirmed.generationOptions?.reasoningEffort !== draft.reasoningEffort) {
        throw new Error("The server did not confirm this model as active. Reload settings before retrying.");
      }
      setSettings(data);
      closeSetup(data, "Connection saved successfully.");
      window.dispatchEvent(new Event("aoc:provider-settings-changed"));
      window.dispatchEvent(new Event("aoc:ai-usage-changed"));
    } catch (failure) {
      if (mounted.current) {
        setError(failure.message);
        if (failure.modelAvailability?.provider === selected && failure.modelAvailability.id === draft.model) {
          setDrafts(previous => ({ ...previous, [selected]: { ...previous[selected], models: previous[selected].models.map(model =>
            model.id === failure.modelAvailability.id ? { ...model, availability: failure.modelAvailability.availability } : model) } }));
        }
      }
    } finally { if (mounted.current) setBusy(""); }
  }

  const needsVerificationStep = current === "Organization & project" || (selected === "openrouter" && current === "API key");
  const nextDisabled = !settings?.ready || Boolean(busy) || (current === "API key" && !draft.key && !saved?.configured)
    || (current === "Reporting key" && !pairComplete) || (needsVerificationStep && !canVerify) || (current === "Model" && !canSave);
  const nextLabel = needsVerificationStep ? "Verify & load models" : current === "Model" ? "Review settings" : `Next: ${titles[step + 1] || "Review"}`;

  if (active?.configured && !editing) {
    return <ActiveConnection provider={active} notice={notice} onSetup={startSetup} headingRef={summaryHeading} />;
  }

  return <section className={styles.card} id="ai-provider-settings" aria-labelledby="provider-settings-title">
    <header className={styles.header}>
      <div><p className={styles.eyebrow}>Shared workspace connection</p><h2 id="provider-settings-title">AI provider setup</h2>
        <p>One step at a time. Your saved connection stays active until you review and save a replacement.</p></div>
      <span className={styles.badge}>{active?.configured ? `${names[active.id]} active` : "Setup required"}</span>
    </header>
    <div className={styles.body}>
      {settings && <>
        <nav aria-label="AI setup progress" className={styles.stepper} ref={progress}>
          {titles.map((title, index) => <button key={title} type="button" aria-current={index === step ? "step" : undefined}
            disabled={Boolean(busy) || index > step} onClick={() => go(index)} className={styles.step}>
            <span className={styles.stepNumber} aria-hidden="true">{index < step ? "✓" : index + 1}</span><span>{title}</span>
          </button>)}
        </nav>
        <div className={styles.stepIntro}><p className={styles.eyebrow}>Step {step + 1} of {titles.length}</p>
          <h3 ref={stepHeading} tabIndex={-1}>{({ Provider: "Which AI provider would you like to use?", "API key": `Connect your ${names[selected]} API key`, "Reporting key": "Connect usage and cost reporting", "Organization & project": "Choose the OpenAI account scope", Model: "Choose a model and reasoning effort", Review: "Review before activating" })[current]}</h3>
        </div>
        {!settings.ready && <p role="alert" className={styles.error}>{settings.setupMessage}</p>}
        <div className={styles.stepContent} aria-busy={Boolean(busy)}>
          {current === "Provider" && <>
            <p className={styles.description}>This connection is shared by client chat and AOC Admin. Choose a provider to see only the settings it needs.</p>
            <div className={styles.providers} role="group" aria-label="AI provider">
              {Object.entries(names).map(([id, label]) => <button key={id} type="button" className={`${styles.provider} ${selected === id ? styles.selected : ""}`}
                aria-pressed={selected === id} disabled={Boolean(busy)} onClick={() => { setSelected(id); setError(""); setNotice(""); }}>
                <span className={styles.monogram}>{id === "openai" ? "AI" : "OR"}</span><span><strong>{label}</strong>
                  <small>{id === "openai" ? "Direct connection · separate chat and reporting keys" : "Multiple model providers · OpenRouter API key"}</small></span>
                <span className={styles.saved}>{settings.providers.find(item => item.id === id)?.configured ? "Key saved" : "Not connected"}</span>
              </button>)}
            </div>
            <aside className={styles.info}>OpenAI usage reporting needs an organization Admin API key. OpenRouter uses its own model access and allowance rules. Provider API billing is separate from a ChatGPT subscription.</aside>
            {selected === "openrouter" && <p className={styles.warning}>Client chat can use OpenRouter. The expanded admin operations assistant is approved for OpenAI only and will pause while OpenRouter is active.</p>}
          </>}
          {current === "API key" && <div className={styles.form}>
            <p className={styles.description}>This key authorizes AI requests. {saved?.configured ? "Leave it blank to reuse the saved encrypted key." : "Enter a key from your provider account to continue."}</p>
            <div className={styles.field}><label htmlFor="provider-api-key">{names[selected]} API key <span className={styles.fieldTag}>{saved?.configured ? "Saved key available" : "Required"}</span></label>
              <input id="provider-api-key" type="password" autoComplete="new-password" spellCheck={false} maxLength={512} value={draft.key}
                disabled={Boolean(busy) || !settings.ready} placeholder={saved?.configured ? `Saved key ending ${saved.keySuffix} — leave blank to reuse` : selected === "openai" ? "sk-proj-…" : "sk-or-v1-…"}
                onChange={event => editConnection({ key: event.target.value.trim() })} aria-describedby="provider-key-help" />
              <small id="provider-key-help">Keys are encrypted server-side. Saved secret values are never returned to this page. Entered keys stay only in this form until you save; they are not stored in browser history.</small>
            </div>
            <a className={styles.helpLink} href={selected === "openai" ? "https://platform.openai.com/api-keys" : "https://openrouter.ai/settings/keys"} target="_blank" rel="noopener noreferrer">Create or manage {names[selected]} API keys ↗</a>
            {selected === "openai" ? <aside className={styles.info}>Replacing the chat key also requires the organization Admin key in the next step, so usage reporting stays paired with the correct account.</aside>
              : <aside className={styles.info}>Verification checks key metadata and available models. Free models can have daily limits, routing restrictions and separate data policies; a valid key does not guarantee a route.</aside>}
          </div>}
          {current === "Reporting key" && <div className={styles.form}>
            <div className={styles.reportingTitle}><div><p className={styles.description}>A separate Admin key lets the portal read OpenAI input/output tokens and dollar costs. It is not used to generate chat replies.</p></div>
              <span className={styles.reportingStatus}>{saved?.reporting?.paired ? "Paired" : "Setup needed"}</span></div>
            {!settings.reportingReady && <p role="alert" className={styles.error}>Paired reporting needs a database update. Run npm run site-ai:migrate against your approved database first.</p>}
            <div className={styles.field}><label htmlFor="provider-admin-key">Organization Admin API key <span className={styles.fieldTag}>{needsPair ? "Required for this change" : "Saved pair available"}</span></label>
              <input id="provider-admin-key" type="password" autoComplete="new-password" spellCheck={false} maxLength={512} value={draft.adminKey}
                disabled={Boolean(busy) || !settings.reportingReady} placeholder={saved?.reporting?.paired && !draft.key ? "Leave blank to keep the paired reporting key" : "sk-admin-…"}
                aria-describedby="reporting-key-help" onChange={event => editConnection({ adminKey: event.target.value.trim() })} />
              <small id="reporting-key-help">Required when changing the chat key or account scope. Existing paired keys can be reused when neither changes.</small></div>
            <aside className={styles.info}><strong>Required access: Usage read and Costs read</strong><p>Create this key in organization settings using an authorized organization administrator. The portal verifies access with read-only requests; verification does not generate a paid AI reply.</p></aside>
            <a className={styles.helpLink} href="https://platform.openai.com/settings/organization/admin-keys" target="_blank" rel="noopener noreferrer">Get an organization Admin key ↗</a>
          </div>}
          {current === "Organization & project" && <div className={styles.form}>
            <p className={styles.description}>Leave both blank for automatic account detection and organization-wide reporting. Enter IDs when you want an explicit organization or a report limited to this portal’s project.</p>
            <div className={styles.idFields}>
              <div className={styles.field}><label htmlFor="provider-org-id">OpenAI organization ID <span className={styles.fieldTag}>Optional</span></label>
                <input id="provider-org-id" value={draft.organizationId} maxLength={164} autoComplete="off" spellCheck={false} placeholder="org-…" disabled={Boolean(busy)}
                  aria-describedby="organization-help" onChange={event => editConnection({ organizationId: event.target.value.trim() })} />
                <small id="organization-help">Identifies the OpenAI organization that owns the connection. Find it in Organization → General settings. This is an ID, not an API key.</small></div>
              <div className={styles.field}><label htmlFor="provider-project-id">OpenAI project ID <span className={styles.fieldTag}>Optional</span></label>
                <input id="provider-project-id" value={draft.projectId} maxLength={165} autoComplete="off" spellCheck={false} placeholder="proj_…" disabled={Boolean(busy)}
                  aria-describedby="project-help" onChange={event => editConnection({ projectId: event.target.value.trim() })} />
                <small id="project-help">Uses this project for chat requests and filters Usage / Costs reporting to it. Find it in the selected project’s General settings.</small></div>
            </div>
            <aside className={styles.info}><strong>{draft.projectId ? "Reporting scope: selected project" : "Reporting scope: entire organization"}</strong>
              <p>{draft.projectId ? "The provider must accept this project for your chat key. This does not create a project or move past usage. Other applications in this project can still contribute to its totals."
                : "Organization-wide totals can include other projects and apps. A portal client is not the same as an OpenAI project."}</p></aside>
            {!pairComplete && <p className={styles.warning}>You changed the account scope. Go Back and enter the organization Admin key to verify the new scope.</p>}
            <p className={styles.description}>Next, the server checks the keys, requested account scope and model list. Settings are saved only after your final review.</p>
          </div>}
          {current === "Model" && <div className={styles.form}>
            <p className={styles.description}>Choose the model used by new client and admin replies. Higher reasoning effort can take longer and use more tokens; it is not a guaranteed speed setting.</p>
            {selected === "openrouter" && <label className={styles.check}><input type="checkbox" checked={draft.freeOnly} disabled={Boolean(busy)} onChange={event => updateDraft({ freeOnly: event.target.checked })} />Show free models only</label>}
            <AiModelPicker label="Model for the entire portal" value={draft.model} disabled={Boolean(busy) || !draft.verified} searchable
              options={visibleModels.map(model => ({ value: model.id, label: model.label || model.id, detail: `${model.id}${selected === "openrouter" ? model.free ? " · Free" : " · Paid / price varies" : ""}`, disabled: modelBlocked(model) }))}
              onChange={value => updateDraft({ model: value, reasoningEffort: "auto" })} />
            <div className={styles.field}><small>Exact API model ID: <code>{draft.model || "None selected"}</code>. Only the ID is sent to the provider.</small>
              {selectedModel && <small>{modelAvailabilityLabel(selectedModel)}</small>}</div>
            {effortOptions.length > 1 && <AiModelPicker label="Reasoning effort" value={effortOptions.includes(draft.reasoningEffort) ? draft.reasoningEffort : "auto"}
              options={effortOptions.map(value => ({ value, label: efforts[value] }))} disabled={Boolean(busy) || !draft.verified}
              onChange={value => updateDraft({ reasoningEffort: value })} />}
            {selected === "openrouter" && <aside className={styles.info}><strong>OpenRouter access and privacy</strong>
              {draft.account && <p>Account metadata checked. Free requests remaining today: {draft.account.freeRequests?.remaining ?? "Not supplied"}. This is not a live generation test.</p>}
              <p>Free models may be throttled or excluded by privacy/routing policies. The portal does not change these policies or silently move to a paid model.</p>
              <a href="https://openrouter.ai/settings/privacy" target="_blank" rel="noopener noreferrer">Review OpenRouter privacy settings ↗</a></aside>}
            <p className={styles.description}>Unavailable models stay disabled. A verified model list does not confirm provider credits or quota.</p>
            <button type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={loadModels}>Refresh available models</button>
          </div>}
          {current === "Review" && <div className={styles.form}>
            <ActionCue tone="warning">Shared AI connection · Applies to client chat and AOC Admin</ActionCue>
            <dl className={styles.review}>
              <div><dt>Provider</dt><dd>{names[selected]}</dd></div><div><dt>Chat API key</dt><dd>{draft.key ? "Replacement entered · hidden" : "Saved encrypted key"}</dd></div>
              <div><dt>Chat model</dt><dd>{draft.model}</dd></div><div><dt>Reasoning effort</dt><dd>{efforts[draft.reasoningEffort] || "Model default"}</dd></div>
              {selected === "openai" && <><div><dt>Reporting key</dt><dd>{draft.adminKey ? "Replacement entered · hidden" : "Saved paired key"}</dd></div>
                <div><dt>Usage / Costs scope</dt><dd>{(reporting?.scope === "project" || draft.projectId) ? "Selected project" : "Entire organization"}</dd></div>
                <div><dt>Organization ID</dt><dd>{reporting?.organizationId || draft.organizationId || "Not supplied by provider · automatic"}</dd></div>
                <div><dt>Project ID</dt><dd>{reporting?.projectId || draft.projectId || "No project filter · organization-wide"}</dd></div>
                {!draft.projectId && reporting?.chatProjectId && <div><dt>Chat project detected</dt><dd>{reporting.chatProjectId} · reporting remains organization-wide</dd></div>}</>}
            </dl>
            <p className={styles.description}>Saving rechecks provider access and securely stores the configuration. It does not generate a reply, purchase credits or change client plans. Existing in-flight replies keep their original configuration.</p>
            <details className={styles.setup}><summary>Database and deployment settings</summary><p>Database: {settings.database?.connected ? "Connected" : "Unavailable"}. Database connections and the server encryption secret remain deployment settings; this wizard does not move data or change them.</p></details>
          </div>}
        </div>
      </>}
      {loading && <SetupLoader mode={loading} stage={loadingStage} provider={names[selected]} pairing={needsPair} />}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {notice && <p role="status" className={styles.notice}>{notice}</p>}
      {!settings && error && <button type="button" className={styles.secondary} onClick={() => { setError(""); setLoadingStage(0); setAttempt(value => value + 1); }}>Retry loading setup</button>}
      {settings && <footer className={styles.actions}>
        <div><p>{active?.configured ? <>Active now: <strong>{names[active.id]} · {active.model}</strong></> : "No saved provider connection yet."}</p>
          <small>Nothing changes until you save on the final step.</small></div>
        <div className={styles.navigation}>
          {step > 0 && <button type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={() => go(step - 1)}>Back</button>}
          {step === 0 && active?.configured && <button type="button" className={styles.secondary} onClick={() => closeSetup(settings)}>Cancel setup</button>}
          {current === "Review"
            ? <button type="button" className={styles.primary} disabled={Boolean(busy) || !canSave} onClick={save}>{busy === "save" ? "Saving settings…" : `Save & activate ${names[selected]}`}</button>
            : <button type="button" className={styles.primary} disabled={nextDisabled} onClick={() => needsVerificationStep ? loadModels() : go(step + 1)}>{busy === "load" ? "Verifying connection…" : nextLabel}</button>}
        </div>
      </footer>}
    </div>
  </section>;
}