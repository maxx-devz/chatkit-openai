"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { DEFAULT_BUILDER_CONFIG, validateBuilderConfig } from "@/lib/builder-config";
import styles from "./assistant-builder.module.css";

const STEPS = [
  { id: "configure", title: "Configure", description: "Set behavior and tools" },
  { id: "test", title: "Test draft", description: "Try a client question" },
  { id: "publish", title: "Review & publish", description: "Apply the saved settings" },
];
const numberLabel = new Intl.NumberFormat("en-US");
const versionDate = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
const TOOLS = [
  { key: "documents", limit: "documentLimit", name: "Word documents", attempts: "Document attempts per month", description: "Create downloadable .docx files." },
  { key: "images", limit: "imageLimit", name: "Image generation", attempts: "Image attempts per month", description: "Create images. Provider image charges apply." },
];

function matchesConfig(first, second) {
  return Object.keys(DEFAULT_BUILDER_CONFIG).every((key) =>
    JSON.stringify(first[key]) === JSON.stringify(second[key]));
}

async function readResponse(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "The request could not be completed.");
  return data;
}

function TextSetting({ label, value, maxLength, placeholder, onChange }) {
  return (
    <label className={styles.field}>
      <span>{label} <small>Optional</small></span>
      <textarea rows={4} maxLength={maxLength} value={value} onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder} />
      <small className={styles.count}>{numberLabel.format(value.length)} / {numberLabel.format(maxLength)}</small>
    </label>
  );
}

function Configure({ draft, edit, busy, needsSave, conflict, onContinue }) {
  return (
    <>
      <header className={styles.panelHeader}>
        <h2 tabIndex={-1}>Configure the client assistant</h2>
        <p>Start with instructions and reference facts. Leave either blank to use the portal defaults.</p>
      </header>
      <fieldset disabled={Boolean(busy)} className={styles.fields}>
        <TextSetting label="How should it respond?" value={draft.instructions} maxLength={12000}
          placeholder="For example, use plain language and ask for missing details before drafting a proposal."
          onChange={(value) => edit("instructions", value)} />
        <TextSetting label="What should it know about this client?" value={draft.knowledge} maxLength={16000}
          placeholder="For example, approved services, product details or answers to common client questions."
          onChange={(value) => edit("knowledge", value)} />

        <div className={styles.options}>
          <details>
            <summary>Tools & monthly limits
              <small>{TOOLS.filter(({ key }) => draft[key]).length} enabled</small>
            </summary>
            <div className={styles.optionBody}>
              {TOOLS.map(({ key, limit, name, attempts, description }) => (
                <div className={styles.tool} key={key}>
                  <div>
                    <label className={styles.check}><input type="checkbox" checked={draft[key]}
                      onChange={(event) => edit(key, event.target.checked)} />{name}</label>
                    <p>{description}</p>
                  </div>
                  <label className={styles.field}>
                    <span>{attempts}</span>
                    <input type="number" min="1" max="500" step="1" value={draft[limit]}
                      onChange={(event) => edit(limit, event.target.value === "" ? "" : event.target.valueAsNumber)} />
                  </label>
                </div>
              ))}
              <p>Limits apply across the client’s users. Failed attempts count. Limits reset monthly in UTC.</p>
            </div>
          </details>
          <details>
            <summary>Welcome message & suggestions</summary>
            <div className={styles.optionBody}>
              <div className={styles.appearance}>
                <label className={styles.field}>Greeting
                  <input value={draft.greeting} maxLength={160} onChange={(event) => edit("greeting", event.target.value)} />
                </label>
                <label className={styles.field}>Accent color
                  <input type="color" value={draft.accent} onChange={(event) => edit("accent", event.target.value)} />
                </label>
              </div>
              {[0, 1, 2].map((index) => (
                <label key={index} className={styles.field}>Suggested question {index + 1}
                  <input maxLength={200} value={draft.starters[index] || ""} onChange={(event) => {
                    const starters = [0, 1, 2].map((position) => draft.starters[position] || "");
                    starters[index] = event.target.value;
                    edit("starters", starters);
                  }} />
                </label>
              ))}
            </div>
          </details>
          <details>
            <summary>Advanced · OpenAI knowledge store</summary>
            <div className={styles.optionBody}>
              <label className={styles.field}>OpenAI knowledge store ID
                <input value={draft.vectorStoreId} maxLength={200} onChange={(event) => edit("vectorStoreId", event.target.value)}
                  placeholder="vs_…" />
              </label>
              <label className={styles.check}><input type="checkbox" checked={draft.fileSearch}
                onChange={(event) => edit("fileSearch", event.target.checked)} />Enable search in this store</label>
              <p>Optional. Use a store containing only this client’s approved files. Search requires OpenAI as the active provider. Saving the ID doesn’t verify access to the store.</p>
            </div>
          </details>
        </div>
      </fieldset>
      <footer className={styles.panelFooter}>
        <small>{needsSave ? "Save a draft to unlock testing. The optional fields can stay blank." : "Continue with this saved draft."}</small>
        <button className={styles.primary} disabled={Boolean(busy) || conflict} onClick={onContinue}>
          {busy === "save" ? "Saving…" : needsSave ? "Save draft & continue" : "Continue to test"}
        </button>
      </footer>
    </>
  );
}

