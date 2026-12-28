# Run it online with Render

Prices and limits were read on 26 December 2026. Nothing has been deployed for you, and this Blueprint has not been tried on Render yet.

## Choose a plan first

| | Free | Always on |
| --- | --- | --- |
| Cost | $0 | $7 a month (`0.5c-512mb`) |
| Sleeps | After 15 minutes without incoming traffic. Waking takes about a minute | Never |
| Automations | **Stop while it sleeps**, including comment polling and retries. Continue after waking | Run day and night |
| Hours | 750 a month per workspace | Unlimited |

Use the free plan to try things. **For real automations choose the paid plan.** While a free server sleeps, a webhook from Meta wakes it, and Meta repeats failed deliveries for up to 36 hours, but the first person waits. Without comment webhooks nothing wakes it at all.

VictorFlow does not send itself requests to stay awake. That would work around Render's rules.

Do not use Render's free PostgreSQL: it is deleted after about 30 days. Use [Supabase](SUPABASE_SETUP.md).

## Steps

1. Put your own copy in a GitHub repository, preferably private. See [GitHub](GITHUB_SETUP.md).
2. Create the database and copy the Session pooler string. See [Supabase](SUPABASE_SETUP.md).
3. In `render.yaml`, set `region` near the database. It cannot be changed later. For always on, change `plan: free` to `plan: 0.5c-512mb`.
4. In Render choose **New › Blueprint** and select the repository.
5. Enter `DATABASE_URL`. Leave `META_APP_ID` and `META_APP_SECRET` empty for now.
6. Apply. The first build takes several minutes. Migrations run on every start.
7. Open **Environment** and copy `ENCRYPTION_KEYS` and `SECRET_KEY` to a password manager. **If `ENCRYPTION_KEYS` is lost, stored tokens, messages and links are lost.** Copy `SETUP_TOKEN` as well.
8. Open the address and create your owner account with the setup token.
9. Turn on two-factor sign-in in **Settings › Your account**.
10. Continue with [Meta setup](META_SETUP_GUIDE.md).

`PUBLIC_BASE_URL` is taken from Render. Set it yourself only for a custom domain, then update the addresses in the Meta dashboard.

## A separate worker

The web service runs the worker inside it, which is enough for one owner. If you want a second process, remove the comment signs from the worker in `render.yaml` and set `RUN_EMBEDDED_WORKER` to `"false"` for the web service. Workers have no free plan. Two workers are safe: a job can only be claimed once.

## Update and go back

A push to the main branch deploys. Make a [backup](BACKUP_RESTORE.md) first when a release contains a new file in `backend/migrations/versions`. To go back, use **Rollback** in Render.

## Monthly cost

| Setup | Render | Supabase | Total |
| --- | --- | --- | --- |
| Trying it | Free | Free | $0 |
| Real use, small | $7 | Free | **about $7** |
| With daily backups | $7 | from $25 | about $32 |

Meta charges nothing for these API calls. Taxes and extra traffic are not included.

## Another host

Any host that runs a Docker image works. It needs the variables from [Installation](INSTALLATION.md), sets `PORT`, and can check `/healthz` (process) and `/readyz` (database).

Sources: [free plan](https://render.com/docs/free), [pricing](https://render.com/pricing), [Blueprints](https://render.com/docs/blueprint-spec).
