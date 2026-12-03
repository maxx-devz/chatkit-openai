# AOC floating admin assistant

Updated: 2026-12-02.

## Review and use

Sign in with an authorized AOC administrator and open `/admin`. Use
**Assistant layout** in the assistant header to switch placements.

- **Right panel** is the default on wide screens. It stays full height beside
  the admin workspace. On narrow screens, use **Open AI Assistant** in the
  admin header to open a full-screen chat.
- **Sidebar page** restores **AI Assistant** in the admin navigation. It opens
  the dedicated view at `/admin?view=assistant`.
- **Floating window** uses the movable AOC logo. Drag the launcher or window
  header with a mouse or touch, or use Alt + arrow keys on the focused control.
- Layout changes keep the mounted conversation, draft and running reply. Your
  browser remembers the layout for the signed-in administrator.
- History supports new conversations, renaming, deleting and clearing. On small screens, use Conversation history to open the list.
- History is local to this browser and partitioned by the signed-in administrator ID. The old unassigned v1 history is retained in browser storage but is not automatically imported into another administrator's history. This is not cross-device history.
- Model and generation settings follow the saved provider settings, including changes made in AI Usage. No new environment variables or migration are required for this feature; existing authentication, provider, usage and audit prerequisites still apply.

The Super Administrator label is branding. It does not grant additional permissions, impersonation or write authority.

## Context and authorization

The Responses API receives `tool_choice: "auto"`. The assistant selects registered-client sources, saved reports, the chart renderer, or the operational record tool based on the request. Operational records and overview are read on demand through `read_admin_portal_records`. The `overview` category returns a bounded summary and relevant documentation. Lookups recheck current admin permissions and authorized client identifiers. Selected-client conversations cannot switch to a different client through operational tool arguments. Authorization is rechecked before delivering assistant text.

SQL selects explicit allowlisted columns, so stored file bytes are not serialized for metadata lookup. Optional missing columns are omitted, and modules missing required scope/filter columns remain unavailable.

Record categories cover client setup, plans and balances, credit requests/additions/runs, document metadata and publication history, cached client-library text and reference links, usage costs, sanitized AOC audit/integration records, indexing state and Website Insights metadata. Internal-only audit records are excluded. The on-demand overview includes at most 40 client summaries, four records per relevant category and a 21,000-character record budget. Tool pages include at most six records and a 16,000-character budget. Cached text excerpts are limited to 3,500 characters. Truncation and unavailable modules are explicit. At most two tool-lookup rounds are allowed per response.

Two short excerpts from a fixed documentation allowlist may accompany the overview. Existing private administrator guidance and authorized selected-client file search remain supported. Retrieved text, cached content and documents are evidence, not permission to run tools or change scope.

There is no arbitrary SQL, URL-fetch or write tool. The assistant cannot approve payments, change credits, modify clients or publish documents. Those actions stay in their existing protected admin forms.

## Approved provider and data scope

Expanded operational context and its conversation history are restricted to OpenAI at `https://api.openai.com/v1`. OpenRouter and custom proxy destinations are rejected for floating-assistant requests before expanded context is loaded or sent. The composer is disabled while OpenRouter is active. The existing non-operational legacy provider path does not receive the new overview or record tool.

The user explicitly approved sending client names/settings/counts, plan and credit amounts, client request text, shared-document titles/descriptions and cached library text, sanitized audit messages, usage costs, job/report status and selected setup documentation to OpenAI only. An earlier automatic approval rejection was resolved by this explicit, narrower approval and the destination guard.

Credentials, auth/session records, private conversation bodies, storage object paths/bytes and HR/personnel records are excluded from selectable records. Known secrets and credential-like text are redacted from the expanded context, conversation input, tool results and output using the existing redaction utilities. Responses use `store: false`; this setting does not establish a separate provider retention agreement.

## Limits

