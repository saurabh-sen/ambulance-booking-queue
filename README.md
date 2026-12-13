# RapidDispatch

Ambulance booking and dispatch for one city (Hyderabad). A dispatcher creates a booking, assigns the nearest free ambulance, and tracks the trip until the patient reaches hospital.

- **API**: Node.js + TypeScript (Fastify, plain SQL via `pg`, zod validation)
- **DB**: PostgreSQL 16
- **Events**: SQS-shaped queue interface with an in-memory implementation and a notification consumer
- **Dispatcher page**: Next.js 15 / React 19
- TypeScript `strict` (plus `noUncheckedIndexedAccess`) on both sides

All data is made up: fictional vehicle numbers, test patients and hospitals.

## Run it

```bash
docker compose up --build
```

| Service | URL |
| --- | --- |
| Dispatcher page | http://localhost:3001 |
| API | http://localhost:4000 |
| Postgres | `localhost:5434` (user/password `rapid`) |

The API applies migrations and seeds 12 ambulances (ALS + BLS, spread around Hyderabad) on start. Both steps are idempotent. To start from an empty database: `docker compose down -v`.

> Host ports 3001 / 4000 / 5434 were chosen to avoid clashing with common local services on 3000 / 5432.

### Tests

The unit tests are pure. The integration tests hit a real Postgres test database (`rapiddispatch_test`), which compose creates on first start.

```bash
docker compose up -d db
cd api && npm install && npm test        # 117 tests: unit + integration
npm run test:unit                        # unit tests only, no DB needed
```

### Local dev without Docker for the apps

```bash
docker compose up -d db
cd api && npm install && npm run dev     # :4000
cd web && npm install && npm run dev     # :3001
```

## Live deployment

| Part | Where | URL |
| --- | --- | --- |
| Dispatcher page | Vercel | https://ambulance-booking-queue.vercel.app |
| API | Render (Docker, free plan, Singapore) | https://rapiddispatch-api.onrender.com |
| PostgreSQL | Render (free plan, Singapore) | private, used by the API only |

- **Free-plan caveats:**
  - Render puts the API to sleep after about 15 minutes idle. The first request after that takes about 30–60 s, so the board shows "Offline" briefly, then recovers.
  - The in-memory queue is lost while the API sleeps.
  - Render's free Postgres expires after a limited time.
- **API + DB:** defined in `render.yaml` (Render → New → Blueprint → this repo). Pushes that touch `api/**` redeploy the API automatically.
- **Web:** deployed from `web/` with the Vercel CLI. `NEXT_PUBLIC_API_URL` is set in the Vercel project, and `web/vercel.json` pins the Next.js framework.

  ```bash
  cd web && vercel deploy --prod
  ```

- **CORS:** `CORS_ORIGIN` in `render.yaml` allows the production URL plus `ambulance-booking-queue-*.vercel.app` preview URLs.

## API

| Method | Path | Notes |
| --- | --- | --- |
| `POST` | `/bookings` | `{patientName, phone, pickup:{lat,lng}, destinationHospital, priority}`. 400 with per-field messages. |
| `GET` | `/bookings` | `?status=requested,assigned&priority=critical&page=1&pageSize=20`. Critical first, then oldest first; `&sort=recent` for most recently updated first. |
| `GET` | `/bookings/:id` | Includes `history: [{from, to, at}]`. |
| `POST` | `/bookings/:id/assign` | Nearest free ambulance; ALS for critical when one is free. Returns `distanceKm` and `etaMinutes`. |
| `PATCH` | `/bookings/:id/status` | Body `{status}`, or `{}` to advance one step. `{status:"cancelled"}` cancels. |
| `GET` | `/ambulances` | `?status=available\|busy`. Includes `activeBookingId`. |
| `GET` | `/reports/daily-summary` | `?date=YYYY-MM-DD` (Asia/Kolkata day). Bookings per status and average requested → at_pickup minutes. |

Errors are always `{ "error": { "code", "message", "details?" } }`:
- **400**: bad input.
- **404**: unknown booking.
- **409**: illegal status move, booking already assigned, or no ambulance free.

## Design choices

### Status rules

`api/src/domain/status.ts` is a pure state machine:

```
requested → assigned → en_route → at_pickup → to_hospital → completed
   └──────────┴───────────┴───────────┴──→ cancelled
```

Every other move is a 409, including skipping a step, going backwards, leaving a terminal state, and cancelling at `to_hospital` or later. `requested → assigned` is only possible through `/assign`, so a booking can never be "assigned" without an ambulance. Entering `completed` or `cancelled` frees the ambulance in the same transaction. The unit tests check every (from, to) pair exhaustively.

Each change writes a row to `booking_status_history`, which gives a timestamp for every status change and feeds the daily report.

The dispatcher page sends the explicit target status (`{status:"en_route"}`), not "next". If two dispatchers both click "Mark en route", the second gets `409 Booking is already en_route.` instead of silently pushing the booking a step further.

### Assignment and the "two dispatchers click at once" problem

