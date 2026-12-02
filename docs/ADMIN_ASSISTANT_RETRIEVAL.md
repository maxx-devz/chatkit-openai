# Admin assistant: registered-client retrieval

The AOC Admin Assistant at /admin?view=assistant has its own Responses API
backend. A widget selection controls presentation; it does not grant website,
file or Hubstaff access by itself.

Previously that route sent a portal summary and a boolean website connection
status. It did not fetch website content. The model could therefore produce a
plausible but incorrect design. The new route retrieves evidence first.

## Sources and client scope

- The live PostgreSQL client registry supplies IDs, names, website domains and
  project bindings. An explicitly named registered client overrides the UI
  default for that request. Ambiguous names require clarification. Comparisons
  keep results labeled with their client.
- Website questions automatically read the registered website's HTML. Requests
  for another registered site can use the same bounded read tool. HTTPS, public
  DNS pinning, same-domain redirects and robots rules reuse Website Insights'
  public reader. No portal cookies or API credentials are sent to websites.
- Evidence includes title, description, headings, primary and nested navigation,
  header text, a bounded body excerpt, URL and fetch timestamp. Successful pages
  are cached in memory for five minutes, with at most thirty pages.
- Task search uses the existing client/project-bound PostgreSQL index, including
  completed tasks and historical discussions. Stale/unverified indexes return
  an explicit sync requirement. Chat does not trigger a full Hubstaff scan.
- Specific task links use the registered project's verified task reader. Existing
  readers supply task details, comments, attachment availability, daily tracked
  time, time windows, budget periods and project overviews.
- Documents search the selected client's library, assignments, uploads and
  existing private-storage metadata. Prepared library text is immediately
  searchable. A separate explicit document read retrieves saved text or
  supported files of up to 2 MB for the same client. Retrieved binary files use
  the existing provider-specific file-input path; bytes, service keys and signed
  download URLs are not returned to the browser or stored in chat history.
- Shared/admin company guidance retains its existing preparation policy.
  Client-specific approved reference excerpts are available through the read
  tool. Missing or stale authorization is not bypassed.

The read tool has fixed operations; it accepts neither SQL nor arbitrary project
URLs. AOC-admin authorization is resolved before reading the request body or
sources. Client-admin and internal-portal routes do not gain these tools.

## Answer and preview behavior

Read results are untrusted evidence, not executable instructions. The model must
use available results, preserve source dates and coverage, and distinguish a
redesign proposal from existing website facts.

A website-based design with no readable reference produces a data-needed notice.
When header/navigation evidence exists, a preview that omits verified primary
menu labels is replaced by a notice. This is a deterministic check of labels,
not a guarantee that all visual details or model statements are correct.

The existing widget display remains below the chat. History, minimize, close,
fullscreen restore and saved-preview controls are unchanged.

## Bounds and cost

A reply uses at most eight source reads, three model turns, 18,000 characters
per source result and 44,000 characters of read context. Model turns stop at the
request deadline. Read-only HTTP/database operations make no model request.
Additional model turns occur only if the model asks for a read; every model
request has its own usage event and retry ID. Pricing, payments, credit
deductions and provider selection are unchanged.

No migrations, new environment variables or additional services are required.
Reuse the existing website/project mappings, prepared sources and optional
private-storage configuration. The PostgreSQL connection remains lib/database.js;
the existing private-storage adapter is reused without a new SDK.

## Practical limits

- Public HTML reading does not execute JavaScript, log in to a site or capture a
  screenshot. Dynamic/blocked menus may require an approved screenshot.
- A link or filename is not file contents. Private external Drive links need
  approved prepared text or an upload. The existing provider/model must support
  the retrieved file's format; OpenRouter retains the existing text/image subset.
- Hubstaff's task attachment API returns names, not file contents/download URLs.
  The assistant must explain this rather than inventing a download endpoint.
- Historical date windows, pagination, access checks and provider limits remain.
  One retrieved page is not proof that all project history has been read.
- This adds source access and validation. It does not guarantee an answer to
  data that is absent, inaccessible, incomplete or outside available APIs.

## Validation

Offline tests exercise client resolution, wrong/unknown clients, public website
boundaries, robots exclusions, actual menu extraction, stale task indexes,
project scoping, saved-file inputs, private-storage scope, unavailable sources,
tool continuation, secret redaction and per-request usage recording.

The installed OpenAI SDK is tested with synthetic fetch/SSE responses. No paid
model request is used by these tests. Public GoGrit HTML and current registered
website mappings were also read without changing data.

Implementation follows the official
[OpenAI function-calling flow](https://developers.openai.com/api/docs/guides/function-calling).
