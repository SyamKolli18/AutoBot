# Implementation status

28 December 2026, version 1.1.0-beta.1. Everything that can be built without the owner's accounts is built. **It is not complete until the live tests below have passed.**

## Built

| Area | Status |
| --- | --- |
| Owner account, two-factor, sessions, audit log | PASS |
| Instagram Login, token refresh, webhooks, readiness checklist | Built. Live: BLOCKED |
| Comment, DM and story-reply triggers | SIMULATION VERIFIED. Live: BLOCKED |
| Public reply, private reply with text fallback | SIMULATION VERIFIED. Live: BLOCKED |
| Follower check and follow gate | SIMULATION VERIFIED. Live: BLOCKED |
| Guided editor, 10 templates, flow builder, schedules | PASS |
| Simulator | PASS |
| Reels and posts, inbox, contacts, resources | PASS in simulation. Live: BLOCKED |
| Dashboard, analytics, activity, health, settings | PASS |
| Queue, outbox, retries, crash recovery, emergency stop | PASS |
| Windows start, stop, setup, backup and restore | PASS |
| Docker image, GitHub workflow | PASS in GitHub Actions |
| Render Blueprint | Written. NOT TESTED |
| Public page, 3D scene, new interface | PASS |

## Left for the owner

1. Try it in simulation.
2. Decide on hosting, then create the Supabase, GitHub and Render accounts and deploy.
3. Create the Meta app, complete what Meta asks for, connect the account.
4. Do the live test in [Meta setup](META_SETUP_GUIDE.md#9-test-with-real-people).

## Check first when live

These come from documentation that is unclear or silent. The app has a fallback for each except the last.

| Question | If the answer is no |
| --- | --- |
| Does Instagram accept a button in a private reply? | Text with a reply word is sent |
| Do comment webhooks arrive? | Polling every 60 seconds |
| Are button labels up to 20 characters accepted? | Shorten the label |
| Does the insights permission work? | Views and reach stay empty |
| Can the app be published without Business Verification? | Messages and taps cannot reach AutoBot until it is verified |

## Known limits

- One owner. No team accounts.
- Polling reads the 50 newest top-level comments of a post.
- "New followers seen" and clicks are estimates.
- Media messages people send are listed as attachments, not shown.
- The human agent window of 7 days is not used.
- No password reset by email, only from the server.
- Schedules set when an automation reacts. They cannot send messages to people who did not comment or write, because Instagram does not allow it.

## For whoever continues

Python 3.12, FastAPI and SQLAlchemy in `backend/app`. React in `frontend/src`. Rules that must stay true:

1. `UNKNOWN` is never treated as following, and an API error never as not following.
2. `_send_resource` in the engine refuses without a fresh confirmation. Do not move that check.
3. A message is written to the outbox in the same transaction as the step that causes it.
4. An unclear send is never repeated automatically.
5. The simulation provider is only created for the `sim` workspace.
