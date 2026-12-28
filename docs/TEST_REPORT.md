# Test report

Version 1.1.0-beta.1, 28 December 2026, on Windows 11 with Python 3.12, Node.js 26, PostgreSQL 16 and Microsoft Edge. Rows marked (1.0) were checked on 26 December with version 1.0 and not repeated: the parts they cover have only had their display name changed since.

**Meaning:** PASS: an automated test or a command showed it. SIMULATION VERIFIED: works against the pretend Instagram only. LIVE VERIFIED: works with the real Instagram. BLOCKED: needs something only the owner can supply. NOT TESTED: not tried.

**Nothing is LIVE VERIFIED yet.** No request was ever sent to Meta.

## Summary

| Check | Result |
| --- | --- |
| Backend tests (Pytest) | PASS, 161 of 161 |
| Dashboard unit tests (Vitest, Testing Library) | PASS, 35 of 35 |
| Browser tests (Playwright in Edge, desktop and phone size) | PASS, 39 of 39 |
| Python style (Ruff), TypeScript check, production build | PASS |
| Accessibility (axe, WCAG 2.1 A and AA rules, 13 screens in both themes) | PASS, no findings |
| Known vulnerabilities in packages (npm audit) | PASS, none found |
| Known vulnerabilities in packages (pip-audit) | PASS (1.0), Python packages unchanged |
| Install from the ZIP with `setup.ps1` | PASS (1.0) |
| `start.bat`, `stop.bat`, second start | PASS (1.0) |
| Backup, and restore into the same database | PASS (1.0) |
| Separate worker without the built-in one | PASS (1.0) |
| Docker image, `docker-compose.yml` | Built, started and checked by GitHub Actions. Not run on the development computer |
| `render.yaml`, deployment on Render | NOT TESTED, nothing was deployed |
| Supabase | NOT TESTED. Local PostgreSQL was used |
| `setup.sh`, `start.sh` on macOS or Linux | NOT TESTED |
| GitHub workflow | PASS |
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
| Public page, intro, browser demo, reduced motion, search, flow player, replay, CSV | PASS | `redesign.spec.ts` |
| Building an automation, then comment to link | SIMULATION VERIFIED | `journey.spec.ts` |
| Flow builder: connect, undo, copy, publish, restore, import, export | PASS | `flow.spec.ts` |
| Phone size (412 and 360 px): no sideways scrolling, touch use | PASS | `mobile.spec.ts` |
| Instagram failures: status unavailable, buttons refused, expired token | SIMULATION VERIFIED | `faults.spec.ts` |

## Appearance

Every screen was looked at in screenshots at 1920×1080, 1440×900, 1366×768, 768×1024, 390×844 and 360×800, each size in at least one theme and each theme in at least two sizes. No overlaps, cut-off text or WebGL errors remained.

## Performance

Measured on one laptop with Intel UHD graphics and a 165 Hz screen, in Edge, against a local server. Other devices and real networks will differ.

| Page | Frames per second | Largest paint | Layout shift | Scripts, compressed |
| --- | --- | --- | --- | --- |
| Public page, 1440×900 | 165 | 0.5 s | 0.000 | 503 KB |
| Public page while scrolling | 136 | 0.6 s | 0.000 | 594 KB |
| Public page, 1920×1080 | 151 | 0.4 s | 0.000 | 503 KB |
| Public page, 390×844 at 3x | 160 | 0.7 s | 0.070 | 594 KB |
| Public page, reduced motion | 164 | 0.4 s | 0.000 | 243 KB |
| Dashboard | 164 | 0.7 s | 0.005 | 371 KB |
| Simulator | 165 | 0.6 s | 0.000 | 248 KB |

Computers without a graphics card get a still picture instead of the 3D scene. So does any device that stays under 20 frames per second. Starting the 3D scene for the first time blocked the main thread for up to 1.1 seconds in total, after the text was visible. Scrolling had single frames of up to 0.19 seconds.

## Not covered

- Load, and running for days without a restart
- Browsers other than Edge locally. GitHub Actions uses Chromium
- Real phones and computers with weaker graphics
- Screen readers. Labels and contrast are checked by axe, keyboard use only partly
- An independent security audit

## Repeat it

Commands are in [Installation](INSTALLATION.md#development).
