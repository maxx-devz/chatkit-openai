# AOC company holiday calendar

The AOC Admin and Client Portal headers share a read-only Hubstaff company
calendar. The client notification bell lists the same upcoming holiday notices.
No sidebar item, AI request, browser notification permission or email is added.

## Source and date window

The source is Hubstaff organization 117500, taken from the supplied AOC schedules
URL. The portal reads GET /v2/organizations/{organization_id}/holidays, rather
than scraping the login-protected calendar page.

Each read computes today's calendar date in Asia/Shanghai and includes dates
from today through today + 30 days, inclusive. The date range rolls forward
automatically, including across month/year boundaries. Today and Tomorrow labels
refer to AOC calendar dates, not the viewer's computer timezone.

The feed includes only holidays actually returned by Hubstaff. It does not
invent national holidays, infer annual recurrence or assume that all employees
are unavailable. No time-off, attendance, staff, pay or holiday payment fields
are requested for display. Only each holiday's ID, name and date leave the source
adapter. Client responses exclude the private Hubstaff calendar link.

Official reference:
[Hubstaff holidays API](https://developer.hubstaff.com/reference/holidays/).
Its date[stop] parameter is inclusive.

## Refresh behavior

A visible header checks the authenticated portal endpoint every minute and when
the tab becomes visible or focused. The server caches successful source reads
for five minutes per warm instance and coalesces concurrent reads. Source
failures have a one-minute retry cooldown. A new calendar date creates a new
cache key, so the previous day's window is not reused after midnight.

Both administrators and active client users can trigger a read; an administrator
does not have to remain signed in. An inactive/closed browser does not poll.
The next visit reads the current window automatically. No continuously running
worker or cron service is needed for this display on Vercel.

Both dropdowns work with pointer/touch and keyboard. Escape closes the panel and
returns focus to its button. Outside clicks and focus changes close it as well.
The client bell marks notices read in browser-local storage, scoped to the
client and user. These read markers are not cross-device notification records.

## Setup and access

Existing server-side Hubstaff credentials are reused. For this v2 organization
endpoint, an existing hsoat_ organization token is preferred; otherwise the
existing PAT flow supplies an access token.

The optional server settings in .env.example are:

- HUBSTAFF_HOLIDAYS_ORGANIZATION_ID=117500
- HUBSTAFF_HOLIDAYS_TIME_ZONE=Asia/Shanghai

The defaults already match the supplied AOC calendar. No migration or new key is
required when the existing Hubstaff credential can read that organization's
holidays. Hubstaff permissions and API-plan availability still apply.

AOC-admin requests use /api/admin/company-holidays. Client requests use
/api/client/company-holidays. Each verifies current portal access before source
retrieval. Caller-supplied dates and organization IDs do not override server
configuration. Credentials remain server-only and all source requests use GET.

Failed access or incomplete pagination is shown as unavailable/incomplete, never
as a confirmed empty holiday calendar.

## Validation

Unit/route tests cover the Shanghai midnight boundary, year rollover, inclusive
day 30, organization isolation, minimal response fields, source failures,
pagination, cache sharing, authenticated access and the actual Hubstaff GET
transport. Desktop/touch browser fixtures cover both real portal headers,
notifications, read markers, retry behavior, viewport fit and midnight refresh.

A live read on December 2, 2026 returned five AOC holidays for December 2, 2026
through January 1, 2027. No holiday or schedule was changed.
