# Test report

Run on 26 December 2026 on Windows 11 with Python 3.12, Node.js 26, PostgreSQL 16 and Microsoft Edge. The final run used a copy extracted from the ZIP and installed with `setup.ps1`.

**Meaning:** PASS: an automated test or a command showed it. SIMULATION VERIFIED: works against the pretend Instagram only. LIVE VERIFIED: works with the real Instagram. BLOCKED: needs something only the owner can supply. NOT TESTED: not tried.

**Nothing is LIVE VERIFIED yet.** No request was ever sent to Meta.

## Summary

| Check | Result |
| --- | --- |
| Backend tests (Pytest) | PASS, 159 of 159 |
| Dashboard unit tests (Vitest, Testing Library) | PASS, 26 of 26 |
| Browser tests (Playwright in Edge, desktop and phone size) | PASS, 22 of 22 |
| Python style (Ruff), TypeScript check, production build | PASS |
| Known vulnerabilities (pip-audit, npm audit) | PASS, none found |
| Install from the ZIP with `setup.ps1` | PASS |
| `start.bat`, `stop.bat`, second start | PASS |
| Backup, and restore into the same database | PASS |
| Separate worker without the built-in one | PASS |
| Docker image, `docker-compose.yml` | NOT TESTED, Docker was not available |
| `render.yaml`, deployment on Render | NOT TESTED, nothing was deployed |
| Supabase | NOT TESTED. Local PostgreSQL was used |
| `setup.sh`, `start.sh` on macOS or Linux | NOT TESTED |
| GitHub workflow | NOT TESTED |
| Real Instagram | BLOCKED, needs a Meta app and account |

## The ten acceptance tests

All in `backend/tests/test_acceptance.py`.

| # | Scenario | Result |
| --- | --- | --- |
| 1 | An existing follower gets the link | SIMULATION VERIFIED |
| 2 | Someone who does not follow gets a follow request and no link | SIMULATION VERIFIED |
| 3 | A false claim of following does not release the link | SIMULATION VERIFIED |
| 4 | A real follow and a new check release it once | SIMULATION VERIFIED |
| 5 | A failed check never sends the resource | SIMULATION VERIFIED |
| 6 | Repeated webhooks send nothing twice | SIMULATION VERIFIED |
| 7 | A restart during the check continues correctly | SIMULATION VERIFIED |
| 8 | No follow-up without an interaction | SIMULATION VERIFIED |
| 9 | A closed 24-hour window blocks the message | SIMULATION VERIFIED |
| 10 | Campaigns at the same time deliver their own resource | SIMULATION VERIFIED |

## What the tests cover

| Area | Result | Where |
| --- | --- | --- |
| Setup, sign-in, sessions, two-factor, throttling, password reset | PASS | `test_security.py`, `setup.spec.ts`, `last.spec.ts` |
| Encryption, key rotation, no plain text in the database, log cleaning | PASS | `test_security.py` |
| OAuth state, webhook signature and verification, data deletion | PASS, with made-up requests | `test_security.py`, `test_meta.py` |
| Shape of requests to Meta, error handling, token refresh | PASS, against recorded documentation examples, not the real API | `test_meta.py` |
| Keyword matching, exclusions, priority, schedules, cooldown, opt-out | SIMULATION VERIFIED | `test_engine.py` |
| Retries, unclear sends, dead letters, crash recovery, parallel workers | SIMULATION VERIFIED | `test_engine.py` |
| Follow gate holds even when the flow is wired wrong | SIMULATION VERIFIED | `test_engine.py` |
| Migrations up, down and up again, and match with the models | PASS | `test_engine.py`, `test_security.py` |
| Simulation and live data stay apart | PASS | `test_security.py`, `dashboard.spec.ts` |
| Every page opens without errors, both themes | PASS | `dashboard.spec.ts` |
| Building an automation, then comment to link | SIMULATION VERIFIED | `journey.spec.ts` |
| Flow builder: connect, undo, copy, publish, restore, import, export | PASS | `flow.spec.ts` |
| Phone size: no sideways scrolling, touch use | PASS | `mobile.spec.ts` |
| Instagram failures: status unavailable, buttons refused, expired token | SIMULATION VERIFIED | `faults.spec.ts` |

## Not covered

- Load, and running for days without a restart
- Browsers other than Edge
- Screen readers. Keyboard use and labels are only partly tested
- An independent security audit

## Repeat it

Commands are in [Installation](INSTALLATION.md#development).
