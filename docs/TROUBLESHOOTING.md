# Troubleshooting

Look at **System Health** first, then **Activity Logs**. Click an entry to see every step and the reason.

## Starting

| Problem | Fix |
| --- | --- |
| Node.js or Python 3.12 is missing | Install it, open a new window and run `start.bat` again |
| Port 8000 is already in use | Close the other program or [use another port](INSTALLATION.md#another-port) |
| "ENCRYPTION_KEYS must contain a 32-byte base64 key" | `.env` is missing or damaged. Restore your copy. Only for a new installation, delete `.env` and run `setup.ps1` |
| "PUBLIC_BASE_URL must use https:// in production" | Set the full public address |
| PostgreSQL does not start | Read `.data\postgres.log`. Move the folder out of OneDrive. Exclude it from the virus scanner |
| "The dashboard has not been built yet" | Run `setup.ps1` |
| Setup token refused | Copy the whole value after `SETUP_TOKEN=`, without spaces |

## Signing in

- **Too many failed attempts:** wait 15 minutes.
- **Signed out all the time online:** open the address in `PUBLIC_BASE_URL`, not another one.
- **"Origin" error:** same cause. `http://127.0.0.1:8000` and `http://localhost:8000` are different addresses.
- **Password lost:** start VictorFlow or its database, then set a new one. It signs out every device.
  ```powershell
  cd backend; .venv\Scripts\python.exe -m app.services.reset_password; cd ..
  ```
  If your phone and recovery codes are lost too, add `--disable-2fa`. For a hosted server, set `DATABASE_URL` and `ENCRYPTION_KEYS` to its values for that window.

## The comment got no answer

Open **Activity Logs › Comments**. The reason is next to the comment.

| Reason | Meaning |
| --- | --- |
| Not in the list | Instagram did not deliver it. Webhook missing, app not Live, or polling has not run yet |
| No match | Keyword or post does not fit, an excluded word was used, or the automation is outside its schedule |
| Cooldown | The same person was answered a moment ago |
| Opted out | The person wrote STOP. Only they can undo it, with START |
| Own comment | Your account never triggers itself |
| Paused | Automation, account, contact or everything is paused |

## The DM or link did not arrive

| Reason | Meaning |
| --- | --- |
| Window closed | More than 24 hours since their last message |
| Follow unknown | Instagram did not answer. The person can try again. Nothing is released |
| Unclear | The connection broke while sending. Decide in **System Health**. Look at Instagram first |
| Message is in "Requests" | Normal for people who never wrote to you before |
| Rate limit | Too many messages. They continue by themselves |

## Instagram connection

| Problem | Fix |
| --- | --- |
| Needs reconnection | **Connect Instagram** again |
| Follower verification fails for everyone | Permission `instagram_business_manage_messages` missing. Reconnect and allow it |
| "Webhook signature rejected" in the log | `META_APP_SECRET` belongs to another app. Use the Instagram app secret |
| Answers come about a minute late | Comment polling. Webhooks need Advanced Access |

Setup errors are in [Meta setup](META_SETUP_GUIDE.md#common-errors).

## Render

| Problem | Fix |
| --- | --- |
| First visit takes a minute, automations pause | Free plan. See [Render](RENDER_DEPLOYMENT.md) |
| Deploy fails with a database error | Wrong string or password. Use the Session pooler. Encode special characters |
| `/healthz` works, `/readyz` does not | Database unreachable or paused |

## Jobs that failed for good

**System Health** lists them with the reason. **Retry** runs one again, **Discard** removes it. Fix the cause first.

## Asking for help

Share the text of the error and the correlation ID. Never share `.env`, tokens or screenshots of messages.
