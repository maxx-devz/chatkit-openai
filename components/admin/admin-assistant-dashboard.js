"use client";

import {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  Report,
} from "@/components/ai-assistant/assistant-output-panel";

import {
  validOutput,
  isolatedDocument,
} from "@/lib/assistant-output-format";

import InteractiveReportFrame from "@/components/ai-assistant/interactive-report-frame";
import { validInteractiveReport } from "@/lib/interactive-report";
import { WidgetIcon } from "./admin-assistant-composer";
import { renderAdminReportDocument, adminLayoutBindings } from "@/lib/admin-report-layout";

import styles from "./admin-assistant-dashboard.module.css";


/*
 * Identify the presentation type from the saved output.
 */
function getOutputInfo(output) {
  if (output.kind === "html") {
    return {
      label: "HTML design",
      icon: "design",
      tone: "design",
    };
  }

  if (output.kind === "report" && validInteractiveReport(output.content)) {
    return {label:"Interactive report",icon:"dashboard",tone:"report"};
  }
  if (output.kind === "report" && adminLayoutBindings(output.content.layoutHtml,output.content)) {
    return {label:"Custom report",icon:"dashboard",tone:"report"};
  }
  const charts = output.content?.charts || [];

  if (charts.length > 1) {
    return {
      label: "Dashboard",
      icon: "dashboard",
      tone: "report",
    };
  }

  if (charts.length === 1) {
    const types = {
      line: {
        label: "Line chart",
        icon: "line",
        tone: "report",
      },

      bar: {
        label: "Bar chart",
        icon: "bar",
        tone: "report",
      },

      donut: {
        label: "Pie chart",
        icon: "pie",
        tone: "report",
      },
    };

    if (types[charts[0].type]) {
      return types[charts[0].type];
    }
  }

  if (output.content?.table) {
    return {
      label: "Data table",
      icon: "table",
      tone: "report",
    };
  }

  return {
    label: "Report",
    icon: "dashboard",
    tone: "report",
  };
}


function outputDate(value) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}


/*
 * Reusable card:
 *
 * 1. Inside an assistant message.
 * 2. Inside the generated-files sidebar.
 */
export function AdminOutputCard({
  output,
  onOpen,
  compact = false,
}) {
  if (!validOutput(output)) {
    return null;
  }

  const info = getOutputInfo(output);

  const status = output.needsData
    ? "Data needed"
    : output.reportStatus === "partial"
      ? "Partial data"
      : "";

  return (
    <button
      type="button"
      className={[
        styles.fileCard,
        compact
          ? styles.sidebarCard
          : styles.chatCard,
      ].join(" ")}
      aria-label={
        `${compact
          ? "Open generated file"
          : "Open preview"}: ${output.title}`
      }
      aria-haspopup="dialog"
      onClick={(event) =>
        onOpen?.(output.id, event.currentTarget)
      }
    >
      <span
        className={styles.fileIcon}
        data-tone={info.tone}
      >
        <WidgetIcon name={info.icon} />
      </span>

      <span className={styles.fileInformation}>
        <strong className={styles.fileTitle}>
          {output.title}
        </strong>

        <span className={styles.fileMeta}>
          {info.label}

          {compact && (
            <> · {outputDate(output.createdAt)}</>
          )}
        </span>

        {status && (
          <span className={styles.dataNotice}>
            {status}
          </span>
        )}

        {!compact && (
          <span className={styles.cardAction}>
            Open preview
          </span>
        )}
      </span>

      <span
        className={styles.openIcon}
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M7 17 17 7M7 7h10v10" />
        </svg>
      </span>
    </button>
  );
}


/*
 * Wide-screen preview.
 *
 * Uses the native dialog element to place the preview
 * above the entire application, rather than inside
 * the scrollable conversation.
 */
