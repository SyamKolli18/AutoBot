# Security

## How it is protected

| Topic | Protection |
| --- | --- |
| Owner account | One account. Created once with `SETUP_TOKEN`. Password hashed with Argon2 |
| Sign-in | Random session tokens, stored only as hashes, in `HttpOnly`, `SameSite` cookies, `Secure` online. Failed attempts are limited for 15 minutes |
| Two-factor | Authenticator app and one-time recovery codes. A code works once |
| Dashboard requests | CSRF token and origin check on every change |
| Stored secrets | AES-256-GCM from the `cryptography` library, with a key version and a purpose for each value |
| Encrypted fields | Instagram tokens, messages, comments, notes, resource links, uploaded files, queued messages, raw webhooks |
| Webhooks | Meta's HMAC-SHA256 signature is checked before anything is read |
| OAuth | State is random, bound to your session, expires after 10 minutes and works once |
| Resource links | A random token per delivery. The real address is not in the chat. File downloads use a signature that expires after 5 minutes |
| Logs | Tokens, passwords, headers and message text are removed |
| Browser | Strict content security policy, no framing, no third-party scripts |
| Simulation | Own database schema and its own provider. It has no code path to Instagram |

## What it is not

- **Not end-to-end encrypted.** Meta and this server process message content.
- Names, usernames, tags and statistics are not encrypted field by field. Protect the database too.
- Whoever has both the database and `ENCRYPTION_KEYS` can read everything. Keep them apart.
- A public Google Drive or YouTube link can be forwarded after someone opens it. For more control, upload a file and set an expiry.
- No independent security audit has been done.

## Do this before real use

- [ ] Long, unique password, and two-factor sign-in
- [ ] Private copy of `ENCRYPTION_KEYS`, not next to the backups
- [ ] Private GitHub repository
- [ ] Two-factor sign-in at Meta, Render, Supabase and GitHub

## Change the encryption key

1. Print a new key: `python scripts/generate_secrets.py --print`.
2. Add it as version 2 and make it active:
   ```
   ENCRYPTION_KEYS=1:OLDKEY,2:NEWKEY
   ENCRYPTION_ACTIVE_VERSION=2
   ```
3. Make a backup, restart, then in `backend` run `python -m app.services.rotate`.
4. When it finishes, remove the old key and restart. Keep the old key as long as you keep old backups.

A key made by Render has no number. Treat it as version 1 and write `1:` in front.

Changing `SECRET_KEY` signs you out and breaks resource links that were already sent.

## If something leaked

1. Choose **Emergency stop** in the dashboard.
2. **Settings › Your account › Sign out everywhere**, then change the password.
3. Reset the app secret at Meta. Remove the app in Instagram's *Apps and websites*, then connect again.
4. Change the encryption key and the database password.

## Lost password or phone

Use a recovery code for a lost phone. There is no password reset by email. Whoever has access to the server and its `.env` can set a new password, see [Troubleshooting](TROUBLESHOOTING.md#signing-in).