function TestDraft({ name, draft, messages, prompt, setPrompt, transcript, busy, onTest, onClear, onReview }) {
  return (
    <>
      <header className={styles.panelHeader}>
        <h2 tabIndex={-1}>Test as {name}</h2>
        <p>Try the saved draft before making it live. Test replies use provider credits and stay out of client history.</p>
      </header>
      <div className={styles.transcript} ref={transcript} aria-label="Draft conversation" aria-live="polite" aria-busy={busy === "preview"}>
        {!messages.length && (
          <div className={styles.welcome} style={{ borderColor: draft.accent }}>
            <h3>{draft.greeting}</h3>
            <div className={styles.starters}>
              {draft.starters.filter(Boolean).map((starter, index) => (
                <button key={index} disabled={Boolean(busy)} onClick={() => setPrompt(starter)}>{starter}</button>
              ))}
            </div>
          </div>
        )}
        {messages.map((message, index) => (
          <article className={message.role === "user" ? styles.userMessage : styles.assistantMessage} key={index}>
            <strong>{message.role === "user" ? "You" : "Assistant"}</strong>
            <p>{message.content}</p>
            {message.files?.map((file) => (
              <a className={styles.download} key={file.id} href={"/api/assistant-files/" + file.id + "?preview=1"}
                target="_blank" rel="noopener noreferrer">Download {file.filename} ↗</a>
            ))}
          </article>
        ))}
        {busy === "preview" && <p role="status">Waiting for the assistant…</p>}
      </div>
      <form className={styles.composer} onSubmit={onTest}>
        <label className={styles.field}>Test question
          <textarea value={prompt} maxLength={12000} rows={2} onChange={(event) => setPrompt(event.target.value)}
            disabled={Boolean(busy)} placeholder="Ask the kind of question this client would ask." />
        </label>
        <div className={styles.composerActions}>
          <button type="button" disabled={Boolean(busy) || !messages.length} onClick={onClear}>Clear chat</button>
          <button className={styles.primary} disabled={Boolean(busy) || !prompt.trim()} type="submit">
            {busy === "preview" ? "Testing…" : "Send test"}
          </button>
        </div>
      </form>
      <footer className={styles.panelFooter}>
        <small>Testing is optional. The preview has limited access to live sources and allows 20 replies per staff account per hour.</small>
        <button disabled={Boolean(busy)} onClick={onReview}>Continue to review</button>
      </footer>
    </>
  );
}

