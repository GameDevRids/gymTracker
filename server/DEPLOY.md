# Server deploy notes

## Daily maintenance

`POST /api/internal/maintenance/run` does the housekeeping in one call:

- erases gyms whose 7-day deletion wait is over (migration 017)
- deletes enquiries that did not join and have not changed for 90 days (migration 024)
- removes expired sign-in, token refresh and mobile-number lockout counters (migration 028)

It needs the `X-Cron-Secret` header set to the server's `CRON_SECRET`. Without the header, with a
wrong value, or when `CRON_SECRET` is not set on the server, it answers **401** and does nothing.
It needs no body. It answers with counts only, for example:

```json
{ "status": "success", "data": { "gyms_erased": 0, "enquiries_deleted": 3, "rate_limit_rows_deleted": 41 } }
```

It is safe to call twice or at the same time: a second run finds nothing left to do.

**Render** also runs the same work every hour inside the server, so the scheduler is optional
there. **Vercel** has no long-running server, so set up the scheduler below.

### cron-job.org setup

1. Set `CRON_SECRET` on the host (Render or Vercel › Environment Variables) to a long random
   string, e.g. the output of `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
   Redeploy so the server reads it.
2. At cron-job.org, choose **Create cronjob**.
3. **URL:** `https://<your app address>/api/internal/maintenance/run`
4. **Schedule:** every day at **03:00**, time zone **Asia/Kolkata** (IST).
5. **Advanced › Request method:** `POST`.
6. **Advanced › Headers:** add `X-Cron-Secret` with the `CRON_SECRET` value.
7. Save, then use **Test run**: it should show HTTP 200 and the JSON above. HTTP 401 means the
   header or the secret on the host is wrong.

Check by hand (401 expected without the header):

```sh
curl -i -X POST https://<your app address>/api/internal/maintenance/run
curl -i -X POST -H "X-Cron-Secret: <secret>" https://<your app address>/api/internal/maintenance/run
```
