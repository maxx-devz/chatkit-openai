# AI provider setup wizard

Updated: 2026-11-27. Working branch: `client-documents`.

## Local review

Sign in with an authorized AOC administrator and open `/admin?view=security`, then AI provider setup. Existing saved connections remain active until Save & activate succeeds. A saved connection opens in a compact summary with the active provider, chat model, reasoning effort, masked key and available reporting scope and IDs. After confirmation the wizard closes and shows this same summary. Choose **Set up a connection** to reopen the wizard. No live keys or settings were changed during this implementation.

OpenAI has six steps:

1. **Provider** — select OpenAI or OpenRouter; the page shows only the selected provider's requirements.
2. **API key** — enter a chat API key or leave blank to reuse the saved encrypted key. New keys are kept in component memory, not localStorage.
3. **Reporting key** — enter the separate organization Admin API key with Usage read and Costs read permissions. A replacement chat key or account scope requires re-verification with an Admin key. An unchanged saved pair can be reused.
4. **Organization & project** — both IDs are optional. Blank IDs select automatic organization detection and organization-wide reporting. An explicit Organization ID selects the request organization. A Project ID selects the chat project and filters both usage and cost reports. A project-scoped connection requires a supplied or provider-returned Organization ID. The page explains formats, where to find each ID and the difference between a portal client and an OpenAI project.
5. **Model** — choose from verified provider models using the existing searchable custom dropdown. Reasoning effort appears only for supported models. Higher effort is not a guaranteed response-speed setting.
6. **Review** — inspect provider, model, reasoning effort, reporting scope and non-secret identifiers, then Save & activate. Keys are never shown in the review. Success appears only after server confirmation, and entered keys are cleared.

OpenRouter has four steps: Provider → API key → Model → Review. It does not ask for an OpenAI reporting key or Organization/Project IDs. Free-model filtering and privacy/routing guidance are preserved. The expanded operational admin assistant remains approved for OpenAI only and pauses when OpenRouter is active.

Back preserves drafts. Completed steps can be revisited; future steps cannot bypass verification. Editing credentials or IDs invalidates the previous model verification. Only final activation writes the shared configuration. A verified model list does not establish billing capacity, generation availability or a successful chat response.

## Loading and error feedback

The loader stays inside the current step, alongside the explanation of what is being checked. It has separate sequences for initial setup loading, read-only verification and saving. Every sequence has five messages, advancing after 4.5 seconds and then remaining on an honest extended-wait message.

Examples include connecting securely, explaining which keys/permissions are checked, waiting for the provider, noting that verification does not save anything, and asking the user to keep the page open when the response is slow. Saving messages explain server verification, encrypted credential handling and confirmation. They do not claim a precise backend phase or display a fictional percentage or Almost done status.

The status region announces text accessibly, movement honors reduced-motion preferences, and busy navigation/buttons prevent duplicate submissions. The request has a 55-second browser deadline. Timeout/network errors preserve entries; after a timed-out save, reload saved settings before retrying because the server may have completed after the browser stopped waiting. Errors never claim that a change was saved.

## Server checks and compatibility

The existing protected provider-settings endpoint, trusted-origin check, current administrator authorization, model validation, transaction, key encryption and audit remain in use. Optional IDs are format-validated before provider calls. Provider-returned conflicting organizations or projects reject the pair. Server-owned chat credentials cannot be substituted through nested request fields. Scope changes require an Admin key even when reusing the saved chat key.

OpenAI accepts request scope through `OpenAI-Organization` and `OpenAI-Project` headers. Verification sends explicit supplied headers to the models check and the selected organization/project to reporting checks. Node and Python runtimes read only the saved fingerprint-bound scope. Reporting uses the existing project/organization cache partitioning. Unknown provider metadata remains unknown; successful HTTP checks are not a claim that all ownership metadata was returned.

No schema change, environment variable, package or provider SDK is added. The existing reporting-pair migration already supports organization and project bindings. If the existing schema is missing, the wizard displays the established `npm run site-ai:migrate` setup requirement; it does not apply migrations automatically. Runtime persistence remains standard PostgreSQL via existing database helpers. No remote database or deployment was modified.

References: [OpenAI request headers](https://developers.openai.com/api/reference/overview), [Costs project filters](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/costs).

## Verification

- Offline provider, reporting, authorization, runtime-scope and assistant-route regression tests: **51 passed**. Provider requests and database writes in these tests use controlled fixtures.
- Python provider regression suite: **14 passed**, including organization-only headers, project headers and stale binding rejection.
- Browser: **30 passed** across desktop and touch/mobile, using intercepted API fixtures. Coverage includes step visibility/navigation, reused and replacement keys, explicit IDs, scope-change re-verification, rejected verification, five changing loader messages, duplicate-request prevention, custom model selection, secret clearing after confirmed save, model quick controls and floating-assistant regressions.
- Targeted ESLint and whitespace checks passed during implementation.
- Production build: **passed**, Next.js 16.3.3 with webpack in `.tmp/provider-setup-build`, without environment files or a configured database. Browser wizard tests were repeated after the final mobile step-navigation changes and all 10 passed again.
- Live OpenAI/OpenRouter checks, real-account reconciliation and deployed behavior were not exercised. No live credentials were changed, no migration was applied and no commit/push was made.

## Files

- `components/admin/provider-settings.js` and `.module.css`: step-based form, custom pickers, loading messages and responsive styling.
- `app/api/admin/provider-settings/route.js`: forwards only validated intended scope to pairing and returns non-secret verification metadata.
- `lib/openai-reporting-pair.js`: optional scope validation and provider metadata consistency.
- `lib/provider-settings.js`, `chatkit_backend/provider_settings.py`: apply fingerprint-bound organization/project routing.
- Provider/reporting tests and `tests/admin-readiness/browser/provider-pair.spec.mjs`: focused regressions and wizard browser coverage.