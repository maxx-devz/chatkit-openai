# Client reports, charts and HTML previews

This feature runs only in the authenticated client assistant. It adds no sidebar,
admin screen, external renderer or database table. Existing ChatKit conversation
widgets store each output; the generated-output workspace appears above the chat only
when the selected conversation has outputs.

## Use

Restart local npm run dev after updating so the separate Python process loads
visual_outputs.py. Existing provider settings and Google connections are reused.

Examples in Work questions:

- "Create a report of this month's project updates with a bar chart of recorded
  task hours. State the reporting period and any coverage gaps."
- "Turn these numbers into a line chart: January 12, February 18, March 15."
- "Design an HTML/CSS landing page for a golf store and show the preview above
  the chat."
- "Make that design more compact and change the accent to navy."

General chat can visualize user-provided figures and produce static designs,
but cannot fetch project facts. Work reports use the existing scoped project
tools; chart rendering does not turn an incomplete index into full-history data.
The assistant is instructed to retrieve evidence before a project report, label
sources/periods and acknowledge missing data. Factual reliability still depends
on the model and available source records.

The current client's existing AI access, provider quota and plan activation
still control whether a new reply can run. No billing or allowance settings are
changed. Only the normal configured provider response/tool tokens are used;
viewing, switching and downloading saved outputs makes no model call.

## Storage and access

The widget button action show_visual_output carries versioned output metadata
and a JSON-encoded content body. The content is encoded because the installed
ChatKit widget serializer removes null list entries from nested object payloads.
Encoding preserves missing observations and label alignment.

GET /api/assistant-outputs resolves the client/user through the existing
client.ai.use authorization. Every query filters client_id, user_id, thread_id
and the thread's chat_mode. Request parameters cannot select a different client
or user. Lists return metadata for the latest 12 outputs; details fetch one
selected output. Older widget cards can reopen versions outside the recent dropdown. Conversation deletion removes outputs through the existing
item foreign key. This is application authorization, not a new RLS guarantee.

No DDL, provider-specific database extension, browser database access, payment
mutation or schema migration is introduced. Node runtime reads use
lib/database.js; Python uses the existing request connection.

## Display and bounds

Reports support metrics, up to six bar/line/doughnut charts, text sections,
bounded tables and coverage notes. Numbers must be finite; labels and series
must align. Null means unavailable and zero remains zero. Chart data can be
viewed in accessible tables and downloaded as CSV. String cells that could be
spreadsheet formulas are neutralized.

HTML is a static HTML/CSS draft. Active elements, remote assets, forms, event
handlers, SVG/MathML and network-bearing CSS are filtered on generation and
again on server reads. Preview frames have an empty sandbox, no same-origin or
script permission and a restrictive CSP. Downloaded HTML retains the CSP.
Buttons/inputs in a design are disabled. No generated JavaScript executes in the portal,
changes a website, accesses client credentials or publishes a page.

Existing credential and private source-detail filters apply before persistence,
including inline CSS. These heuristics do not establish that every possible
sensitive fact has been classified. Approved source access and existing company
guidance remain necessary.

Outputs are bounded to 60,000 input characters / 180,000 serialized bytes and
share the existing two-generated-outputs/files-per-reply safeguard. These are
rendering/storage limits, not extra monthly AI billing.

## Verification

- Python: visual output validation, real widget serialization, null/zero
  preservation, HTML filtering, private metadata redaction, client/preview
  scoping, shared generation bound and both chat modes.
- Node: shape validation, output access, auth denial, downloads and CSV safety.
- PostgreSQL: scripts/check-assistant-outputs-database.mjs uses TEMP tables in a
  rolled-back transaction; tests actual JSON paths, tenant/user/mode isolation
  and conversation-deletion cascade without changing application records.
- Browser: tests/client-readiness/browser/visual-outputs.spec.mjs mocks the
  ChatKit browser runtime and every API, using synthetic data on desktop/touch.
  Tests automatic display, reopen/reload, chart data/export, conversation/mode
  switching and blocked script/network behavior in HTML frames.

No real AI generation or paid provider prompt is used for these tests.

## Generated dashboard workspace

Requested visuals open as independent blocks above ChatKit. Each block can be minimized, maximized in a native keyboard-accessible dialog, restored or closed. The whole workspace can be minimized or closed. Closing is a view action and preserves saved content. Open saved block and the green ChatKit references reopen it without inference.

Up to four blocks can be open together. Only open blocks load their report bodies; metadata still lists the latest 12 saved versions. View state is stored per client, conversation and mode in sessionStorage, without report bodies. Older green references continue to use the authenticated output lookup. New chat references use a native success-colored, soft, pill-shaped ChatKit Button handled on the client.

When the user asks to revise a block, read_visual_output supplies its saved data and create_visual_output accepts replace_output_id. The server checks that the prior output belongs to the current client/user/thread. It stores a new immutable version with replacesId; the workspace replaces the open card and leaves earlier versions available. No table migration or new paid test call is required.

Named revisions can call read_visual_output with the exact block title. The lookup is parameterized and scoped to the current client/user/thread, returning that title's latest saved version.
