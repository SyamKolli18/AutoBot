# Supabase database

VictorFlow needs only the PostgreSQL database from Supabase. Prices and limits were read on 26 December 2026.

1. Create a project at https://supabase.com. Choose a region near your server and save the database password. Supabase does not show it again.
2. Open the project and choose **Connect** at the top.
3. Choose **Session pooler** and copy the string. It looks like this:

   ```
   postgresql://postgres.PROJECT:[YOUR-PASSWORD]@aws-1-REGION.pooler.supabase.com:5432/postgres
   ```

4. Replace `[YOUR-PASSWORD]`. Encode special characters: `@` is `%40`, `#` is `%23`, `/` is `%2F`.
5. Use it as `DATABASE_URL`. VictorFlow requires an encrypted connection in production and creates its tables on the first start.

## Which connection

| | Use it? |
| --- | --- |
| Session pooler, port 5432 | **Yes.** Works on every plan and over IPv4 |
| Direct, port 5432 | Only if your server has IPv6 or you bought the IPv4 add-on |
| Transaction pooler, port 6543 | **No.** It does not keep session state or support prepared statements |

## Is my data public?

VictorFlow keeps its tables in the schemas `core`, `live` and `sim`. Supabase's web API exposes only the `public` schema by default. **Do not add these three to Exposed schemas.** VictorFlow does not use Supabase keys, and none are needed.

## Free or paid

| | Free | Pro, from $25 a month |
| --- | --- | --- |
| Size | 500 MB | 8 GB included |
| Pausing | After 1 week without activity | Never |
| Automatic backups | None | Daily, kept 7 days |

A running VictorFlow uses the database all the time. On a sleeping free server it may not, and the project can pause. Resume it in the Supabase dashboard.

Uploaded files are stored in the database. On the free plan, use links for large files. For backups see [Backup and restore](BACKUP_RESTORE.md).

Sources: [connecting](https://supabase.com/docs/guides/database/connecting-to-postgres), [pricing](https://supabase.com/pricing), [custom schemas](https://supabase.com/docs/guides/api/using-custom-schemas).
