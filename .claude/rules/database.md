---
paths:
  - "apps/api/**"
---

# Database

8. **`isUniqueViolation(error, …)` from `src/db`, never `error.code`.**
   Drizzle wraps the driver error; the Postgres `23505` sits on `.cause`, and
   a bare check turns every duplicate into a 500.
9. **Migrations through drizzle-kit only**: edit the aggregate's file in
   `src/db/schema/`, then `db:generate` → `db:migrate`. The generated DDL
   and all of `drizzle/meta/` stay as drizzle-kit wrote them.
   - What may be added to the generated `.sql` file: data statements (a
     backfill `UPDATE`, a seed `INSERT`) and `--` comments saying why, or
     why the change needs no index, as migrations 0027, 0056, 0067, 0074 and
     0075 do. The DDL drizzle-kit wrote is left as it is.
10. **Files never go through Postgres.** Bytes land under
    `SOUND_DIR`/`PHOTO_DIR`/`IMPORT_DIR`/`APK_DIR` and stream back with `Bun.file`;
    the row keeps the path.
