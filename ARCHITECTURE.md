# Architecture

One Python service, one PostgreSQL database, one React dashboard served by the same service.

## Parts

| Part | Folder | Job |
| --- | --- | --- |
| API | `backend/app/api` | REST for the dashboard, webhooks, OAuth, tracked links |
| Engine | `backend/app/engine` | Runs flows step by step. Decides whether a message may be sent |
| Jobs | `backend/app/jobs` | Durable queue and worker threads |
| Instagram | `backend/app/meta` | The only code that talks to Meta, and its simulated twin |
| Core | `backend/app/core` | Encryption, sign-in, settings, logging, middleware |
| Dashboard | `frontend/src` | Everything the owner sees |
| Public page | `frontend/src/landing` | Shown to signed-out visitors. Its demo is a small copy of the rules in the browser and calls no API |
| 3D scene | `frontend/src/three` | Loaded on demand for the public page and the sign-in. Stops when out of view and lowers its resolution when frames get slow |

## Two workspaces

`live` and `sim` are PostgreSQL schemas with identical tables. The dashboard sends `x-vf-env`, the backend maps the schema. `provider_for()` returns the simulated Instagram for `sim` and the real client for `live`, and never the other way round. Tests check both directions.

`core` holds what belongs to neither: owner, sessions, two-factor, audit log, worker heartbeats.

## Life of a comment

1. **Receive.** The webhook signature is checked, then the event and a job are stored in one transaction. Meta gets `200` only after that. A repeated event collides with a unique key.
2. **Match.** Published automations are tried in a fixed order: priority, then how specific the trigger is, then age. The comment's own time decides whether it falls inside a schedule.
3. **Run.** The engine executes steps until one has to wait. The position is saved in `conversation_states` with an epoch, so an outdated timer cannot continue a conversation that has moved on.
4. **Send.** A step writes its message to `outbox` in the same transaction as its new position. A job sends it. Policy is checked again directly before sending: 24-hour window, opt-out, pause, emergency stop, limits.
5. **Settle.** Accepted, retried, blocked or unclear. Unclear messages are confirmed by Instagram's echo or by the owner.

## Follow gate

```mermaid
stateDiagram-v2
    [*] --> Locked
    Locked --> Checking: person taps
    Checking --> Locked: not following
    Checking --> Locked: unknown, error or timeout
    Checking --> Verified: Instagram says true
    Verified --> Delivered: checked again at the send step
    Delivered --> [*]
```

`_send_resource` refuses without a fresh confirmation. This is independent of how the flow is drawn.

## Queue

Workers claim jobs with `FOR UPDATE SKIP LOCKED` and hold a lease. If a worker dies, the lease expires and another worker takes over. Retries use exponential backoff with jitter, capped at 15 minutes, and honour `Retry-After`. Jobs that run out of attempts become dead letters that the owner can retry or discard.

Periodic work uses a dedupe key with the time slot, so any number of workers creates each run once.

## Data

```mermaid
erDiagram
    OWNERS ||--o{ SESSIONS : signs_in
    OWNERS ||--o| TWO_FACTOR : protects
    INSTAGRAM_ACCOUNTS ||--o{ ENCRYPTED_CREDENTIALS : holds
    INSTAGRAM_ACCOUNTS ||--o{ INSTAGRAM_MEDIA : has
    INSTAGRAM_ACCOUNTS ||--o{ AUTOMATIONS : owns
    INSTAGRAM_ACCOUNTS ||--o{ CONTACTS : knows
    AUTOMATIONS ||--o{ AUTOMATION_VERSIONS : publishes
    AUTOMATION_VERSIONS ||--o{ WORKFLOW_NODES : contains
    AUTOMATION_VERSIONS ||--o{ WORKFLOW_EDGES : contains
    AUTOMATION_VERSIONS ||--o{ AUTOMATION_EXECUTIONS : runs
    CONTACTS ||--|| CONVERSATIONS : talks_in
    CONVERSATIONS ||--o{ MESSAGES : contains
    CONTACTS ||--o{ CONTACT_TAGS : has
    CONTACTS ||--o{ AUTOMATION_EXECUTIONS : has
    COMMENTS |o--o{ AUTOMATION_EXECUTIONS : starts
    AUTOMATION_EXECUTIONS ||--|| CONVERSATION_STATES : waits_in
    AUTOMATION_EXECUTIONS ||--o{ EXECUTION_STEPS : logs
    AUTOMATION_EXECUTIONS |o--o{ FOLLOWER_VERIFICATIONS : checks
    AUTOMATION_EXECUTIONS ||--o{ OUTBOX : sends
    AUTOMATION_EXECUTIONS ||--o{ RESOURCE_DELIVERIES : delivers
    RESOURCES |o--o{ RESOURCE_DELIVERIES : is_sent_as
    RESOURCES ||--o| RESOURCE_FILES : stores
    RESOURCE_DELIVERIES ||--o{ CLICK_EVENTS : is_opened
    JOBS ||--o{ JOB_RETRIES : logs
    JOBS ||--o| DEAD_LETTER_JOBS : ends_as
```

## Rules that must stay true

1. `UNKNOWN` is never treated as following. An API error is never treated as not following.
2. The send step refuses a protected resource without a fresh confirmation.
3. A message is written to the outbox in the same transaction as the step that causes it.
4. An unclear send is never repeated automatically.
5. The simulated provider is only ever created for `sim`, the real one only for `live`.
