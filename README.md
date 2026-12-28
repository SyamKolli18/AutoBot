![AutoBot: Instagram Automation, Simplified](docs/assets/banner.png)

# AutoBot

### Instagram Automation, Simplified.

> A self-hosted automation platform for creators who want to manage conversations, automate resource delivery and build visual workflows.

![Python 3.12](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16%20%7C%2017-4169E1?logo=postgresql&logoColor=white)
![Docker configuration](https://img.shields.io/badge/Docker-configuration-2496ED?logo=docker&logoColor=white)
[![CI](https://github.com/SyamKolli18/AutoBot/actions/workflows/ci.yml/badge.svg)](https://github.com/SyamKolli18/AutoBot/actions/workflows/ci.yml)

AutoBot is an independent project. It is not affiliated with, endorsed by or sponsored by Instagram, Meta or ManyChat.

## Overview

Someone comments a keyword on a Reel. AutoBot answers the comment, opens a DM, asks Instagram whether the person really follows the account, and only then sends the link or file.

Doing that by hand does not scale. Doing it with a naive script sends duplicates, breaks Meta's messaging rules, or hands out the link to anyone who types "I followed". AutoBot treats it as what it is: a distributed workflow with an unreliable external API, where every message must be sent **once, to the right person, only when it is allowed**.

## Screenshots

![Public page with a brushed-metal automation core in 3D](docs/assets/landing-page.png)

| Dashboard | Flow builder |
| --- | --- |
| ![Dashboard with counters, a chart and system status](docs/assets/dashboard.png) | ![A signal travelling through an automation](docs/assets/flow-builder.png) |
| **Guided editor** | **Simulator** |
| ![Form with a live chat preview](docs/assets/automation-wizard.png) | ![Two phones: the Reel and the conversation](docs/assets/instagram-simulator.png) |
| **Analytics** | **On a phone** |
| ![Rates, daily activity and a funnel](docs/assets/analytics.png) | ![Dashboard, simulator and inbox at phone size](docs/assets/mobile-preview.png) |

## Demo

![Recording: an automation is built, a comment arrives, the follow is confirmed and the resource is delivered](docs/assets/demo.gif)

Build an automation, comment `PROMPT`, get asked to follow, follow, receive the resource. A recording of the real application, with waiting time cut out.

All pictures show **simulated** people and numbers. The first interface is kept in [docs/assets/v1.0](docs/assets/v1.0).

## Key features

| Area | What it does |
| --- | --- |
| **Triggers** | Reel and post comments, DM keywords, story replies |
| **Follower verification** | Uses Instagram's `is_user_follow_business` field. A tap or a typed claim is never proof. An unknown answer never releases the link |
| **Flow builder** | Drag and drop canvas with branches, a signal you can watch travel, replay of real conversations, undo, versions, restore, JSON import and export |
| **Guided editor** | 10 templates with a live preview of the chat |
| **Simulator** | The same engine against a pretend Instagram, including failures, delays and duplicate webhooks |
| **Public page** | Interactive 3D scene and a demo that runs in the browser, apart from all stored data |
| **Interface** | Dark and light theme, `Ctrl+K` search, phone layout, reduced motion |
| **People** | Inbox, contacts, tags, notes, opt-out words, data export and deletion |
| **Reliability** | Transactional outbox, durable queue, retries, dead letters, crash recovery, emergency stop |
| **Security** | Encrypted secrets and messages, two-factor sign-in, signed webhooks, audit log |

### Real-world use cases

- A creator sends a prompt pack to everyone who comments `PROMPT`
- A teacher delivers a PDF worksheet from a story reply
- A shop answers `PRICE` in DMs at any hour
- A newsletter collects email addresses with an explicit consent step

## From comment to link

```mermaid
flowchart LR
    A([Comment with keyword]) --> B{Matches a<br/>published automation?}
    B -- no --> X([Ignored, with a reason])
    B -- yes --> C[Private reply<br/>with a button]
    C --> D([Person taps])
    D --> E{Ask Instagram:<br/>do they follow?}
    E -- following --> F[Send resource once]
    E -- not following --> G[Follow request]
    G --> H([Person taps<br/>I have followed]) --> E
    E -- no answer --> I[Try again later<br/>resource stays locked] --> H
    F --> J([Delivered])
```

## System architecture

```mermaid
flowchart TB
    subgraph Client
        UI[React dashboard]
    end
    subgraph Service["One Python service"]
        API[FastAPI<br/>REST, webhooks, static files]
        ENG[Workflow engine<br/>and policy checks]
        WRK[Worker threads<br/>or separate process]
    end
    subgraph PG[PostgreSQL]
        CORE[(core<br/>owner, sessions)]
        LIVE[(live<br/>real data)]
        SIM[(sim<br/>simulated data)]
    end
    META[Instagram Graph API]
    MOCK[Simulated Instagram]

    UI <--> API
    META -- signed webhooks --> API
    API --> ENG
    ENG --> LIVE & SIM
    API --> CORE
    LIVE & SIM -- jobs --> WRK
    WRK --> ENG
    WRK -- live only --> META
    WRK -- sim only --> MOCK
```

More detail, including webhooks, jobs and all data relationships: [ARCHITECTURE.md](ARCHITECTURE.md).

<details>
<summary><b>Webhook processing</b></summary>

```mermaid
sequenceDiagram
    participant M as Meta
    participant A as API
    participant D as PostgreSQL
    participant W as Worker
    M->>A: POST /api/webhooks/instagram
    A->>A: Check HMAC-SHA256 signature
    A->>D: Store event and job in one transaction
    Note over D: A repeated event hits a unique key
    A-->>M: 200 EVENT_RECEIVED
    W->>D: Claim job (SKIP LOCKED, lease)
    W->>D: Match keyword, start or continue the flow
    W->>D: Write message to outbox
    W->>M: Send
    W->>D: Save the result
```

</details>

<details>
<summary><b>Background jobs</b></summary>

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> running: claimed with a lease
    running --> done: success
    running --> pending: retry with backoff and jitter
    running --> pending: worker died, lease expired
    running --> dead: attempts used up or permanent error
    dead --> pending: owner chooses Retry
    done --> [*]
```

</details>

<details>
<summary><b>Database relationships</b></summary>

```mermaid
erDiagram
    INSTAGRAM_ACCOUNTS ||--o{ AUTOMATIONS : owns
    INSTAGRAM_ACCOUNTS ||--o{ CONTACTS : knows
    INSTAGRAM_ACCOUNTS ||--o{ COMMENTS : receives
    AUTOMATIONS ||--o{ AUTOMATION_VERSIONS : publishes
    AUTOMATION_VERSIONS ||--o{ WORKFLOW_NODES : contains
    AUTOMATION_VERSIONS ||--o{ WORKFLOW_EDGES : contains
    AUTOMATION_VERSIONS ||--o{ AUTOMATION_EXECUTIONS : runs
    CONTACTS ||--o{ AUTOMATION_EXECUTIONS : has
    AUTOMATION_EXECUTIONS ||--|| CONVERSATION_STATES : waits_in
    AUTOMATION_EXECUTIONS ||--o{ OUTBOX : sends
    AUTOMATION_EXECUTIONS ||--o{ RESOURCE_DELIVERIES : delivers
    RESOURCES ||--o{ RESOURCE_DELIVERIES : is_sent_as
    RESOURCE_DELIVERIES ||--o{ CLICK_EVENTS : is_opened
```

</details>

## Technology

| Layer | Used |
| --- | --- |
| Backend | Python 3.12, FastAPI, SQLAlchemy 2, Alembic, Pydantic, HTTPX |
| Database and queue | PostgreSQL. No Redis or message broker needed |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS, TanStack Query, React Flow, Recharts |
| 3D and motion | Three.js, React Three Fiber, Drei, Framer Motion |
| Tests | Pytest, Vitest, Testing Library, Playwright, axe |
| Delivery | Docker, Docker Compose, Render Blueprint, GitHub Actions |

## Engineering decisions

| Decision | Why |
| --- | --- |
| **PostgreSQL is the queue** | A step and the job it causes commit together or not at all. One service less to run |
| **Transactional outbox** | A crash between "decided" and "sent" cannot lose or double a message |
| **Unclear sends are never repeated** | If the connection breaks after a request left, nobody knows whether it arrived. AutoBot waits for Instagram's echo, or asks the owner |
| **Three follow states** | `UNKNOWN` is its own state. An API error is neither "following" nor "not following" |
| **The gate is in the send step** | A badly wired flow still cannot release a protected resource |
| **Two schemas, one engine** | Simulation runs the production code, but has no code path to the real Instagram |
| **3D only where it explains** | The scene loads on the public page and the sign-in only. Without a graphics card, on a slow device or with reduced motion, a still picture takes its place |
| **Immutable versions** | People in the middle of a conversation finish the version they started |

## Security

- AES-256-GCM for tokens, messages, comments, links and files, with key rotation
- Argon2 passwords, hashed session tokens, TOTP two-factor, throttling
- CSRF tokens, origin checks, strict content security policy
- Webhook signatures are verified before the body is parsed

Messages are **not end-to-end encrypted**: Meta and this server process them. Details in [docs/SECURITY.md](docs/SECURITY.md). To report a problem, see [SECURITY.md](SECURITY.md).

## Quick start

You need Python 3.12 and Node.js LTS. PostgreSQL is included for local use. No Instagram account is needed.

### Windows

```powershell
git clone https://github.com/SyamKolli18/AutoBot.git
cd AutoBot
.\start.bat
```

The first start installs everything. Copy `SETUP_TOKEN` from the new `.env` file, create the owner account, and choose **Simulation**.

### macOS and Linux

```sh
sh setup.sh
backend/.venv/bin/python scripts/serve.py --open
```

### Docker

```sh
python scripts/generate_secrets.py
docker compose up -d --build
```

### Configuration

`scripts/generate_secrets.py` creates `.env` from [.env.example](.env.example) with fresh random secrets. Every setting is explained in [docs/INSTALLATION.md](docs/INSTALLATION.md#settings-in-env).

### Instagram API

Connecting a real account needs a Meta app and a public HTTPS address. Follow [docs/META_SETUP_GUIDE.md](docs/META_SETUP_GUIDE.md).

## Tests

```sh
cd backend && .venv/bin/python -m pytest -n 4      # Windows: .venv\Scripts\python
cd frontend && npm test                            # components
cd frontend && npm run build && npm run e2e        # browser
```

## Deployment

A Dockerfile, a Compose file and a [Render Blueprint](docs/RENDER_DEPLOYMENT.md) are included. **There is no public deployment.**

## Project structure

```
backend/app/engine     workflow runtime, policy, keyword matching
backend/app/jobs       queue, worker, handlers
backend/app/meta       Instagram client and its simulated twin
backend/app/api        REST endpoints
backend/migrations     Alembic migrations
frontend/src/pages     screens
frontend/src/landing   public page and browser demo
frontend/src/three     3D scene
frontend/src/features  flow builder, previews, dialogs
frontend/e2e           browser tests
scripts                start, backup, secrets, packaging
docs                   guides
```

## Status

| | Status |
| --- | --- |
| Backend, dashboard, Windows scripts | Tested locally |
| Comment to link, follower verification, retries, recovery | Verified in **simulation** |
| Docker image and Compose | Checked by CI only |
| Real Instagram account | **Not verified.** No request has been sent to Meta yet |
| Hosted deployment | **None** |

Full details: [test report](docs/TEST_REPORT.md) and [implementation status](docs/IMPLEMENTATION_STATUS.md).

## Known limitations

- One owner per installation
- Comment webhooks need Meta's Advanced Access. Without it, comments are checked every 60 seconds
- Meta documents private replies as text. Buttons are tried first, with a text fallback
- Public links, such as Google Drive, can be forwarded by the people who receive them
- Free hosting plans sleep, and automations sleep with them

## Roadmap, changes and contributing

[Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Development log](DEVELOPMENT_LOG.md)

## Author

Built by [@SyamKolli18](https://github.com/SyamKolli18).

No open-source license has been chosen yet. Until then, all rights are reserved.
