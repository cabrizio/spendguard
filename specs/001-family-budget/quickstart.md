# Verification walkthrough

From the repository root use Node 24, run `npm ci`, then `npm run check`.
This requires no hosted project. The policy tests create a new PGlite database
with test roles, apply the migrations in order and discard it after the run.

1. Run `npm run dev -- --hostname 127.0.0.1 --port 3000` and open the root route.
2. Confirm June starts with $1,183.50 available. Choose **Add expense**, enter
   a sample payee, and verify 0.001 is rejected. Change it to 1.11 and submit.
3. Expect $1,182.39 left and $484.51 in Groceries. Expand **View all** to see
   rent. Refresh to restore the initial state. Repeat by keyboard and at 320px.
4. For local Supabase follow the [README](../../README.md). Run `npm run db:check`
   to verify Auth and the database. The sample UI stays isolated.

For private feature work also exercise the scenario for the relevant story in
[spec.md](spec.md). The demo does not cover live authentication or persistence.