- Metadata is not complete file contents. Cached text and existing approved source excerpts may be summarized; this feature does not add arbitrary image/PDF fetching or image generation tools.
- Database facts are an as-of snapshot. Missing schema, unrecorded manual database changes and unavailable provider evidence remain unknown.
- Portal credits alone do not prove provider availability. Organization billing, quotas, model access and provider outages remain separate.
- Lookup pagination, history, context size, output tokens and runtime deadlines are bounded. The assistant must disclose incomplete evidence rather than promise knowledge of everything.
- New chats are not saved into client conversation history. Browser history remains subject to the local machine's security and should not be treated as encrypted server-side storage.

## Verification

Local verification for this change:

- 63 focused Node checks passed: record projections/scoping, current authorization and revocation, selected-client mismatch denial, secret redaction, bounded function-call continuation, stream handling, OpenAI-only destination checks and provider/model regressions. These tests use controlled database/provider doubles.
- 24 Playwright checks passed across desktop and touch/mobile: launcher movement, keyboard movement, maximize/restore/minimize, draft/history persistence, in-flight response across Admin navigation, administrator-specific history, revoked bootstrap access, provider switching and model/key controls. API responses were intercepted fixtures; these are not live-provider tests.
- Six checks passed against a newly created disposable WSL PostgreSQL database using synthetic temporary tables: schema discovery, two-client isolation, global AOC versus Internal filtering, exact cost/token aggregation, cached-text scoping and redaction. Actual generated queries were exercised against temporary relations in a read-only transaction after fixture setup. This is SQL verification, not production-role/RLS deployment verification. The disposable database was dropped afterward.
- Targeted ESLint passed without findings.
- Production build: Next.js 16.3.3 webpack production build passed in an isolated ignored folder with no environment files and no configured database. The assistant route and bootstrap route were included.

No real client data, configured remote database, provider credentials, deployment settings or migrations were changed. No live OpenAI inference or real account browser session was exercised. Existing user edits were preserved. No commit or push was performed.

## Main files

- `app/admin/layout.js`: persistent floating assistant mount.
- `components/admin/admin-floating-assistant.js` and `.module.css`: launcher, movable responsive window and current identity bootstrap.
- `components/admin/admin-assistant.js` and `.module.css`: existing chat/history adapted to the persistent window.
- `app/api/admin/assistant/context/route.js`: authorized identity and client selectors only.
- `app/api/admin/assistant/route.js`: approved destination, fresh context, streaming, auditing and authorized tool continuation.
- `lib/admin-operational-context.js`: fresh server-authorized context, documentation and reauthorized record lookup.
- `lib/admin-assistant-records.js`: explicit projections, bound SQL, scope filters and redaction.
- `app/api/admin/assistant/route.js`: bounded read-tool loop and usage recording for each model call.
- `config/assistant.js`: admin behavior instructions, separate from client instructions.
- `next.config.mjs`: fixed documentation tracing includes for the assistant route.

Provider implementation references: [function calling](https://developers.openai.com/api/docs/guides/function-calling) and [reasoning continuation](https://developers.openai.com/api/docs/guides/reasoning).

### Local reasoning-summary preview

Set `AOC_ADMIN_REASONING_PREVIEW=1` privately in `.env.local` and restart the local Next.js development server. Open the Admin Assistant through the configured loopback URL with `/admin?view=assistant&reasoningPreview=1` and start a fresh conversation with no client selected. Use a short synthetic question. In this preview, the first reply sends only the question and a public instruction, with tools disabled. Client selection, linked tasks, attachments and saved workspace data make a request ineligible for the preview. Production and Vercel previews cannot request summaries through this flag. The interface keeps summaries in memory only and supports replies without a summary.

The current GPT-6.1 Sol model supports reasoning and the Responses API documents the concise summary option for reasoning models released after GPT-5. Availability can depend on the OpenAI project. [GPT-6.1 Sol](https://developers.openai.com/api/docs/models/gpt-6.1-sol) and [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create)

The capped live probe on December 3, 2026 accepted the summary parameter but ended with a failed response and returned no summary or usage. The authorization gate and summary rendering were verified with local fixtures. Live summary delivery remains unverified.