The nearest-ambulance choice is a pure function (`api/src/domain/assignment.ts`), unit-tested separately:
- It uses haversine straight-line distance.
- For critical bookings it picks the nearest free ALS if any ALS is free, otherwise the nearest of any type.
- Distance ties break on the lower id, so the choice is deterministic.

The guarantee that one ambulance is never assigned to two bookings has three layers:

1. **Row locks.** The assign transaction locks the booking row (`FOR UPDATE`), so the same booking can't be assigned twice. It then locks all `available` ambulances in id order. A concurrent assign waits, then re-reads which ambulances are still available (Postgres re-checks the `WHERE` after the lock is released). The consistent lock order prevents deadlocks.
2. **Guarded update.** `UPDATE ambulances SET status='busy' WHERE id=$1 AND status='available'`, with the row count checked.
3. **Database constraint.** A partial unique index on `bookings(ambulance_id) WHERE status IN (assigned, en_route, at_pickup, to_hospital)`. Even buggy code can't double-book; the API maps a violation to 409.

The integration tests prove it with real concurrent requests:
- One free ambulance and 10 simultaneous assigns gives exactly one 200 and nine 409s.
- Five simultaneous assigns of the same booking assign it once.
- N ambulances for N simultaneous bookings gives N distinct ambulances, so no false failures.

Locking every free ambulance serialises assignments city-wide. That is fine at one city's dispatch volume (a handful per minute) and keeps "nearest" exactly correct. See the improvements section for how to scale it.

### Events: why an in-memory queue behind an SQS-shaped interface

`MessageQueue<T>` (`api/src/events/queue.ts`) deliberately mirrors SQS: `send`, `receive` (long polling), `delete(receiptHandle)`. It has at-least-once delivery, a visibility timeout and redelivery, and dead-lettering after N receives. `InMemoryQueue` implements those semantics. `NotificationConsumer` depends only on the interface: it long-polls, "sends" the SMS by logging it, deletes the message only on success (failures are retried), and skips duplicate event ids.

I chose this over LocalStack for two reasons:
- It keeps `docker compose up` to zero external dependencies or accounts, and the tests deterministic.
- The interface is shaped so that adding an `SqsQueue` (via `@aws-sdk/client-sqs`) is a single small class with no changes to producers or the consumer.

The trade-off: the consumer runs in the API process, and in-memory messages die with it.

Events (`booking.assigned`, `booking.completed`) are published **after** the transaction commits, so a rolled-back change never notifies a patient. A crash between commit and publish would lose the event; the transactional outbox below closes that gap.

Example SMS log line from the `api` container:

```
SMS to 9000000123: RED.Health: Hi Ravi Kumar (test), ambulance TS09-RD-0103 (ALS) has been assigned to booking #1. ETA about 13 min.
```

### Validation

- Pickup must be within 50 km of Hyderabad's centre. The service is single-city, and this catches swapped lat/lng.
- Phone must be an Indian mobile number.
- Unknown fields are rejected.
- Messages name the field, and the page shows them next to the inputs.

### Dispatcher page

- Five status columns (colour-coded), with critical bookings first in each column and a red-banded card.
- Header counters: active bookings, critical bookings still waiting, ambulances free.
- Form with an area quick-pick (fills lat/lng) and hospital suggestions.
- Assign / next-step / cancel buttons. Errors appear inline on the card that failed.
- Cancel is a two-step inline confirm. There are no `window.confirm` dialogs.
- Polls every 3 s, paused while the tab is hidden, with a live/offline indicator.
- Success messages float as toasts so the board never shifts under the cursor.

### Bonus items done

- **Daily summary endpoint:** `GET /reports/daily-summary`.
- **ETA on assignment:** straight-line distance × 1.4 road factor at 30 km/h (configurable via `AVERAGE_SPEED_KMH`).

## What I'd improve with more time

- **Transactional outbox:** write events to an `outbox` table in the same transaction and have a relay publish them, so the commit-then-publish gap goes away.
- **Real SQS + Lambda consumer:** an `SqsQueue` adapter, LocalStack in compose, and the consumer as a Lambda triggered by SQS (SAM/CDK) with a DLQ.
- **Scale assignment:** lock only the K nearest candidates (PostGIS `ORDER BY location <-> pickup LIMIT K FOR UPDATE SKIP LOCKED`), or shard locks by zone, instead of all free ambulances.
- **Better routing:** road-network ETA (OSRM or Google), live GPS updates for ambulance positions, and hospitals as entities with coordinates. That would let the system suggest the nearest suitable hospital and move the ambulance there on completion.
- **Pre-emption policy:** e.g. hold back the last free ALS for critical calls, and re-assign when a critical call arrives and only a busy-en-route ALS is close.
- **Board limits:** the board shows up to 100 active bookings without saying so if there are more; add paging or a warning.
- **Push instead of polling:** server-sent events or WebSockets for the board.
- **Auth and audit:** dispatcher login, recording who made each status change, and rate limiting.
- **Ops:** OpenAPI docs, structured metrics, Playwright end-to-end tests in CI, and Vercel git integration so the page also redeploys on push.
