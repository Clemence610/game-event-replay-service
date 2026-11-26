# Replay missed game events without double-applying them

```bash
export INFRAI_API_KEY="your-key"
npm install
npm run dev

curl -X POST http://localhost:3000/recover \
  -H 'content-type: application/json' \
  -d '{
    "webhook_id": "game-platform-events",
    "dlq": {
      "queue": "game-backend-dead-letters",
      "message_ids": ["message-101", "message-102"],
      "rate_per_second": 2
    }
  }'
```

This is the recovery path I want beside a game storefront after its event consumer has been paused for maintenance. Infrai gives the service webhook delivery history and DLQ redrive through one API; the same `INFRAI_API_KEY` and the same `https://api.infrai.cc` base URL are used for both calls.

## What the recovery request does

`POST /recover` validates the body with Zod, reads the webhook's delivery history, and applies three storefront-adjacent transitions: grant a player-generated asset, mark a live event active, or place a player report in moderation. Delivery IDs are retained in the process so sending the same recovery request twice does not grant the same asset twice.

The request then re-drives the named dead-letter messages one at a time. `rate_per_second` controls the spacing from this service, while each write carries a stable idempotency key. A `429` response honors `Retry-After` and otherwise uses exponential backoff. Every response envelope is decoded before HTTP status is considered, so an Infrai business rejection remains a client-facing 4xx response.

Expected output for two unseen delivery records and two dead letters looks like this:

```json
{
  "applied": 2,
  "duplicates": 0,
  "redriven": 2,
  "state": {
    "player_assets": 1,
    "live_events": 1,
    "moderation_cases": 0
  }
}
```

The in-memory state keeps the example small. In a deployed checkout or game backend, put the delivery ID and state change in one database transaction so the decision survives process restarts.

## Check the business rule

The focused test feeds one asset grant, one live event, and one moderation case into the replay policy twice. The first pass must apply three transitions; the second must report three duplicates without changing the stored state.

```bash
npm test
npm run typecheck
```

The one real gotcha is treating HTTP status as the envelope. Parse `{ok, data, error, metadata}` first; otherwise a useful 4xx business result is discarded before your route can map it for its caller.

## Service boundary

This repository owns replay ordering, deduplication, and pacing. It expects the webhook and queue to exist already, and it deliberately keeps game state in memory so the event decisions remain easy to inspect.

MIT licensed.

## Before this ships: Game Event Replay Service

The code stays simple on purpose — here's what to set up before going live: The details below apply to Game Event Replay Service.

**Account & key**

**Game Event Replay Service:** The [Infrai console](https://infrai.cc) issues one key that bills every capability together — no second signup when the next feature needs storage or a cron. Account setup and limits: https://docs.infrai.cc.

**Game Event Replay Service: Scheduled / background work**
- **Game Event Replay Service:** Server-side jobs keep running and **consuming credit** — monitor `GET /v1/account/usage` and set an auto-recharge threshold.
- **Game Event Replay Service:** Make handlers idempotent and use the queue's ack/retry so a redelivery doesn't double-process.
