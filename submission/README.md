# Submission — ENERGIAVIVA AI V7 (Kiroween 2026 · Frankenstein)

Presentation folder for the Devpost submission. / Carpeta de presentación para Devpost.

- **Hackathon:** Kiroween 2026
- **Category / Categoría:** Frankenstein
- **Deadline / Fecha límite:** 4 December 2026, 19:00 (Paraguay time / hora de Paraguay). Confirm on the official Devpost page before submitting.
- **Judging criteria / Criterios:** potential impact, technological implementation, design, innovation, presentation (impacto potencial, implementación tecnológica, diseño, innovación, presentación).

## Index / Índice

| File | Content | Language |
|------|---------|----------|
| [PROJECT_DESCRIPTION_EN.md](PROJECT_DESCRIPTION_EN.md) | Elevator pitch, problem, solution, innovation, architecture, how it works | EN |
| [DESCRIPCION_PROYECTO_ES.md](DESCRIPCION_PROYECTO_ES.md) | Misma descripción en español | ES |
| [FRANKENSTEIN.md](FRANKENSTEIN.md) | Why the project fits the Frankenstein category | EN + ES |
| [KIRO_USAGE.md](KIRO_USAGE.md) | Verifiable use of Kiro (specs, task execution, property tests, checkpoints) | EN + ES |
| [MATH_FOUNDATION.md](MATH_FOUNDATION.md) | Formula summary with links to code and to `docs/EHDE_METHOD.md` | EN + ES |
| [LIMITATIONS.md](LIMITATIONS.md) | Known limitations and what is not verified | EN + ES |
| [IMPACT.md](IMPACT.md) | Qualitative potential impact (no invented figures) | EN + ES |
| [DEMO_VIDEO_SCRIPT.md](DEMO_VIDEO_SCRIPT.md) | Video script under 3 minutes, ES and EN narration | EN + ES |
| [SCREENSHOTS_GUIDE.md](SCREENSHOTS_GUIDE.md) | Which screenshots to take and how | EN + ES |
| [DEVPOST_CHECKLIST.md](DEVPOST_CHECKLIST.md) | Step-by-step Devpost checklist (unchecked) | EN + ES |

## Content rules / Reglas de contenido

- Nothing in this folder is invented: no customers, users, awards, real savings, experiment results or URLs.
- Missing real data is marked as `[PENDIENTE: ...]`.
- Each document separates what the owner verified by running it (backend test suite, `tsc`, `next build`) from what is implemented but not yet checked in a browser.

## Verification status / Estado de verificación

| Item | Status |
|------|--------|
| Backend test suite (`pytest`) | 2 628 tests passed, 0 failed, 1 warning, run by the owner |
| `tsc --noEmit` (frontend) | Passed, run by the owner |
| ESLint (frontend) | Passed, run by the owner |
| `next build` (frontend) | Passed, run by the owner |
| End-to-end walkthrough in a browser | [PENDIENTE: recorrido manual en navegador por la propietaria] |
| Comparative experiment (`experiments/compare_detectors.py`) | Baseline run by the owner on synthetic seeds 100–129. F1: Z-score 0.054, IQR 0.032, Isolation Forest 0.110, EHDE 0.151. The EHDE has many false positives (6 721 FP vs. 770 TP); no method is claimed to be superior. Limits: generated data, chosen ground-truth rule, small sample. See `docs/EHDE_METHOD.md` §9 |
| Reproduction of seeds 100–129 | MATCH for all four methods, run by the owner |
| Final evaluation, seeds 130–159 | Run by the owner. F1: original EHDE 0.154 (original rule) / 0.158 (revised rule); corrected EHDE 0.700 / 0.745 (FP 1 524). Synthetic data from one generator, corrections designed knowing it, no validation with real industrial data. See `docs/EHDE_METHOD.md` §9 |
| Public deployment | Not done. Deployment artifacts exist (`render.yaml`, `docs/DEPLOYMENT.md`) |
