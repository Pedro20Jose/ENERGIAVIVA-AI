# ENERGIAVIVA AI — Project Description (EN)

## Elevator pitch

ENERGIAVIVA AI turns plain energy readings into explained findings. Its hybrid engine, EHDE, stitches together robust statistics, an unsupervised machine-learning detector, electrical-engineering rules and the declared operating context. It then tells you what looks unusual and why, how sure it is, and what to simulate next. It never claims a confirmed fault.

## Problem

Many homes, shops and small industries have no metering infrastructure beyond a bill or a few manual readings. When consumption rises, they have three common options, and each falls short:

- **Statistical alarms** (Z-score, IQR) flag any unusual value, including a legitimate extra shift or a declared maintenance test.
- **Black-box machine learning** marks points as anomalous without saying why, and gives no physical reason a technician can check.
- **Engineering rules of thumb** (load ratio, power factor, Joule losses) need the right variables and are rarely connected to the data.

The result is either false alarms that people learn to ignore, or opaque scores nobody trusts. Savings estimates are often added measure by measure, so combined savings are double counted.

## Solution

A web platform (Next.js frontend + FastAPI backend) where a user registers installations, equipment and readings, or loads a reproducible synthetic demo, and then:

1. **Calculates** energy, cost and CO₂ on the backend with explicit formulas and units.
2. **Discovers** patterns with EHDE (AI Center page): every reading gets one classification (`statistical_anomaly`, `physical_deviation`, `operating_regime_change`, `possible_inefficiency`, `insufficient_information`, or no finding), an ordinal evidence level, the methods that agree (a count, not a probability), data quality, possible causes and limitations.
3. **Simulates** improvement measures (nine measure types) against a base scenario without double counting savings.
4. **Optimizes** over a discrete set of candidate measures within budget and operating limits, and says the result is the best *within the evaluated set*, not a global optimum.
5. **Recommends** actions, each traceable to a finding or simulation, with a qualified-personnel warning for hazardous electrical work.
6. **Reports** through CSV export and a printable report (browser print dialog), separating real, synthetic and projected data.

The interface is available in Spanish and English.

## Innovation

- **Explainable hybrid engine (EHDE).** Four families of evidence (statistical, machine learning, physical, context) are first normalized to a common [0, 1] scale anchored at each method's own decision threshold (0.5 exactly at the threshold), then fused with weights documented as hypotheses. Raw scores from incompatible scales are never mixed. Each finding carries the contribution of every family.
- **Context changes the conclusion.** A deviation that coincides with a declared regime change is classified as `operating_regime_change`, not as an anomaly. A physical over-limit still takes precedence over context.
- **Honest uncertainty.** When data is insufficient the engine says `insufficient_information`. `confirmed_fault` is always false and `demonstrated_causes` is always empty because the system receives no independent evidence.
- **Simulator without double counting.** Energy measures are applied in a fixed canonical order on the remaining consumption, so each measure's contribution is incremental and the contributions add up to the total saving. Power-factor correction does not reduce active energy.
- **Discrete optimizer with stated scope.** Exhaustive enumeration of up to 2¹⁰ − 1 combinations, each evaluated by the real simulator, with a deterministic ranking and explicit tie-breakers.
- **Traceable recommendations.** Every recommendation references the finding or simulation it came from and states what extra information would confirm it.
- **Deterministic explanations.** No generative AI and no paid APIs are used to write explanations.

## Architecture

```
Frontend — Next.js 16 + React 19 + Recharts (frontend/)
  Pages: Dashboard · Installations · Equipment · Readings · AI Center (EHDE)
         · Simulation · Optimizer · Recommendations · Reports · Demo mode
  lib/api.ts (typed client) · lib/storage.ts (localStorage, demo kept apart
  from real data) · lib/i18n.ts (ES/EN) · lib/report.ts (CSV + print)
        │  HTTP/JSON
        ▼
Backend — FastAPI + NumPy + SciPy + scikit-learn + Pydantic (backend/)
  energy_math.py   energy, cost, CO₂, power factor, load factor, I²R
  anomaly.py       Z-score, IQR, Isolation Forest (random_state=42)
  statistics.py    median, MAD, robust Z, trend, baseline
  physics.py       load ratio, PF, Joule losses, efficiency (only if variables exist)
  context.py       schedule, regime, maintenance, declared events
  fusion.py        normalization, data quality, weighted fusion, evidence
  ehde.py          orchestrator → explained findings
  simulation.py    scenarios, 9 measures, no double counting
  optimization.py  discrete search with constraints
  recommendations.py  traceable recommendations
  demo_generator.py   seeded synthetic datasets with separate ground truth
```

