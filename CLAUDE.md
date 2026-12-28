# Working on AutoBot

Self-hosted Instagram automation. FastAPI and PostgreSQL in `backend`, React in `frontend`. Read `ARCHITECTURE.md` before touching the engine.

## Every change

1. Run `git status` first. Keep changes you did not make.
2. Work on a branch: `feat/...`, `fix/...`, `docs/...`. Do not force-push and do not rewrite history.
3. Implement, then run what is relevant:
   - `cd backend && .venv/Scripts/python -m ruff check . && .venv/Scripts/python -m pytest -n 4 -o addopts=""`
   - `cd frontend && npm run build && npm test && npm run e2e`
4. After a change to the interface, look at it at 1440, 768 and 360 px, in both themes and with reduced motion.
5. Update `CHANGELOG.md` and the guides in `docs` when behaviour changes.
6. Use Conventional Commits. No empty or invented commits.
7. Push and merge only when the request says so.

## Never

- Commit `.env`, `.data`, tokens, real conversations or personal paths
- Send real Instagram messages, or mix `live` and `sim`
- Weaken sign-in, encryption, the follow gate or the messaging rules
- Remove a meaningful test to make the suite pass
- Claim something works with the real Instagram without evidence

## Design system

- Colours, shadows and fonts are tokens in `frontend/src/index.css`. Do not write hex values into components.
- Use the parts in `frontend/src/components/ui` before building new ones.
- Gold marks the main action and the path of a signal. Status has its own colours and always an icon or a word next to it.
- Motion takes 120 to 500 ms and explains something. Work screens have no endless movement. Read `useCalm()` before animating.
- 3D belongs to the public page and the sign-in, is loaded lazily and needs a still picture as fallback.
- Create routes and lazy pages once, outside of components.

## Good to know

- Internal names still say `victorflow` (loggers, database, export format, the `x-vf-env` header). Existing installations depend on them, so do not rename them.
- The local database starts with `scripts/local_db.py start`. Tests create their own temporary databases.
- Browser tests need a fresh `npm run build`. On Windows they use Microsoft Edge.
