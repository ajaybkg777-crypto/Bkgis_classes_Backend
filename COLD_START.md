# Render Free connection behaviour

The existing health workflow checks `/api/v1/health` on a five-minute GitHub Actions schedule. It also runs manually and when that workflow changes on `deployment/vercel-render`. It performs only a fixed, public, read-only request and validates the service JSON; it has no repository permissions or secrets.

GitHub schedules are best effort. Actual runs inspected on 8 December 2026 had gaps of several hours despite the previous ten-minute cron. Increasing frequency does not guarantee timely execution. There is no self-ping timer in the backend: a sleeping process cannot wake itself reliably.

Frontend and admin now send safe reads directly instead of serializing them behind `/ready`. Writes still share a bounded readiness gate when needed and are never automatically replayed. Render's HTML loading response is treated as a temporary connection failure, never as usable API data. Visible, online tabs check readiness every five minutes and on return; closing all tabs removes that source of traffic.

An independent Cloudflare/UptimeRobot monitor would require account setup. The owner declined that setup for now, so no independent monitor was deployed. Do not describe this release as guaranteed 24/7 uptime. Render Free sleeps after 15 minutes without incoming traffic, can restart instances, and shares 750 instance hours per workspace per calendar month. Extra free services share that allowance.

References: https://render.com/docs/free and https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule.