Endpoints added in V7: `POST /api/ehde/analyze`, `POST /api/simulation/compare`, `POST /api/simulation/scenario`, `POST /api/optimization/optimize`, `POST /api/recommendations/generate`, `GET /api/demo/dataset`. The original `POST /api/calculations/*` and `POST /api/anomalies/detect` endpoints keep their behavior.

## How it works (demo walkthrough)

The in-app guided tour has six steps (explore data, run the hybrid analysis, understand findings, simulate an improvement, compare alternatives, view impact). The walkthrough below follows it and then continues to the Optimizer, Recommendations and Reports pages.

1. **Dashboard → Load demo.** A seeded synthetic dataset is loaded and labeled as synthetic. No detection results are preloaded.
2. **AI Center with the compressor.** The user runs the hybrid EHDE analysis on the industrial compressor case.
3. **Findings explained.** Cards show classification, evidence level, observed vs expected value, agreeing methods, context and possible causes, labeled as patterns that require technical review.
4. **Simulation.** A suggested measure (for example, fewer operating hours outside the declared schedule) is simulated. All results are marked PROJECTED.
5. **Optimizer.** Candidate measures are ranked under a budget.
6. **Recommendations.** A prioritized list, each item linked to its source.
7. **Report.** A printable report separates real, synthetic and projected data.

## Verification status

- Verified by the owner by running it: backend test suite (2 628 tests passed, 0 failed, 1 warning), `tsc --noEmit`, ESLint and `next build` succeeded.
- Implemented but not yet walked through in a browser: [PENDIENTE: recorrido end-to-end en navegador por la propietaria].
- Comparative experiment, run by the owner on synthetic data (evaluation seeds 100–129: 30 seeds, 25 200 evaluated readings). Precision / recall / F1: Z-score 0.225 / 0.030 / 0.054; IQR 0.054 / 0.022 / 0.032; Isolation Forest 0.165 / 0.083 / 0.110; EHDE 0.103 / 0.286 / 0.151 (TP 770, FP 6 721, TN 15 784, FN 1 925). The original EHDE had many false positives: it flagged all refrigeration readings, legitimate variations and declared regime changes. Re-running 100–129 reproduced this baseline (MATCH for all four methods). Final evaluation on seeds 130–159 (25 200 evaluated readings, coverage 99.6 %), F1: Z-score 0.053; IQR 0.031; Isolation Forest 0.111; original EHDE 0.154 (original rule) and 0.158 (revised rule); corrected EHDE 0.700 (original rule) and 0.745 (revised rule; TP 2 516, FP 1 524, TN 20 966, FN 194). The rule change has a small effect; the gain comes from the EHDE corrections (persistent power factor reported at equipment level, efficiency against its own baseline, declared regime outside schedule). No universal superiority is claimed. Limits: one synthetic generator of this project, corrections designed knowing its scenarios, a chosen ground-truth rule, a small sample and no validation with real industrial data. Details: [`docs/EHDE_METHOD.md`](../docs/EHDE_METHOD.md) §9.

## Links

- Repository: [PENDIENTE: URL del repositorio público]
- Demo video: [PENDIENTE: URL del video]
- Live deployment (optional): [PENDIENTE: URL de despliegue, si se publica]
- Method details: [`docs/EHDE_METHOD.md`](../docs/EHDE_METHOD.md)
- License: MIT draft in `LICENSE`, [PENDIENTE: aprobación de la licencia por la propietaria]
