# Private assistant builder on Vercel

The editor is at `/admin/settings` on the existing Next.js website. `/builder`
also opens the editor. Sign in with an
active AOC administrator account, then select **Assistant settings** in the admin
sidebar. Client accounts cannot open the editor or call its APIs. This is your
application's own editor; it does not depend on OpenAI Agent Builder.

The editor includes per-client instructions, approved reference text, an existing
OpenAI vector-store connection, DOCX/image tools, greeting/color/starter prompts,
saved drafts, a test conversation, publishing, and the last ten published versions.
The test chat calls the same Python agent factory as client ChatKit with limited live source access.
Tests use saved drafts. Live conversations use published settings.

## 1. Run locally

Use Node.js 22 or newer and Python 3.13. After pulling this change:

```powershell
npm install
.venv\Scripts\python.exe -m pip install -r chatkit_backend/requirements.txt
npm run chatkit:migrate
npm run builder:migrate
npm run dev
```

If `.venv` does not exist, first run `py -3.13 -m venv .venv`. On macOS/Linux use
`.venv/bin/python` instead. The migrations are additive and do not publish any
client settings. They use the database named by `.env.local`.

Open `http://127.0.0.1:3000/builder`. If redirected to login, sign in as staff and
open `/builder` again, or use the new admin sidebar link. Existing staff accounts
work. To provision a staff account, use the existing `npm run admin:create` flow.

## 2. Configure the two Vercel projects

Keep the existing frontend project and URL. Keep the Python project with Root
Directory `chatkit_backend`, following [the ChatKit guide](CHATKIT_SETUP.md).
Both projects can deploy from the same GitHub repository.

| Environment variable | Next.js project | Python project |
| --- | --- | --- |
| `DATABASE_URL` | Existing PostgreSQL database | Same database |
| `BETTER_AUTH_URL` | Exact frontend origin | Not needed |
| `BETTER_AUTH_SECRET` | Existing auth secret | Not needed |
| `OPENAI_API_KEY` | OpenAI key or legacy location for an auto-detected OpenRouter key | Same value when used |
| `OPENAI_MODEL` | OpenAI text model | OpenAI text model, default `gpt-5.4-mini` |
| `OPENROUTER_API_KEY` | Preferred OpenRouter chat key | Identical key |
| `OPENROUTER_MODEL` | OpenRouter chat model; default `openrouter/free` | Same model |
| `OPENAI_IMAGE_MODEL` | Optional existing uses | Optional; default `gpt-image-2` |
| `CHATKIT_BACKEND_URL` | Python project's HTTPS origin | Not needed |
| `CHATKIT_BACKEND_SECRET` | Existing shared secret | Same secret |
| `NEXT_PUBLIC_CHATKIT_DOMAIN_KEY` | Existing registered public key | Not needed |
| `CHATKIT_VERCEL_PROTECTION_BYPASS` | If backend deployment protection requires it | Not needed |

There is no additional builder API key or storage account. Only the ChatKit
domain key is public. Model access must be active on the selected provider.
Image generation requires a genuine OpenAI key. OpenAI-hosted vector search is
attached only when OpenAI is the active chat provider; neither hosted tool is
sent through OpenRouter. The editor and its plain test conversation do not require loading the
ChatKit browser embed; client ChatKit still requires the registered domain key.

## 3. Deploy

1. Review the changes and run the checks below.
2. Apply `npm run builder:migrate` using the intended deployment's `DATABASE_URL`.
   If local `.env.local` points to another branch/database, running it locally
   does not migrate production. Do not change `DATABASE_URL` to an unrelated DB.
3. Commit and push the reviewed change to your connected GitHub branch. Deploy
   the Python project with the new requirements and `.widget` asset, then the
   Next.js project. Existing clients keep their tools disabled unless published.
4. Open `https://quantum-project-xi.vercel.app/builder` and sign in as staff.
5. Save and test one client's draft. Confirm the right client is selected, then
   click **Publish for [client]**. Publication applies to subsequent replies;
   reload an already-open client page to see new appearance settings.
