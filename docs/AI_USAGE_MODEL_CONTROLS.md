# AI Usage: model and reasoning controls

Implemented on `client-documents`, 27 November 2026.

## Review

Open `/admin?view=usage` with an authorized AOC administrator account. The
AI model & reasoning card appears above the usage charts.

1. Search the custom Chat model dropdown for a model available to the saved provider.
2. Select Auto, Low, Medium, High or Extra high where the model supports it.
3. Review the unsaved-change notice, then select Apply settings.
4. Wait for the server-confirmed saved notice. Reload models discards unsaved edits.

The dropdowns support keyboard navigation, Escape, search and outside-click
closing. The layout was checked at desktop and mobile widths.

Reasoning effort is a quality/latency tradeoff, not a guaranteed response speed.
Higher effort can consume more tokens. Models have different provider prices.
Model listings and cost reports do not prove that quota, funds or inference access
are available. Saving performs metadata checks, not a paid generation probe.

## Scope and safeguards

- Uses the existing saved provider and encrypted credentials. No key-entry fields
  are added to AI Usage. Connection replacement stays in Access & Security.
- Settings apply to subsequent AI requests across this portal, including client
  chat. Replies already in progress keep their original request configuration.
- Image generation keeps its separate image-model setting.
- `PATCH /api/admin/provider-settings` accepts only provider, model and allowlisted
  generationOptions. It rejects key injection and switching to another provider.
- Existing administrator authorization, trusted-origin checks, paired OpenAI
  reporting requirements, model-catalog validation and audit handling remain.
- Under the existing transaction lock, model-only saves recheck the active
  provider, credential and previous model/effort. Concurrent changes return 409
  and require a reload, rather than applying a verified choice to another key.
- Server and Python runtime support Extra high (`xhigh`) for documented OpenAI
  families: GPT-6 Luna, GPT-6.2 Astra/Sol and GPT-6.1 Terra, including dated IDs.
  Unknown OpenAI models keep Auto. OpenRouter choices follow existing metadata.
- No new configuration names or schema migration. Existing provider/reporting
  setup must already be ready; the UI links to setup if it is not.

Provider reference: https://developers.openai.com/api/docs/guides/deployment-checklist

## Files

- `components/admin/ai-model-controls.js`, `ai-model-picker.js` and
  `ai-model-controls.module.css`: controls, custom comboboxes and responsive layout.
- `components/admin/portal-usage.js`: places the controls above the report.
- `app/api/admin/provider-settings/route.js`, `lib/provider-settings.js`:
  restricted model-only save using existing authorization and auditing.
- `lib/provider-generation-options.js`, `chatkit_backend/ai_provider.py`:
  supported reasoning options and runtime forwarding.
- `components/admin/provider-settings.js`: matching Extra high label in the
  original connection settings.

## Verification

- Passed: 29 focused Node tests across provider-generation-options,
  provider-activation-route, provider-quick-save, provider-settings-state,
  site-ai-settings and portal-usage-status.
- Passed: 13 Python provider-settings tests, including Extra high forwarding,
  model binding and existing credential/provider behavior.
- Passed: 10 Chrome browser checks across desktop and touch/mobile, covering
  custom dropdown search, explicit save, Extra high, unsupported models,
  keyboard/Escape/outside clicks, discard, rejected saves and denied access.
- Passed: ESLint on all changed application JavaScript files.
- Passed: isolated Next.js 16.3.3 production build using webpack, with no
  environment files copied and no configured database connection.
- Passed: Git diff whitespace check.

Browser fixture: `tests/client-readiness/ui/app/model-controls/page.js`.
Browser checks: `tests/admin-readiness/browser/model-controls.spec.mjs`.
Concurrency/credential save checks: `tests/provider-quick-save.test.mjs`.

API, database and provider interactions in tests are mocked. No real provider
inference, live database save, live cost-report refresh or deployed UI check was
performed. Database transaction locking was exercised through a query fixture,
not a live PostgreSQL concurrency test. No remote settings, credentials or
production data were changed. No commit or push was performed.

The earlier response-detail instruction changes in `config/assistant.js` and
`chatkit_backend/assistant.py` are preserved as separate existing local edits.