function Review({ state, busy, unpublished, tested, onConfigure, onPublish, onRestore, onReset }) {
  const config = state.draft;
  const canPublish = unpublished || !state.publishedVersion;
  const enabledTools = TOOLS.filter(({ key }) => config[key]).map(({ name }) => name).join(", ");
  const knowledge = [
    config.knowledge && "Reference text",
    config.vectorStoreId && config.fileSearch && "OpenAI store search",
  ].filter(Boolean).join(", ");
  return (
    <>
      <header className={styles.panelHeader}>
        <h2 tabIndex={-1}>Review settings for {state.name}</h2>
        <p>Publishing applies this client’s saved configuration to new AI replies. Clients can reload to see welcome-screen changes.</p>
      </header>
      <div className={styles.fields}>
        <dl className={styles.reviewList}>
          <div><dt>Response instructions</dt><dd>{config.instructions ? "Client instructions added" : "Portal defaults"}</dd></div>
          <div><dt>Client knowledge</dt><dd>{knowledge || "No client reference text or store search"}</dd></div>
          <div><dt>Generation tools</dt><dd>{enabledTools || "Off"}</dd></div>
          <div><dt>Welcome message</dt><dd>{config.greeting}</dd></div>
          <div><dt>Test result</dt><dd>{tested ? "Test reply received for this draft" : "No test for this draft in this session"}</dd></div>
        </dl>
        <div className={styles.options}>
          <details>
            <summary>Version history</summary>
            <div className={styles.optionBody}>
              <p>Restore any published version into the editor, then save and publish it to apply it.</p>
              {!state.history.length && <p>No published versions yet.</p>}
              {state.history.map((version) => (
                <div className={styles.version} key={version.version}>
                  <div><strong>Version {version.version}</strong>
                    <small>{versionDate.format(new Date(version.published_at))} UTC</small>
                  </div>
                  <button disabled={Boolean(busy)} onClick={() => onRestore(version)}>Restore to editor</button>
                </div>
              ))}
              {state.revision > 0 && (
                <button disabled={Boolean(busy)} onClick={onReset}>{busy === "reset" ? "Resetting…" : "Reset draft to live"}</button>
              )}
            </div>
          </details>
        </div>
      </div>
      <footer className={styles.panelFooter}>
        <button disabled={Boolean(busy)} onClick={onConfigure}>Back to configure</button>
        <button className={styles.primary} disabled={Boolean(busy) || !canPublish} onClick={onPublish}>
          {busy === "publish" ? "Publishing…" : canPublish ? "Publish for " + state.name : "No changes to publish"}
        </button>
      </footer>
    </>
  );
}

