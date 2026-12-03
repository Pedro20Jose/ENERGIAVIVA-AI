# ENERGIAVIVA AI

ENERGIAVIVA AI is a web platform for analysing the electricity use of small installations (homes, shops, workshops, small plants). You register installations, equipment and readings; the platform computes energy, cost and emissions, looks for unusual consumption patterns, explains why a reading was flagged, and lets you simulate and compare savings measures before spending money on them.

Spanish documentation: [docs/README.es.md](docs/README.es.md). Method of the hybrid engine: [docs/EHDE_METHOD.md](docs/EHDE_METHOD.md).

## The problem

Most small consumers only see a monthly bill. They cannot tell which equipment drives the cost, whether a spike is a real problem or a legitimate change in operation (a new shift, a maintenance test), or which measure would pay back first. Generic anomaly detectors flag statistical outliers, but an outlier is not the same as an energy problem, and a flag without an explanation is hard to act on.

## Features

- **Registry** of installations, equipment (nominal power, operating schedule, type) and readings, with referential integrity between them. Deleting a parent handles its orphaned records.
- **Calculation engine** (`backend/app/services/energy_math.py`, `units.py`): energy (kWh), cost, carbon emissions, power factor, load factor and Joule losses, with unit validation that rejects NaN, infinities and invalid durations.
- **Classic anomaly detectors**: Z-score, interquartile range (IQR) and Isolation Forest (scikit-learn, fixed seed).
- **EHDE (ENERGIAVIVA Hybrid Energy Discovery Engine)**: combines statistical, machine-learning, physical and operating-context evidence into one classification per reading, with an ordinal evidence level, method comparison, a disagreement index and a deterministic explanation. See [docs/EHDE_METHOD.md](docs/EHDE_METHOD.md).
- **Scenario simulator** with 9 measure types: `reduce_hours`, `reduce_power`, `replace_equipment`, `improve_efficiency`, `change_schedule`, `change_tariff`, `optimize_load`, `power_factor_correction`, `add_renewable`. Every result lists its assumptions and is labelled as simulated.
- **Optimizer**: evaluates every non-empty combination of up to 10 candidate measures with the simulator, minimizes energy, cost or emissions under a budget (plus optional limits on payback, number of measures, minimum hours and minimum power), and returns a deterministic ranking with conservative, balanced and maximum-savings scenarios.
- **Recommendations** derived from EHDE findings and simulation results. Each one cites the finding or simulation it comes from, is prioritized by a documented scoring rule, and only shows numeric impact when it comes from a simulation. Electrical, refrigeration and pressure-system work carries a qualified-professional notice.
- **Dashboard** with consumption, cost and findings charts (Recharts).
- **Reports and export**: CSV export and a printable energy report (browser print dialog, can be saved as PDF) that separates real data, synthetic data and projections. No extra dependencies.
- **Demo mode** with synthetic datasets and a guided tour: explore data, run the hybrid analysis, understand findings, simulate an improvement, compare alternatives and view the impact.
- **Spanish and English** interface, with configurable currency and units shown for each quantity.

## Architecture

```
Browser (Next.js 16 / React 19, TypeScript, Tailwind CSS 4)
  │  data stored in the browser (localStorage)
  │  HTTP + JSON (NEXT_PUBLIC_API_URL)
  ▼
FastAPI backend (Python 3.14, NumPy, pandas, SciPy, scikit-learn, Pydantic 2)
  stateless: computes and returns results, stores nothing
```

- The frontend keeps installations, equipment, readings and settings in `localStorage` (`frontend/src/lib/storage.ts`). Nothing is sent to a database.
- The backend is stateless. It validates every request with Pydantic, limits series to 10 000 readings and request bodies to 6 MB, and reads allowed CORS origins from `CORS_ORIGINS`.

### API endpoints

