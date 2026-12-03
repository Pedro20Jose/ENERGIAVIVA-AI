# Mathematical foundation / Fundamento matemático

Summary of the formulas the platform implements. The full method, with derivations and limitations, is in [`docs/EHDE_METHOD.md`](../docs/EHDE_METHOD.md). Each formula below names the file in `backend/app/services/` where it is implemented; the docstrings there are the reference.

Resumen de las fórmulas que implementa la plataforma. El método completo, con derivaciones y limitaciones, está en [`docs/EHDE_METHOD.md`](../docs/EHDE_METHOD.md). Cada fórmula indica el archivo de `backend/app/services/` donde se implementa; sus docstrings son la referencia.

## 1. Energy engineering / Ingeniería energética — `energy_math.py`

| Quantity / Magnitud | Formula / Fórmula | Units / Unidades |
|---|---|---|
| Energy / Energía | E = P · t / 1000 | P in W, t in h → E in kWh |
| Cost / Costo | C = E · tariff | kWh × USD/kWh → USD |
| CO₂ | CO₂ = E · emission factor | kWh × kg CO₂/kWh → kg CO₂ |
| Power factor / Factor de potencia | FP = P_active / S_apparent, rejected if > 1 | W / VA → dimensionless |
| Load factor / Factor de carga | FC = E / (P_max · t), rejected if > 1 | kWh / (kW · h) → dimensionless |
| Joule losses / Pérdidas Joule | P_loss = I² · R | A, Ω → W |

Power input in kW is normalized to W before any calculation (`units.py`: W = kW × 1000). NaN and infinite values are rejected.

## 2. Statistics / Estadística — `anomaly.py`, `statistics.py`

| Method / Método | Formula / Fórmula | Default threshold / Umbral |
|---|---|---|
| Z-score | z = (x − μ) / σ (population σ) | \|z\| > 3 |
| IQR (Tukey fences) | flag if x < Q1 − m·IQR or x > Q3 + m·IQR, IQR = Q3 − Q1 | m = 1.5 |
| MAD | MAD = median(\|x − median(x)\|) | — |
| Robust Z / Z robusto | Z = 0.6745 · (x − median) / MAD | \|Z\| > 3.5 |
| Trend / Tendencia | OLS slope over the reading index | min. 3 readings |
| Baseline / Línea base | center = median, spread = MAD / 0.6745, expected range = center ± k · spread | min. 4 readings |

0.6745 ≈ Φ⁻¹(0.75), so MAD / 0.6745 estimates σ under normal data. With MAD = 0 the robust Z is reported as undefined instead of dividing by zero. Isolation Forest (scikit-learn, `random_state=42`) gives the anomaly score s ∈ (0, 1]; the engine uses s = 0.5 as its reference threshold.

## 3. Threshold-anchored normalization / Normalización anclada al umbral — `fusion.py`

Every method's raw score r (oriented "higher = more unusual") is mapped to N ∈ [0, 1], monotonic, with N = 0.5 exactly at that method's threshold T.

- Saturating form (Z-score, IQR distance, robust Z, physical excess): **N = e / (e + T)**, where e is the excess (|z|, distance in IQR units beyond the nearest quartile, |Z robust|, or relative overload above nameplate).
- Piecewise-linear form for bounded scores (Isolation Forest s, 1 − FP) with anchor a: **N = 0.5 · r / a** if r ≤ a, **N = 0.5 + 0.5 · (r − a) / (1 − a)** if r > a.
- Context indicators are already in [0, 1] and are used as they are.

Exact per-method definitions are in the constant `NORMALIZATION_FORMULAS`.

## 4. Weighted fusion / Fusión ponderada — `fusion.py`

1. Family scores: statistical = mean of the applicable statistical methods' N; machine learning = N of Isolation Forest; physical and context = maximum N of their criteria.
2. Default weights (hypotheses, not validated): statistical 0.30, machine learning 0.20, physical 0.35, context 0.15.
3. Weights are renormalized over the families available for the reading: w′_f = w_f / Σ_{available} w_g.
4. Fused score: **F = Σ_f w′_f · N_f**, clamped to [0, 1]. Each term w′_f · N_f is reported as that family's contribution.
5. Agreement: `agreeing_methods` = number of detection methods that flag the reading (count, not probability). Disagreement index: D = min(k, m − k) / ⌊m / 2⌋, with m methods evaluated and k flagging.
6. Evidence level (ordinal): 1 concordant independent family → low, 2 → medium, 3 or more → high, lowered one step for invalid values, missing or ambiguous context, or physical data-quality flags.
7. Classification by fixed precedence: `insufficient_information` → `physical_deviation` → `operating_regime_change` → `statistical_anomaly` → `possible_inefficiency` → no finding.

## 5. Scenario simulation / Simulación de escenarios — `simulation.py`

