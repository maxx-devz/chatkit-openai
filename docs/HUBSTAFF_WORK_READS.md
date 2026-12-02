# Client Work chat: project-wide Hubstaff reads

The client interface and sidebar are unchanged. Work chat combines the existing
PostgreSQL task/comment index with on-demand, read-only Hubstaff reports. A model
instruction is not a data connection: these tools supply the actual records.

## What the assistant can retrieve

- Search active/completed accessible task history using the existing index,
  people/column/status/date filters and paged indexed comments.
- Open a task found through that search for its current safe description,
  status, comments, attachment names and verified project people.
- Retrieve daily tracked hours for an explicit date range, and use those
  chronological values in the existing chart/report output below ChatKit.
- Retrieve timestamped activity windows for recent work and page longer results.
- Read historical budget-period limits/spending independently of today's snapshot.
- Refresh current hours/budget information when a fresh snapshot is needed.
- Use existing separate client-library/attachment tools for portal documents and
  files uploaded in chat.

All project tools remain available in authenticated Work mode even if local
wording rules initially classify a question as general. General chat and admin
preview do not receive these new project tools.

## Honest boundaries

Hubstaff's daily API exposes three years of daily history. Its activity API
exposes six months of ten-minute windows, with a maximum seven-day request.
The reader splits a requested month into bounded chunks and paginates provider
responses. A single daily/budget request accepts up to 366 days; a window request
up to 31 days. Results have hasMore/nextOffset and partial coverage indicators.
Missing pages are not treated as a complete zero report.

Daily dates and activity date fields are Hubstaff organization calendar dates.
Clock timestamps/displayDate use the configured HUBSTAFF_REPORT_TIME_ZONE and
can fall on a different day. Reports retain both rather than silently shifting
the source dates. Activity queries use bounded UTC padding and filter the
provider's native date to retrieve the requested Hubstaff calendar days.

An activity window is not a continuous shift. firstTrackedAt is a recorded start;
windowEnd is the ten-minute boundary, not a verified stop time. Do not add tracked
seconds to a start time to invent an exact finish, or merge gaps into a shift.

Budget history supplies full-period spending, including when a query covers only
part of a budget period. It does not supply daily dollars or historical pay/bill
rates. Never allocate the monthly total proportionally across days and present it
as actual money. An hours chart can accompany the separately verified budget total.

The currently integrated Hubstaff Tasks attachment API returns names/metadata,
not file bytes or download URLs. The assistant must explain this specific
limitation and may read a user-uploaded copy through the existing chat tools.
It must not invent a download endpoint or send the Hubstaff token to linked sites.
Deleted/unavailable tasks and inaccessible files are not guaranteed searchable.

## Connection and authorization

Python calls POST /api/chatkit/hubstaff/read using a purpose-specific HMAC,
timestamp and the existing CHATKIT_BACKEND_SECRET. It uses server-established
client/user/project identity, never model-selected identities or arbitrary URLs.
Every call rechecks active membership, AI access and the current assigned project.
The provider adapter verifies a direct task's owning list before exposing details,
comments or attachment metadata. All upstream operations are GET requests.

No new credentials or database migration are required. The callback origin comes
from the HMAC-authenticated portal envelope. If PORTAL_ORIGIN or BETTER_AUTH_URL
is configured on the Python backend, it must match that origin. The production
portal endpoint must be reachable from the Python deployment; deployment
protection may otherwise block the callback. The signed read API never requires
the client to log in to Hubstaff or Google.

Read reports use a bounded 60-second server cache keyed by project mapping,
filters, timezone and credential identity. Task opens verify ownership afresh.
Each reply permits six on-demand project reads. The task index still handles
routine task searching; dated time reports do not download the task catalog
unless the user specifically filters by a task that needs an ID mapping.

## Pricing incident found during verification

The current GoGrit successful reply entered cost review because Luna's catalog
review date expired on November 27. Luna's existing Standard rates were checked
against the official model and Decisions documentation on December 1; only those
models' review metadata was renewed through December 31. Other model rates and
expiry guards are unchanged. Existing successful runs with unknown cost are
not silently waived or deducted. An authorized AOC administrator can reconcile
an incident using verified provider evidence or explicitly approve a one-reply
client billing waiver through the plan controls. A waiver preserves provider
usage records and records the release in the audit history.

Sources:
- https://developer.hubstaff.com/reference/activities/
- https://developer.hubstaff.com/reference/budgets/
- https://developers.openai.com/api/docs/models/gpt-6-luna
- https://developers.openai.com/api/docs/guides/decisions

## Validation

Offline tests cover signed requests, stale/tampered signatures, role/project
changes, date bounds, cross-project filtering, pagination, null-versus-zero
coverage, timezone/date differences, actual adapter task ownership, tool schemas
and availability in unexpected Work wording. Tests do not call a paid model.
Live read-only checks use only the assigned GoGrit project; monthly daily
records, activity windows and historical budgets can be verified without
generating an AI reply.
