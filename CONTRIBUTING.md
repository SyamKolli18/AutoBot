# Contributing

Bug reports and ideas are welcome as [issues](https://github.com/SyamKolli18/AutoBot/issues). Please talk about larger changes in an issue first. The project has no open-source license yet, so please ask before you reuse code.

## Set up

Follow [Installation](docs/INSTALLATION.md#development), then create a branch from `main`: `feat/...`, `fix/...` or `docs/...`.

## Before you open a pull request

```sh
cd backend  && python -m ruff check . && python -m pytest -n 4
cd frontend && npm run build && npm test && npm run e2e
```

- Add a test for each fixed bug and each new behaviour.
- Keep the five rules at the end of [ARCHITECTURE.md](ARCHITECTURE.md#rules-that-must-stay-true).
- Database changes need an Alembic migration for `live` and `sim`.
- Use [Conventional Commits](https://www.conventionalcommits.org): `feat:`, `fix:`, `docs:`, `test:`, `perf:`, `ci:`.
- Never commit `.env`, tokens or real conversations. Screenshots must show simulated data.
- Use official Meta APIs only. No scraping, no private endpoints.