Registered in `backend/app/main.py`; handlers in `backend/app/routers/`. Interactive documentation is served at `/docs` and `/redoc`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/` | API information |
| GET | `/health` | Health check |
| POST | `/api/calculations/energy` | Energy (kWh) |
| POST | `/api/calculations/cost` | Cost |
| POST | `/api/calculations/carbon` | Carbon emissions |
| POST | `/api/calculations/power-factor` | Power factor |
| POST | `/api/calculations/load-factor` | Load factor |
| POST | `/api/calculations/joule-losses` | Joule losses |
| POST | `/api/anomalies/detect` | Z-score / IQR / Isolation Forest detection |
| POST | `/api/ehde/analyze` | Hybrid analysis (EHDE) |
| POST | `/api/simulation/scenario` | Simulate one scenario |
| POST | `/api/simulation/compare` | Compare a scenario against the baseline |
| POST | `/api/optimization/optimize` | Rank combinations of measures |
| POST | `/api/recommendations/generate` | Generate recommendations |
| GET | `/api/demo/dataset` | Synthetic demo dataset |

## Repository structure

```
.
├── backend/
│   ├── app/
│   │   ├── main.py          FastAPI app, middleware, router registration
│   │   ├── config.py        CORS and size limits
│   │   ├── models/          Pydantic schemas
│   │   ├── routers/         HTTP endpoints
│   │   └── services/        calculation engine, detectors, EHDE modules,
│   │                        simulation, optimization, recommendations, demo data
│   ├── experiments/
│   │   └── compare_detectors.py   comparative experiment
│   ├── tests/               pytest suite
│   ├── requirements.txt
│   ├── .python-version
│   └── .env.example
├── frontend/
│   ├── src/app/             Next.js app entry (layout, page)
│   ├── src/components/      pages, charts, demo tour, UI components
│   ├── src/lib/             API client, storage, i18n, reports, types
│   ├── package.json
│   └── .env.example
├── docs/                    deployment, security notes, EHDE method, Spanish README
├── .kiro/specs/             Kiro specs (requirements, design, tasks)
├── render.yaml              Render blueprint for the backend
└── LICENSE
```

## Installation

Requirements: Python 3.14 (the project uses 3.14.10, see `backend/.python-version`) and Node.js 26.x (Next.js 16 needs Node ≥ 20.9).

### Windows (PowerShell)

Backend, from `backend/`:

```powershell
py -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements.txt
.\venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

The API runs at `http://localhost:8000`.

Frontend, from `frontend/` in a second terminal:

```powershell
npm.cmd install
npm.cmd run dev
```

The app runs at `http://localhost:3000`. `npm.cmd` avoids the PowerShell execution-policy block on `npm.ps1`.

### macOS / Linux

Backend, from `backend/`:

```bash
python3 -m venv venv
./venv/bin/python -m pip install -r requirements.txt
./venv/bin/python -m uvicorn app.main:app --reload
```

Frontend, from `frontend/`:

```bash
npm install
npm run dev
```

## Environment variables

Templates without secrets: `backend/.env.example` and `frontend/.env.example`.

| Variable | Where | Default / example | Meaning |
|---|---|---|---|
| `CORS_ORIGINS` | backend | `http://localhost:3000` | Comma-separated allowed origins. `*` is never combined with credentials. |
| `PYTHON_VERSION` | backend (Render) | `3.14.10` | Python version used by Render. No effect locally. |
| `NEXT_PUBLIC_API_URL` | frontend | `http://localhost:8000` | Backend base URL, no trailing slash. Embedded at build time, so it is public. |

The backend does not load `.env` files; it reads the process environment. For the frontend, copy `frontend/.env.example` to `frontend/.env.local`.

## Tests

From `backend/`:

```powershell
.\venv\Scripts\python.exe -m pytest -q
```

On macOS/Linux: `./venv/bin/python -m pytest -q`. The project owner ran the suite in December 2026 and verified 2 628 passing tests, 0 failures and 1 warning.

Frontend checks, from `frontend/`: `npm.cmd exec tsc -- --noEmit`, `npm.cmd run lint` and `npm.cmd run build`. The project owner ran all three (TypeScript, ESLint and `next build`) without errors. See [frontend/README.md](frontend/README.md).

## Comparative experiment

`backend/experiments/compare_detectors.py` compares Z-score, IQR, Isolation Forest and the EHDE on synthetic datasets with known labels, using separate calibration seeds (0–9) and evaluation seeds (100–129). It reports TP, FP, TN, FN, precision, recall and F1. From `backend/`:

```powershell
.\venv\Scripts\python.exe experiments\compare_detectors.py
```

**Baseline results.** The project owner ran the script on evaluation seeds 100–129 (30 seeds, 25 200 evaluated readings), with each method's default settings:

| Method | Precision | Recall | F1 |
|---|---|---|---|
| Z-score | 0.225 | 0.030 | 0.054 |
| IQR | 0.054 | 0.022 | 0.032 |
| Isolation Forest | 0.165 | 0.083 | 0.110 |
| EHDE | 0.103 | 0.286 | 0.151 |

EHDE confusion matrix: TP 770, FP 6 721, TN 15 784, FN 1 925.

- **The original EHDE had many false positives** (6 721 vs. 770 true positives on 100–129). It flagged all refrigeration readings, legitimate variations and declared regime changes.
- **Reproduction.** Re-running seeds 100–129 with the original rules reproduced the baseline exactly (MATCH for all four methods, `backend/resultados_reproduccion_100_129.json`).

**Corrections.**