function PreviewDialog({
  output,
  trigger,
  onDismiss,
}) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);

  const titleId = `admin-preview-title-${output.id}`;
  const info = getOutputInfo(output);
  const [showData,setShowData] = useState(false);
  const interactive = output.kind === "report" && validInteractiveReport(output.content);
  const customDocument = useMemo(() => output.kind === "report" && !interactive
    ? renderAdminReportDocument(output.content) : null, [output, interactive]);
  const hasPresentation = interactive || Boolean(customDocument);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;

    if (!dialog) {
      return;
    }

    const previousFocus =
      trigger || document.activeElement;

    const previousOverflow =
      document.body.style.overflow;

    const scrollX = window.scrollX;
    const scrollY = window.scrollY;

    if (!dialog.open) {
      dialog.showModal();
    }

    document.body.style.overflow = "hidden";

    closeRef.current?.focus({
      preventScroll: true,
    });

    return () => {
      if (dialog.open) {
        dialog.close();
      }

      document.body.style.overflow =
        previousOverflow;

      if (previousFocus?.isConnected) {
        previousFocus.focus({
          preventScroll: true,
        });
      }

      window.scrollTo({
        left: scrollX,
        top: scrollY,
        behavior: "instant",
      });
    };
  }, [output.id, trigger]);

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
    >
      <header className={styles.dialogHeader}>
        <div className={styles.dialogIdentity}>
          <span
            className={styles.fileIcon}
            data-tone={info.tone}
          >
            <WidgetIcon name={info.icon} />
          </span>

          <div className={styles.dialogTitle}>
            <span>{info.label}</span>

            <h2 id={titleId}>
              {output.title}
            </h2>
          </div>
        </div>

        <button
          ref={closeRef}
          type="button"
          className={styles.closeButton}
          onClick={onDismiss}
          aria-label="Close preview"
          title="Close preview"
        >
          <WidgetIcon name="close" />
          <span>Close</span>
        </button>
      </header>

      {hasPresentation && <div className={styles.presentationToolbar} role="group" aria-label="Report view">
        <button type="button" aria-pressed={!showData} onClick={()=>setShowData(false)}>{interactive ? "Interactive view" : "Custom view"}</button>
        <button type="button" aria-pressed={showData} onClick={()=>setShowData(true)}>Data & charts</button>
        <span>Saved data · No live requests from this preview</span>
      </div>}
      <div
        className={styles.dialogBody}
        data-kind={hasPresentation&&!showData?"custom":output.kind}
      >
        {interactive && !showData ? (
          <InteractiveReportFrame className={styles.customReportFrame} title={output.title} content={output.content} />
        ) : customDocument&&!showData ? (
          <iframe className={styles.customReportFrame} sandbox="" referrerPolicy="no-referrer"
            title={`${output.title} custom report`} srcDoc={isolatedDocument(customDocument)} />
        ) : output.kind === "report" ? (
          <>
          {output.layoutStatus==="fallback"&&<p className={styles.previewHint}>The custom layout did not pass validation. The complete report is shown below.</p>}
          <Report
            content={output.content}
            outputId={`admin-modal-${output.id}`}
          />
          </>
        ) : (
          <>
            <p className={styles.previewHint}>
              Static design preview · Form fields
              and buttons are for display.
            </p>

            <iframe
              className={styles.previewFrame}
              sandbox=""
              referrerPolicy="no-referrer"
              title={`${output.title} preview`}
              srcDoc={isolatedDocument(
                output.content.html
              )}
            />
          </>
        )}
      </div>
    </dialog>
  );
}


/*
 * Generated-files sidebar.
 *
 * All outputs come from the current conversation.
 * Opening a saved output does not call the AI API.
 */
const AdminAssistantDashboard = forwardRef(
  function AdminAssistantDashboard(
    { messages = [] },
    ref
  ) {
    const [selection, setSelection] =
      useState(null);

    const outputs = useMemo(() => {
      const seen = new Set();

      return [...messages]
        .reverse()
        .filter((message) => {
          if (
            message.role !== "assistant" ||
            message.pending ||
            message.paused ||
            message.errorMessage ||
            !validOutput(message.dashboard)
          ) {
            return false;
          }

          const id = message.dashboard.id;

          if (seen.has(id)) {
            return false;
          }

          seen.add(id);

          return true;
        })
        .map(message => message.dashboard);
    }, [messages]);

    const selectedOutput = outputs.find(
      output => output.id === selection?.id
    );

    useImperativeHandle(
      ref,
      () => ({
        open(id, trigger) {
          if (
            outputs.some(output => output.id === id)
          ) {
            setSelection({
              id,
              trigger:
                trigger || document.activeElement,
            });
          }
        },
      }),
      [outputs]
    );

    function openOutput(id, trigger) {
      setSelection({ id, trigger });
    }

    function closeOutput() {
      setSelection(null);
    }

    return (
      <aside
        className={styles.workspace}
        aria-label="Generated files"
      >
        <header className={styles.libraryHeader}>
          <div className={styles.libraryHeading}>
            <WidgetIcon name="dashboard" />

            <h3>Generated files</h3>
          </div>

          <span className={styles.fileCount}>
            {outputs.length}
          </span>
        </header>

        <p className={styles.libraryDescription}>
          This conversation
        </p>

        {outputs.length > 0 ? (
          <div className={styles.fileList}>
            {outputs.map(output => (
              <AdminOutputCard
                key={output.id}
                output={output}
                compact
                onOpen={openOutput}
              />
            ))}
          </div>
        ) : (
          <div className={styles.emptyState}>
            <span className={styles.emptyIcon}>
              <WidgetIcon name="dashboard" />
            </span>

            <strong>No generated outputs yet.</strong>

            <p>
              Charts, reports and HTML designs
              will appear here.
            </p>
          </div>
        )}

        {outputs.length > 0 && (
          <p className={styles.libraryFooter}>
            Saved in this conversation.
          </p>
        )}

        {selectedOutput && (
          <PreviewDialog
            key={selectedOutput.id}
            output={selectedOutput}
            trigger={selection.trigger}
            onDismiss={closeOutput}
          />
        )}
      </aside>
    );
  }
);

export default AdminAssistantDashboard;