# ENERGIAVIVA AI — Frontend

This folder contains the web interface of ENERGIAVIVA AI: a Next.js 16 / React 19 app written in TypeScript with Tailwind CSS 4. It stores installations, equipment, readings and settings in the browser (`localStorage`) and calls the FastAPI backend for every calculation, the EHDE analysis, simulation, optimization and recommendations.

Project overview, backend setup and limitations: [main README](../README.md). Deployment: [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md).

## Requirements

- Node.js 26.x (`engines` in `package.json`).
- A running backend (see the [main README](../README.md#installation)).

## Environment variable

| Variable | Example | Meaning |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` | Backend base URL, no trailing slash. |

Copy `.env.example` to `.env.local` and adjust the value. `NEXT_PUBLIC_API_URL` is embedded in the browser bundle when the app is compiled (`next build`), so it is public and must be set before building. Changing it requires a new build or deployment.

## Commands

From `frontend/` on Windows (PowerShell). `npm.cmd` avoids the execution-policy block on `npm.ps1`; on macOS/Linux use `npm`.

```powershell
npm.cmd install                 # install dependencies
npm.cmd run dev                 # development server at http://localhost:3000
npm.cmd exec tsc -- --noEmit    # type check
npm.cmd run lint                # ESLint
npm.cmd run build               # production build
```

## Structure of `src/`

```
src/
├── app/                 Next.js entry: layout.tsx, page.tsx, globals.css, icons
├── components/
│   ├── pages/           one component per section, e.g. installations,
│   │                    equipment, readings, discovery (EHDE), simulation,
│   │                    optimizer, recommendations, reports, settings
│   ├── ui/              shared UI primitives (Alert, Dialog, Field, Select,
│   │                    Table, Section, LoadingState, EmptyState)
│   ├── charts/          Recharts charts (consumption, equipment breakdown,
│   │                    baseline range, anomaly markers, comparisons)
│   ├── effects/         visual effects (Aurora, Glass, CountUp, BlurText, ...)
│   ├── brand/           brand text styling (TechText)
│   ├── icons/           icon component and resolver
│   ├── showcase/        feature carousel
│   ├── dashboard/       dashboard sections and their data model
│   └── demo/            demo banner and guided tour
└── lib/                 API client, localStorage, i18n (es/en), reports,
                         demo data, shared types
```