- *Persistent power factor:* if more than half of a series has a low power factor, it is reported once as an equipment condition instead of flagging every reading.
- *Efficiency baseline:* efficiency below the robust baseline of the equipment's own efficiency is now an inefficiency indicator.
- *Declared regime outside schedule:* operation outside the declared schedule with a declared non-reference regime is `operating_regime_change`, not possible inefficiency.
- *Revised evaluation rule:* `operating_regime_change` is informative and counts as negative; the original rule counted it as positive.

**Final evaluation on seeds 130–159** (not run before the corrections; 25 290 readings generated, 25 200 evaluated, coverage 99.6 %; `backend/resultados_corregido.json`):

| Method | Precision | Recall | F1 |
|---|---|---|---|
| Z-score | 0.223 | 0.030 | 0.053 |
| IQR | 0.053 | 0.022 | 0.031 |
| Isolation Forest | 0.167 | 0.083 | 0.111 |
| EHDE original, original rule | 0.105 | 0.292 | 0.154 |
| EHDE original, revised rule | 0.108 | 0.292 | 0.158 |
| EHDE corrected, original rule | 0.562 | 0.928 | 0.700 |
| EHDE corrected, revised rule | 0.623 | 0.928 | 0.745 |

Corrected EHDE with the revised rule: TP 2 516, FP 1 524, TN 20 966, FN 194.

- **Methodological effect** (rule change only, original EHDE): small. FP 6 731 → 6 507, F1 0.154 → 0.158.
- **Algorithmic effect** (corrections, same rule): F1 0.154 → 0.700 with the original rule (FP −70.9 %), 0.158 → 0.745 with the revised rule (FP −76.6 %); TP +1 726 in both.
- **Combined effect** (corrected + revised vs. original + original): FP −77.4 % (6 731 → 1 524), FN −89.9 % (1 920 → 194), TP +1 726, F1 +59.1 points.
- **No universal superiority is claimed.** These numbers describe one synthetic generator only.

Limitations of the experiment:

- Synthetic data from a single generator of this project (`demo_generator.py`), not measurements. No validation with real industrial data.
- The corrections were designed after seeing the 100–129 results and knowing the generator. Seeds 130–159 are independent of those results, not of the knowledge of the scenarios.
- 1 524 false positives remain, mostly statistical flags in series without context.
- Blind spot of the revised rule: a real problem coinciding with a declared regime would not be measured.
- Efficiency detection loses sensitivity when the degradation covers much of the series or is gradual.
- The recommendation engine does not read `equipment_conditions` yet, so a persistent low power factor does not produce the compensation recommendation.
- The ground-truth rule (only `excess_consumption`, `outlier` and `efficiency_loss` are positives) is a protocol choice; another rule would give other metrics.

The protocol is described in [docs/EHDE_METHOD.md](docs/EHDE_METHOD.md#9-protocolo-del-experimento-comparativo).

## Deployment

**Not deployed yet.** The configuration is ready (`render.yaml` for the backend on Render, `frontend/` as Root Directory on Vercel), and the manual steps are described in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Security notes: [docs/SECURITY_NOTES.md](docs/SECURITY_NOTES.md).

## Limitations

- **Synthetic data.** The demo datasets and the comparative experiment use synthetic data generated by `backend/app/services/demo_generator.py`. The platform has not been validated with real installations.
- **EHDE false positives.** In the synthetic evaluation 130–159 the corrected EHDE still produces 1 524 false positives (original version: 6 731). The corrections were designed knowing the generator, and there is no validation with real industrial data. See [Comparative experiment](#comparative-experiment).
- **EHDE weights are hypotheses.** The default family weights (statistical 0.30, machine learning 0.20, physical 0.35, context 0.15) and the physical tolerances are initial working hypotheses, not calibrated parameters.
- **No authentication.** Anyone with access to the frontend can use it; there are no user accounts.
- **localStorage.** Data lives in one browser on one device. Clearing the browser data deletes it, and there is no sync or backup.
- **Projections are not measurements.** Simulation, optimization and savings figures are estimates based on stated assumptions.
- **No fault confirmation.** A finding describes an unusual pattern that needs technical review. The platform never confirms a fault or a cause (`confirmed_fault` is always `false`).

## How Kiro was used

The project was built with Kiro's spec-driven workflow. Each version has a spec in `.kiro/specs/` with `requirements.md` (EARS-style acceptance criteria), `design.md` and `tasks.md`; the current one is `.kiro/specs/energiaviva-v7-competition/`. Implementation ran task by task: an orchestrator dispatched each task in `tasks.md` to a sub-agent, which read the requirements and design, implemented that single task with its tests, and reported back before the next task started. Requirement numbers are referenced from tasks and code comments, so each change can be traced back to an acceptance criterion.

## License

MIT, see [LICENSE](LICENSE). **The license is a draft pending approval by the project owner.**
