---
id: fehler/rate-limited
kategorie: fehler
stichwoerter: [rate limit, requests, throttling]
---

# RATE_LIMITED — Too many requests in a short time.

## Meaning

Too many requests in a short time.

## Typical causes

- Comvenio limits how often a connection may send requests in quick succession.
- The limits depend on the kind of request: reads and writes per minute, file uploads and imports at most 3 per hour.
- Several commands ran in quick succession, for example from a script.

## Solution

1. Wait as long as the message says ("Wait about … minutes"); with `--json` the time is in `retry_after_seconds`.
2. Repeat the same command.
