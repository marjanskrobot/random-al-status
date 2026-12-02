# Random.al external API monitoring

Purpose-built public status/probe code only. No application database, user inputs, private receipts, API keys or account configuration belongs in this repository.

A separate Cloudflare Worker checks the API every five minutes using Cron Triggers. Each run checks database readiness, creates a private synthetic integer draw, verifies it locally, retries it exactly and confirms an unauthenticated lookup is denied. Only verdicts, timings and timestamps are retained. The API key is a dedicated monitoring-account key held in the monitoring Worker’s Cloudflare secret, with its own daily quota.

The status page is served by GitHub Pages from `docs`. It reports observed-check availability, latency, coverage gaps, incidents and alert tests. History starts with the first real observation. Schedules can be delayed; a browser changes the current state to unknown after 15 minutes without a fresh observation. The page does not claim continuous uptime, an independent audit or an SLA.

The primary public service status page is https://stats.uptimerobot.com/6oyw93AD8t. UptimeRobot handles the operator’s configured email alerts. Optional GitHub issue alerts are disabled unless `GITHUB_ALERTS_ENABLED=true`; when enabled, outage and monitor-configuration alerts create an issue assigned to the operator. Recovery closes the issue with a timestamped update. A manual `alert_test` run sends a clearly labelled test alert without changing the actual availability verdict. Actual notification arrival must be verified separately; creating an issue alone is not proof of email delivery.

The monitoring Worker stores 30 days of aggregate observations in its own SQLite-backed Durable Object. This object is separate from the API database. UptimeRobot performs external HTTP checks and sends alerts. The manual GitHub workflow remains available for an additional independent probe; its initial observations are preserved in docs/data/status.json. Its scheduled trigger was removed after no scheduled executions were observed. Only aggregate status data and this monitoring code are published.

Configure two HTTP(s) monitors in UptimeRobot, using GET, a five-minute interval, HTTP 200 success, the operator's verified alert contact and the existing public status page:

- API readiness: `https://api.random.al/api/health`
- Private-draw monitoring: `https://monitor.random.al/health`

The second URL is a read-only adapter for the latest scheduled observation. It returns 503 when verification, exact retries or privacy checks fail, the monitor is misconfigured, or the observation is older than 15 minutes. A stale monitor means the monitoring pipeline needs attention; it does not by itself establish an API outage. Neither URL creates a draw. The scheduled Worker makes the authenticated POST draw and keeps the credential in a Cloudflare secret. UptimeRobot needs no API credential for either check.
