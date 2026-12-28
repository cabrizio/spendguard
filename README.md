# SpendGuard

Keep your family budget under control. Explore a fictional household's monthly
limits, add sample expenses and see what remains. This scaffold uses Next.js
App Router, TypeScript, Tailwind CSS, shadcn/ui and Supabase.

**Current scope.** The dashboard runs entirely in memory for June 2026.
Refresh resets all changes. Use synthetic data only. Private sign-in, persistent
transactions, invitation handling and editable limits are planned MVP work.

## Run locally

Use Node 24 and npm. From the repository root run

```sh
npm ci
npm run dev -- --hostname 127.0.0.1 --port 3000
```

Open the root route on port 3000. No secrets, Docker or external fonts are
needed to run the demo. Run `npm run check` for ESLint, TypeScript, Node tests
(including PostgreSQL policies via PGlite) and the production build.
See the [walkthrough](specs/001-family-budget/quickstart.md) for UI checks.

## Develop with Spec Kit

Read the [constitution](.specify/memory/constitution.md), [MVP](specs/001-family-budget/spec.md),
[architecture](docs/architecture.md), [plan](specs/001-family-budget/plan.md)
and [task list](specs/001-family-budget/tasks.md). Checked tasks describe what exists.

GitHub Spec Kit 1.5.1 is initialized with Codex skills in .agents/skills and
Bash scripts in .specify. Install the matching CLI with
`uv tool install specify-cli==1.5.1` if needed. No reinitialization is required.
Use `npm run spec:check` to select and validate the MVP artifacts locally.
For a new feature, use `$speckit-specify`, `$speckit-clarify`,
`$speckit-plan`, `$speckit-tasks`, `$speckit-analyze` and
`$speckit-implement` in sequence. Review requirements before implementation.

## Local Supabase

Docker is needed for live integration work. The CLI is pinned by package-lock.json.
Run `npm run db:start` on a standard Docker host or `npm run db:cloud` on this
Linux cloud host. The latter uses GHCR and consolidates the pinned PostgreSQL
image on Docker vfs to limit disk usage. Review the image tag and digest in
scripts/cloud-postgres.sh when upgrading Supabase. Keep development services
private. In this cloud environment the Auth container's own wget probe
receives a proxy 403. The cloud command allows that Docker status and
requires separate gateway, Auth, mail, REST and SQL checks to pass. Only the database, gateway, Auth, REST and test mail services are needed.

Run `npm run db:check` after startup. For an existing local database with pending
migrations use `npx supabase migration up --local` after reviewing the SQL.
Use `npm run db:stop` to stop services and retain local data.

For future integration with private pages, copy .env.example to .env.local
and set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
from the local project's client settings. Restart Next.js after changes.
Both variables are browser-visible. Never place service-role or secret keys
in them. The factories in src/lib/supabase are available for browser and route
handler use. Setting these variables does not connect the demo to a database.

## UI components and attribution

The shadcn configuration lives in components.json. Use `npx shadcn add` with
a component name when ui.shadcn.com is accessible. The included Button is
adapted from [shadcn/ui](https://github.com/shadcn-ui/ui) ([license](docs/LICENSE-shadcn.md)).
[Spec Kit](https://github.com/github/spec-kit) assets retain their
[license](docs/LICENSE-spec-kit.md).
