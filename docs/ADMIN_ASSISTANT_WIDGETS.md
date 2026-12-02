# AOC Admin Assistant: attachments and widget mentions

Use the AOC administrator account at /admin?view=assistant.

- Click **+ ? Upload files** to stage attachments for the next message.
- Click **+ ? Dashboard widgets**, then choose Line chart, Pie chart, Bar chart,
  Dashboard, Data table or Design preview.
- Or type **@**, filter by name (for example @pi), and choose a suggestion.
  Arrow keys move through suggestions; Enter or Tab selects; Escape dismisses.
  A chosen mention appears in blue in the input and the submitted message.
- Ask a question alongside the mention and supply the figures or an attachment
  when they are not already available in the verified admin context.
- A confirmed result appears below the conversation and composer. Minimize, maximize, close
  and reopening saved widgets are local display actions and make no AI request.

The admin assistant is a separate Responses API flow from client ChatKit.
It reuses the bounded report display and static HTML isolation. A widget mention
selects a presentation format. Verified Hubstaff hour reports use the read-only
admin adapter described below; other reports require available context or supplied
data. The model must ask for missing data rather than invent it.

## Files

Up to three files, 2 MB each, with a combined 3 MB limit:
TXT, Markdown, CSV, TSV, JSON, PDF, DOCX, XLSX, PNG, JPEG or WebP.
OpenRouter currently accepts the text/data/image subset in this admin flow;
export Office/PDF data as CSV or text for that provider. Image/document reading
also requires a compatible selected model.

Text/data content is UTF-8, limited to 24,000 characters across the request and
redacted using the existing credential rules. Document/image input is sent inline
to the configured provider only on **Ask assistant**. File extension, size and
content signature checks run on the server after admin authentication.
The server does not fetch user-supplied file URLs or execute attachments.

There is no new storage table, migration, environment variable, file-library
publication or provider file upload. Contents are request-only. Browser history
retains file names and confirmed generated reports, but not attachment bytes.
A small bounded in-memory cache supports explicit retry during the current visit;
after reload, reattach the source files to retry an attachment request.

## Request and response

The existing origin check, AOC admin authorization, selected-client lookup,
site-wide provider/model, company knowledge and admin usage audit remain in use.
The renderer is available by default with `tool_choice: "auto"`. A selection or
recognized @mention narrows the output format. The server validates and redacts
completed renderer output and emits a dashboard event. Opening the preview uses
the saved output in the browser. Missing evidence can produce a clarifying reply.

Charts reuse zero/null handling, finite number checks, source/period labels,
accessible data tables and CSV formula protection. HTML drafts are static,
sanitized, rendered in an empty sandbox with a restrictive CSP and cannot run
scripts, access the portal or load remote assets.

Only the admin interface is changed. No client-facing sidebar item is added.
The client output component exports its existing report renderer for reuse;
its ChatKit tools, navigation and output retrieval remain unchanged.

## Validation

Offline:
node --conditions=react-server --test tests/admin-assistant-widgets.test.mjs tests/admin-assistant-route.test.mjs

Desktop and touch browser fixtures (all AI responses are mocked):
node node_modules/@playwright/test/cli.js test --config tests/client-readiness/playwright.config.mjs tests/client-readiness/browser/admin-composer.spec.mjs

Provider-specific live inference quality, model access, quotas and response latency
require a separately authorized live request; offline results do not establish them.


## Verified Hubstaff hour widgets

The assistant can call the read-only hours report tool from an ordinary request.
The backend resolves the registered client and assigned Hubstaff project. Explicit
all-client reports use bounded pages. Organization and project IDs are resolved
server-side.

Current-month hours are the default and the displayed date range is explicit.
Named historical months, years and explicit ISO date ranges are supported up to
one year per report, within Hubstaff's existing retention limits. Unbounded
history and future-only periods produce a clear data-needed state.

Tracked time, actual hour-budget balance and estimated time remaining from a
monetary budget are separate fields. Requests for hours remaining use the budget
balance where available; rate-based conversions are explicitly labeled estimates.
Unknown or incomplete data remains unavailable, not zero. Long daily series are
grouped by calendar month for the chart.

Reads have a shared 12-second deadline, at most three concurrent clients and at
most 20 connected projects per request. Up to 50 client rows can be listed;
deferred/unavailable rows are marked and partial coverage is explicit. Selecting
a client narrows the report. The existing Hubstaff adapter caches data for up to
60 seconds.

A model may read connected evidence before calling the renderer, with each
model call recorded in AI usage. Open, reopen and download the resulting preview
without another model call.

## Model-generated widget reliability

The tool now has a ready/needs_data contract. Missing evidence produces a normal
widget notice and a focused question, not a malformed-chart exception. Chart
schemas constrain the requested type; compatible aliases and safe color/number
representations are normalized. Finite values, aligned series, source/period
labels and sandboxed HTML remain mandatory.

Repeated stream representations of the same function call are deduplicated.
Invalid payloads produce a safe reason code (without raw arguments or secrets).
No automatic paid repair request is made.

Additional offline checks:
node --conditions=react-server --test tests/admin-hour-widgets.test.mjs tests/admin-widget-sdk.test.mjs

All six types are also covered in the desktop/touch admin composer browser suite.
The SDK test uses the installed OpenAI client with a simulated SSE transport;
it does not validate a provider account's live inference behavior or quota.


## Placement and saved display state

Open a saved output from its chat card or **Generated files** in the floating
window. Close the preview or press Escape to return to the conversation. Each
conversation has its own generated files, saved under the current administrator
in this browser. Opening a preview or downloading an existing output does not
call the model again.

For a revision, the assistant can read a bounded copy of the saved output and
reuse its source, client and reporting period. Saved browser data does not
authorize further access to a client or connected source.
