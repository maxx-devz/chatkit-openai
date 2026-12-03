# Admin direct Hubstaff task reads

The administrator assistant accepts canonical Hubstaff Tasks links such as
`https://tasks.hubstaff.com/app/organizations/ORG/projects/PROJECT/tasks/TASK`.
For this direct-link capability the configured provider must be the approved OpenAI connection, just as for expanded administrative operational context.

The current authenticated administrator can read a task even if its project is not in the registered-client directory. The backend uses the existing server-side Hubstaff credential and verifies the owning project/list and unique tracking-task mapping through the existing Hubstaff source. It never sends credentials to the model. The provider must actually grant access; a portal administrator session does not override Hubstaff permissions.

- Task details: existing task, assignment, comments and attachment-availability reader.
- Daily time: actual tracking-task activity, aggregated into dates, contributors and contributor/date rows; paginated, with totals covering the full requested period.
- Activity windows: existing task-filtered time-block reader.
- No mapping is created or updated by a read. No client portal or Python client tool is changed.
- New task-link scope is restricted to exact references supplied by the administrator. Explicit follow-ups may reuse the previous user-supplied link. Saved or model-generated links are not an authority for expanded access. Authentication and origin protections remain on the admin route.
- The new feature never uses project-wide totals as evidence for a task. Missing mapping/access and partial page coverage are distinguished. A verified empty completed read can legitimately return zero.
- Date ranges can be requested in normal chat and changed in a follow-up. The chart preview remains static; a live date-picker is a separate UI feature. Daily reads are limited to one year per query and Hubstaff's supported historical coverage.

## Verification

```cmd
node --test tests/admin-hubstaff-task-link.test.mjs tests/admin-client-retrieval.test.mjs
npm run lint
npm run build
```

Run these in the application checkout. Smoke test an accessible registered task, an accessible unregistered/internal project task, a denied task, and a date range with known logged activity. Also run the existing client-permission and Hubstaff project-read suites to confirm the client boundary remains intact. No migration, environment variable change, or production data write is required.