6. Sign in as that client and request a sample DOCX and image if those tools were
   enabled. Check the Download buttons, persisted history, and monthly limits.

The Python and Next.js routes allow 120 seconds. Generation is bounded inside
that window and errors if it runs too long; it does not start a detached worker
that might be killed after a Vercel response. Confirm your Vercel plan supports
the configured duration. Large/batch document work should use a durable job
service in a later extension.

## 4. Use the editor

1. Select a client and open **Configure**. Add response instructions and
   approved client reference facts as needed. Company-wide instructions still
   apply. Expand **Tools & monthly limits** or **Welcome message & suggestions**
   to customize them. Both generation tools start disabled for new clients.
2. If this client has an OpenAI knowledge store, manage its `vs_...` ID and
   search toggle under **Advanced · OpenAI knowledge store**. Company-wide
   knowledge is managed in Source Connections.
3. Choose **Save draft & continue**, then test a representative question. Each
   staff account has 20 test replies per hour. Tests use provider credits, stay
   out of client history and do not spend the client's allowance.
4. In **Review & publish**, confirm the client and publish the saved draft.
   Expand **Version history** to restore a prior version into the editor.
   Save and publish that draft to apply it.

If another editor changes the draft, stale saves/publications return a conflict.
Existing admin instruction/store changes remain effective immediately and cause
the builder to require a reset to live settings before overwriting them. Copy any
draft material you want to keep before resetting.

Example test: "Create a proposal as a Word document using only our approved
services. Ask me for any missing scope or prices." Another: "Generate a simple
promotional image that follows our approved brand instructions."

## Generation and storage limits

- DOCX output supports a title, up to 20 sections, paragraphs, and bullet lists;
  total section text is limited to 30,000 characters. It is a real Word file,
  generated by `python-docx`, not renamed plain text. Branded template import,
  complex tables, PDFs, spreadsheets, and arbitrary generated code are not included.
- Images are generated as 1024 x 1024 WebP files. Image API usage is billed
  separately; the existing text-token dashboard is not a complete cost report.
- At most two generated files per reply and 3 MB per file. Client-wide monthly
  attempts default to 50 DOCX and 10 images, configurable from 1 to 500. Attempts
  include failed API requests; chat's existing monthly allowance also applies.
- Publishing approves the rules and tools. Outputs are downloadable immediately
  by their requesting user. There is no per-output staff approval queue.
- Bounded file bytes are stored in PostgreSQL, with client/user ownership checks on
  every download. This avoids ephemeral Vercel disk and public file URLs. For
  higher volumes, migrate bytes to private object storage and retain these checks.
- Live files are removed when their ChatKit thread, client, or owning user is
  deleted. Preview files are accessible only to the creating staff account,
  expire after 24 hours, and are purged on that staff account's next preview.
  File IDs do not grant access by themselves.

## Widget Builder

`chatkit_backend/generated-file.widget` is the working result-card template.
It uses `WidgetTemplate`, avoiding deprecated direct widget-class construction.
The card sends a `download_file` action containing an artifact ID; the client
opens the authenticated download route. Arbitrary URLs/actions are not accepted.

You can design other cards at <https://widgets.chatkit.studio/>. Integrate and
review their templates/actions in code before deploying. The private editor
configures the implemented tools; it does not execute uploaded widget templates
or arbitrary workflows. Instructions do not create new tool capabilities.

## Checks

```powershell
npm run lint
npm run test:chatkit
npm run test:builder
.venv\Scripts\python.exe -m unittest discover -s chatkit_backend/tests -v
node --env-file=.env.local scripts/check-builder-database.mjs
.venv\Scripts\python.exe scripts/check-chatkit-database.py
npm run build
```

The database check scripts create temporary tables in a rolled-back transaction
and never change application records. Model/provider availability still needs a
real saved-draft test with your OpenAI project.

References: [custom ChatKit](https://developers.openai.com/api/docs/guides/custom-chatkit),
[image generation](https://developers.openai.com/api/docs/guides/tools-image-generation),
[Vercel Python](https://vercel.com/docs/functions/runtimes/python).