export default function AssistantBuilder({ initialData }) {
  const [state, setState] = useState(initialData.state);
  const [draft, setDraft] = useState(initialData.state?.draft);
  const [step, setStep] = useState("configure");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [messages, setMessages] = useState([]);
  const [prompt, setPrompt] = useState("");
  const [tested, setTested] = useState(false);
  const [reviewUnlocked, setReviewUnlocked] = useState(false);
  const transcript = useRef(null);
  const panel = useRef(null);
  const previousStep = useRef(step);
  const dirty = Boolean(state && !matchesConfig(draft, state.draft));
  const unpublished = Boolean(state && !matchesConfig(state.draft, state.live));
  const needsSave = dirty || !state?.revision;
  const canTest = !needsSave && !state?.conflict;
  const lockedSteps = {
    test: canTest ? "" : "Save a draft first",
    publish: canTest && reviewUnlocked ? "" : "Continue from Step 2",
  };
  const liveLabel = state?.publishedVersion ? "Live version " + state.publishedVersion : "Existing settings are live";
  const draftLabel = dirty ? "Unsaved edits" : unpublished ? "Draft ready for review" : state?.revision ? "Draft matches live" : "No draft saved";

  useEffect(() => {
    if (!dirty) return;
    const warn = (event) => { event.preventDefault(); event.returnValue = ""; };
    const confirmNavigation = (event) => {
      const link = event.target.closest?.("a[href]");
      if (!link || link.target === "_blank" || event.defaultPrevented || event.button !== 0
        || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const destination = new URL(link.href);
      if (destination.pathname === window.location.pathname && destination.search === window.location.search
        && destination.origin === window.location.origin) return;
      if (!window.confirm("Leave Assistant Settings and discard your unsaved edits?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", confirmNavigation, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", confirmNavigation, true);
    };
  }, [dirty]);

  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [messages, busy, step]);

  useEffect(() => {
    if (previousStep.current !== step) panel.current?.querySelector("h2")?.focus();
    previousStep.current = step;
  }, [step]);

  function apply(next) {
    setState(next);
    setDraft(next.draft);
    setMessages([]);
    setTested(false);
    setReviewUnlocked(false);
  }

  function edit(key, value) {
    setDraft((previous) => ({ ...previous, [key]: value }));
    setReviewUnlocked(false);
    setNotice("");
  }

  async function selectClient(id) {
    if (busy || (dirty && !window.confirm("Discard unsaved edits to load the selected client’s settings?"))) return;
    setBusy("loading");
    setError("");
    setNotice("");
    try {
      const data = await fetch("/api/builder?clientId=" + encodeURIComponent(id), { cache: "no-store" }).then(readResponse);
      apply(data.state);
      const url = new URL(window.location.href);
      url.searchParams.set("clientId", data.state.clientId);
      window.history.replaceState(null, "", url);
      setPrompt("");
      setStep("configure");
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy("");
    }
  }

  async function save(action, nextStep) {
    if (busy || (action === "publish" && lockedSteps.publish)) return;
    if (action === "reset" && !window.confirm("Replace this draft with the settings currently live for " + state.name + "?")) return;
    setError("");
    setNotice("");
    try {
      const config = action === "save" ? validateBuilderConfig(draft) : undefined;
      setBusy(action);
      const data = await fetch("/api/builder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: state.clientId, revision: state.revision, liveFingerprint: state.liveFingerprint, action, config,
        }),
      }).then(readResponse);
      apply(data.state);
      if (action === "publish") setReviewUnlocked(true);
      if (action !== "save") setPrompt("");
      if (nextStep) setStep(nextStep);
      setNotice(action === "publish" ? "Version " + data.state.publishedVersion + " is live for " + state.name + "."
        : action === "reset" ? "Draft reset to the live settings." : "Draft saved for " + state.name + ".");
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy("");
    }
  }

  async function test(event) {
    event.preventDefault();
    if (!prompt.trim() || busy || !canTest) return;
    const message = { role: "user", content: prompt.trim() };
    const previous = [...messages, message];
    const input = previous.slice(-11).map(({ role, content }) => ({ role, content }));
    while (input.length > 1 && input.reduce((sum, item) => sum + item.content.length, 0) > 30000) input.shift();
    setMessages(previous);
    setPrompt("");
    setBusy("preview");
    setError("");
    setNotice("");
    try {
      const result = await fetch("/api/builder/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: state.clientId, revision: state.revision, messages: input }),
      }).then(readResponse);
      setMessages([...previous, { role: "assistant", content: result.text, files: result.files || [] }]);
      setTested(true);
    } catch (failure) {
      setError(failure.message);
      setMessages(messages);
      setPrompt(message.content);
    } finally {
      setBusy("");
    }
  }

  function restore(version) {
    if (dirty && !window.confirm("Replace your unsaved edits with version " + version.version + "?")) return;
    setDraft(version.config);
    setReviewUnlocked(false);
    setMessages([]);
    setPrompt("");
    setTested(false);
    setError("");
    setNotice("Version " + version.version + " loaded into the editor. Save it to test or publish it.");
    setStep("configure");
  }

  if (!state) {
    return (
      <section className={styles.unavailable}>
        <h2>Set up your first client assistant</h2>
        <p>Create a client account first, then return here to configure its assistant.</p>
        <Link href="/admin?view=clients" prefetch={false}>Open Clients →</Link>
      </section>
    );
  }

  const accessHref = "/admin?" + new URLSearchParams({ view: "clients", client: state.slug, tab: "access" });
  return (
    <div className={styles.page} data-admin-embedded>
      <header className={styles.clientHeader}>
        <div>
          <p className={styles.context}>Client assistant</p>
          <h2>{state.name}</h2>
          <div className={styles.statusLine}>
            <span className={styles.live}>{liveLabel}</span>
            <span className={dirty || unpublished ? styles.attention : styles.quiet}>{draftLabel}</span>
          </div>
        </div>
        <label className={styles.clientPicker}>Client account
          <select value={state.clientId} disabled={Boolean(busy)} onChange={(event) => selectClient(event.target.value)}>
            {initialData.clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
          </select>
        </label>
      </header>

      <nav className={styles.steps} aria-label="Assistant setup steps">
        {STEPS.map(({ id, title, description }, index) => (
          <button type="button" key={id} disabled={Boolean(busy || lockedSteps[id])} aria-current={step === id ? "step" : undefined}
            aria-controls="assistant-setup-panel" onClick={() => setStep(id)}>
            <span className={styles.stepNumber}>{index + 1}</span>
            <span><strong>{title}</strong><small>{lockedSteps[id] || description}</small></span>
          </button>
        ))}
      </nav>

      <div className={styles.feedback}>
        {busy === "loading" && <p className={styles.notice} role="status">Loading client settings…</p>}
        {error && <p className={styles.error} role="alert">{error}</p>}
        {notice && <p className={styles.notice} role="status">{notice}</p>}
        {state.conflict && (
          <div className={styles.conflict} role="alert">
            <p>Live settings changed since this draft was created. Copy any edits you want to keep, then reset the draft before publishing.</p>
            <button disabled={Boolean(busy)} onClick={() => save("reset", "configure")}>Reset draft to live</button>
          </div>
        )}
      </div>

      <div className={styles.workspace}>
        <section ref={panel} id="assistant-setup-panel" className={styles.panel} aria-label={STEPS.find(({ id }) => id === step).title}
          aria-busy={Boolean(busy)}>
          {step === "configure" && <Configure draft={draft} edit={edit} busy={busy} needsSave={needsSave} conflict={state.conflict}
            onContinue={() => needsSave ? save("save", "test") : setStep("test")} />}
          {step === "test" && <TestDraft name={state.name} draft={draft} messages={messages} prompt={prompt}
            setPrompt={setPrompt} transcript={transcript} busy={busy}
            onTest={test} onClear={() => setMessages([])} onReview={() => {
              setReviewUnlocked(true);
              setStep("publish");
            }} />}
          {step === "publish" && <Review state={state} busy={busy} unpublished={unpublished}
            tested={tested} onConfigure={() => setStep("configure")}
            onPublish={() => save("publish")} onRestore={restore} onReset={() => save("reset", "configure")} />}
        </section>

        <aside className={styles.side}>
          <section className={styles.sideCard}>
            <h2>Client access</h2>
            <dl className={styles.access}>
              <div><dt>Portal</dt><dd className={state.portalEnabled ? styles.live : styles.attention}>{state.portalEnabled ? "Enabled" : "Paused"}</dd></div>
              <div><dt>AI chat</dt><dd className={state.aiEnabled ? styles.live : styles.attention}>{state.aiEnabled ? "Enabled" : "Paused"}</dd></div>
            </dl>
            <Link href={accessHref} prefetch={false}>Manage client access →</Link>
          </section>
          <section className={styles.sideCard}>
            <h2>Related settings</h2>
            <ul className={styles.related}>
              <li><Link href={"/admin/dashboard-appearance?clientId="+encodeURIComponent(state.clientId)} prefetch={false}>Dashboard Appearance <span aria-hidden="true">↗</span></Link></li>
              <li><Link href="/admin/sources" prefetch={false}>Company knowledge <span aria-hidden="true">↗</span></Link></li>
              <li><Link href="/admin/client-documents" prefetch={false}>Shared documents <span aria-hidden="true">↗</span></Link></li>
              <li><Link href="/admin?view=usage" prefetch={false}>AI model & usage <span aria-hidden="true">↗</span></Link></li>
              <li><Link href={"/admin/credits?client=" + state.clientId} prefetch={false}>Plans & credits <span aria-hidden="true">↗</span></Link></li>
            </ul>
          </section>
          <button className={styles.reload} type="button" disabled={Boolean(busy)} onClick={() => selectClient(state.clientId)}>
            Reload saved settings
          </button>
        </aside>
      </div>
    </div>
  );
}
