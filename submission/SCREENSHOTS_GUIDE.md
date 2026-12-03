# Screenshots guide / Guía de capturas

## General settings / Ajustes generales
- **Resolution / Resolución:** 1920×1080 at 100 % zoom for desktop shots. Check Devpost's current image size and ratio guidance before uploading. One extra mobile shot at 390 px width to show the responsive layout.
- **Format / Formato:** PNG, file names `01-dashboard.png`, `02-ai-center.png`, etc. Store them in `submission/screenshots/` [PENDIENTE: capturas por tomar].
- **Language / Idioma:** take the set in English for Devpost; optionally a Spanish set.
- **Data / Datos:** use only the synthetic demo dataset (reset the demo first). The synthetic-data banner should be visible where it appears.

## Privacy checklist / Lista de privacidad
- [ ] No real installation names, addresses, serial numbers or personal names.
- [ ] No browser address bar showing local paths or private URLs; no bookmarks bar; no browser profile picture.
- [ ] No editor title bar, terminal or file tree showing the user folder path.
- [ ] No emails, tokens or `.env` contents.
- [ ] No private reports (`INFORME_TECNICO*.md`) or the `Kiro/` folder.

## Shot list / Lista de capturas

| # | Page / Página | State / Estado | What must be visible / Qué debe verse |
|---|---------------|----------------|----------------------------------------|
| 1 | Dashboard | Demo loaded, before any analysis | Synthetic-data banner, KPIs, backend connection indicator, empty findings section (no preloaded detections) |
| 2 | AI Center (Centro IA) | Compressor selected, EHDE analysis run | Classification, evidence level, observed vs expected, agreeing-methods count, "requires technical review" label |
| 3 | AI Center | Algorithm comparison expanded | Z-score / IQR / robust Z / Isolation Forest / physics side by side, contributing factors per family |
| 4 | AI Center | One finding card expanded | Context, data quality, possible causes vs demonstrated causes (empty), limitations |
| 5 | Simulation (Simulación) | Two saved scenarios compared | PROJECTED label, base vs projected energy/cost/CO₂, list of assumptions, per-measure contribution |
| 6 | Optimizer (Optimizador) | Ranking after a run | Objective, budget, conservative/balanced/max-savings scenarios, "best within the evaluated set" message |
| 7 | Optimizer | Budget too low | `no_feasible_solution` state |
| 8 | Recommendations (Recomendaciones) | List generated | Priority, impacts, investment, evidence, source link, qualified-personnel warning on a hazardous item |
| 9 | Reports (Informes) | Print preview | Executive summary, separation of real / synthetic / projected data, assumptions and limitations |
| 10 | Dashboard | After simulations saved | Projected savings panel labeled PROJECTED |
| 11 | Any page | Mobile width (390 px) | Responsive navigation |
| 12 | Editor | `.kiro/specs/energiaviva-v7-competition/` open on `tasks.md` dependency graph | Spec files; crop out any path |

## Captions / Pies de foto
Write captions that describe what the screen shows, for example "EHDE finding with evidence level and agreeing-methods count (synthetic demo data)". Do not add numbers that are not on the screenshot, and do not call projected values savings.

Escribe pies de foto que describan lo que se ve, por ejemplo "Hallazgo del EHDE con nivel de evidencia y recuento de métodos (datos demo sintéticos)". No añadas cifras que no estén en la captura ni llames ahorro a un valor proyectado.
