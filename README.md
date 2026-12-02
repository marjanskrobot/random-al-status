# Random.al external API monitoring

Purpose-built public status/probe code only. No application database, user inputs, private receipts, API keys or account configuration belongs in this repository.

GitHub-hosted Linux runners check the public API every five minutes. Each run checks database readiness, creates a private synthetic integer draw, verifies it locally, retries it exactly and confirms an unauthenticated lookup is denied. Only verdicts, timings and timestamps are retained. The API key is a dedicated monitoring-account key held in GitHub Actions secrets, with its own daily quota.

The status page is served by GitHub Pages from `docs`. It reports observed-check availability, latency, coverage gaps, incidents and alert tests. History starts with the first real observation. GitHub schedules can be delayed; a browser changes the current state to unknown after 15 minutes without a fresh observation. The page does not claim continuous uptime, an independent audit or an SLA.

The primary public service status page is https://stats.uptimerobot.com/6oyw93AD8t. UptimeRobot handles the operator’s configured email alerts. Optional GitHub issue alerts are disabled unless `GITHUB_ALERTS_ENABLED=true`; when enabled, outage and monitor-configuration alerts create an issue assigned to the operator. Recovery closes the issue with a timestamped update. A manual `alert_test` run sends a clearly labelled test alert without changing the actual availability verdict. Actual notification arrival must be verified separately; creating an issue alone is not proof of email delivery.

Scheduled commits retain measurements and keep the repository active. Standard GitHub-hosted runner usage in this public repository uses the public-repository allowance. Only aggregate status data and this monitoring code are published.