- Base energy over the period: E₀ = P · h_day · days / 1000.
- **Multiplicative combination without double counting.** All measures are applied in a fixed canonical order (replace equipment → improve efficiency → reduce power → reduce hours → optimize load → add renewable → power-factor correction → change schedule → change tariff) on the state left by the previous step. Only replace equipment, improve efficiency, reduce power, reduce hours and add renewable change active energy; the other four change cost only. For an energy step k with remaining fraction r_k, E_k = E_{k−1} · r_k, so E_n = E₀ · Π r_k when only scaling measures apply. Efficiency improvement uses r = η_current / η_new. PV generation is subtracted from the remaining consumption, capped at self-consumption.
- Contribution of step k = E_{k−1} − E_k; contributions add up exactly to E₀ − E_n (telescoping sum). Savings satisfy 0 ≤ savings ≤ E₀.
- Power-factor correction does not change active energy; it only affects reactive cost and losses.
- **Simple payback / Retorno simple:** payback = investment / (period savings × 365 / period_days), undefined if annualized savings ≤ 0.
- Sensitivity: ±10 % on tariff, hours and efficiency by default.

## 6. Discrete optimization / Optimización discreta — `optimization.py`

Exhaustive enumeration of the 2ⁿ − 1 non-empty subsets of n ≤ 10 candidate measures, each evaluated with the simulator. Feasibility: total investment ≤ budget, plus optional minimum hours, minimum power, maximum number of measures and maximum payback. Ranking by objective value (energy, cost or emissions) ascending, then lower investment, fewer measures, and lexicographic index order. The best result is stated as best within the evaluated set, not a global optimum.

## 7. Experiment metrics / Métricas del experimento — `backend/experiments/compare_detectors.py`

Precision = TP / (TP + FP), recall = TP / (TP + FN), F1 = 2·P·R / (P + R). Precision and recall are undefined when their denominator is 0; F1 is undefined if either is undefined and 0 when P + R = 0. Confusion matrices are summed over seeds (micro-average). Calibration seeds (0–9) and evaluation seeds (100–129) are disjoint.

Baseline run by the owner on evaluation seeds 100–129 (synthetic data, 30 seeds, 25 200 evaluated readings). Precision / recall / F1: Z-score 0.225 / 0.030 / 0.054; IQR 0.054 / 0.022 / 0.032; Isolation Forest 0.165 / 0.083 / 0.110; EHDE 0.103 / 0.286 / 0.151 (TP 770, FP 6 721, TN 15 784, FN 1 925). The EHDE has many false positives: it flags all refrigeration readings, legitimate variations and declared regime changes. No method is claimed to be superior. Limits: generated data, a chosen ground-truth rule and a small sample. Re-running 100–129 reproduced it (MATCH for all four methods). Final evaluation on seeds 130–159 (25 200 evaluated readings, coverage 99.6 %), precision / recall / F1: Z-score 0.223 / 0.030 / 0.053; IQR 0.053 / 0.022 / 0.031; Isolation Forest 0.167 / 0.083 / 0.111; original EHDE 0.105 / 0.292 / 0.154 (original rule) and 0.108 / 0.292 / 0.158 (revised rule); corrected EHDE 0.562 / 0.928 / 0.700 (original rule) and 0.623 / 0.928 / 0.745 (revised rule; TP 2 516, FP 1 524, TN 20 966, FN 194). The rule change alone has a small effect; the gain comes from the EHDE corrections. The corrections were designed knowing the generator; no validation with real industrial data.

Línea base ejecutada por la propietaria en las semillas de evaluación 100–129 (datos sintéticos, 30 semillas, 25 200 lecturas evaluadas). Precisión / exhaustividad / F1: Z-score 0,225 / 0,030 / 0,054; IQR 0,054 / 0,022 / 0,032; Isolation Forest 0,165 / 0,083 / 0,110; EHDE 0,103 / 0,286 / 0,151 (TP 770, FP 6 721, TN 15 784, FN 1 925). El EHDE tiene muchos falsos positivos: marca todas las lecturas de refrigeración, las variaciones legítimas y los cambios de régimen declarados. No se afirma que ningún método sea superior. Límites: datos generados, regla de verdad fundamental elegida y muestra pequeña. Al repetir 100–129 se reprodujo (MATCH en los cuatro métodos). Evaluación final en las semillas 130–159 (25 200 lecturas evaluadas, cobertura 99,6 %), precisión / exhaustividad / F1: Z-score 0,223 / 0,030 / 0,053; IQR 0,053 / 0,022 / 0,031; Isolation Forest 0,167 / 0,083 / 0,111; EHDE original 0,105 / 0,292 / 0,154 (regla original) y 0,108 / 0,292 / 0,158 (regla revisada); EHDE corregido 0,562 / 0,928 / 0,700 (regla original) y 0,623 / 0,928 / 0,745 (regla revisada; TP 2 516, FP 1 524, TN 20 966, FN 194). El cambio de regla solo tiene un efecto mínimo; la mejora viene de las correcciones del EHDE. Las correcciones se diseñaron conociendo el generador; sin validación con datos industriales reales.
