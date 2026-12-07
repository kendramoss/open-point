# Setting up sync (Supabase, free)

Sync is optional. Without it, progress is saved in each browser only.

1. Create a free account at https://supabase.com and a **new project** (any name, e.g. `open-point`).
   Pick the region closest to you. Save the database password somewhere; the app does not need it.
2. **SQL Editor → New query**: paste [`progress.sql`](progress.sql) and press **Run**.
3. **Authentication → URL Configuration**:
   - Site URL: `https://kendramoss.github.io/open-point/`
   - Redirect URLs: add `http://localhost:5180/**` and `https://kendramoss.github.io/open-point/**`
4. **Project Settings → API** (or **Connect**): copy the **Project URL** and the **anon / publishable key**.
5. Make a file `.env.local` in the project folder (it is not committed):

   ```
   VITE_SUPABASE_URL=https://xxxx.supabase.co
   VITE_SUPABASE_ANON_KEY=eyJ...
   ```

6. Restart `npm run dev`. A **Sign in to sync** button appears at the top.

The anon key is safe to publish: row level security (in `progress.sql`) lets each signed-in person read and change only their own rows.

Free projects pause after about a week without use. Your data is kept; open the project in the Supabase dashboard and press **Restore** if sync stops working.

The built-in email sender allows only a few sign-in emails per hour. That is fine for one person.
