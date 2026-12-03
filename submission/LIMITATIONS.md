# Limitations / Limitaciones

## English

### Verification
- The owner ran the backend test suite (2 628 tests passed, 0 failed, 1 warning), `tsc --noEmit`, ESLint and `next build` (all succeeded). The full end-to-end flow has not yet been walked through in a browser: [PENDIENTE: recorrido end-to-end en navegador por la propietaria].
- The owner ran the comparative experiment (`backend/experiments/compare_detectors.py`) on synthetic evaluation seeds 100–129 (30 seeds, 25 200 evaluated readings). Precision / recall / F1: Z-score 0.225 / 0.030 / 0.054; IQR 0.054 / 0.022 / 0.032; Isolation Forest 0.165 / 0.083 / 0.110; EHDE 0.103 / 0.286 / 0.151 (TP 770, FP 6 721, TN 15 784, FN 1 925).
- **The original EHDE had many false positives**: it flagged all refrigeration readings, legitimate variations and declared regime changes. Re-running 100–129 with the original rules reproduced this baseline (MATCH for all four methods).
- Final evaluation on seeds 130–159 after the EHDE corrections (25 200 evaluated readings, coverage 99.6 %): F1 0.154 for the original EHDE with the original rule, 0.158 with the revised rule only, 0.700 with the corrections only and 0.745 with both (TP 2 516, FP 1 524, TN 20 966, FN 194). Full table in `docs/EHDE_METHOD.md` §9. No universal superiority is claimed.
- **Synthetic data from a single generator** of this project; no validation with real industrial data.
- **Partial independence.** The corrections were designed after seeing the 100–129 results and knowing the generator: seeds 130–159 are independent of those results, not of the knowledge of the scenarios.
- **1 524 false positives remain**, mostly statistical flags in series without context.
- **Blind spot of the revised rule**: a real problem that coincides with a declared regime would not be measured.
- **Efficiency detection** loses sensitivity when the degradation is extensive or gradual.
- **Recommendations** do not read `equipment_conditions` yet, so a persistent low power factor does not produce the compensation recommendation.
- The ground-truth rule (only `excess_consumption`, `outlier` and `efficiency_loss` are positives) is a protocol choice, and the sample is small.

### Method
- **Fusion weights are hypotheses.** The defaults (0.30 / 0.20 / 0.35 / 0.15) have a written rationale but have not been calibrated. The calibration seeds are reserved for that and are not used yet.
- **Findings are not diagnoses.** Every classification other than "no finding" is a pattern that requires technical review. `confirmed_fault` is always false and `demonstrated_causes` is always empty, because the system receives no independent evidence (inspection, sensor redundancy, maintenance records verified by a person).
- **"No finding" does not certify correct operation.** It only means no available family crossed its threshold.
- **Context is declared, not measured.** Regime changes, schedules and maintenance events come from the user or the demo generator. A wrong declaration changes the classification.
- **Physics depends on available variables.** Power factor, Joule losses and efficiency are only computed when their inputs exist; otherwise they are `not_computable`.
- **Univariate series.** Isolation Forest runs on a single power series per equipment, where it overlaps with the statistical methods.
- **Evidence level and agreement count are ordinal and discrete**, not probabilities.

### Simulation and optimization
- The simulator uses a simplified model (constant power and hours per day, linear in the period, simplified PV and reactive-cost models). Results are projections, marked PROJECTED.
- The optimizer evaluates at most 10 candidate measures (1 023 combinations). Its best result is the best within that set only.
- Payback is simple payback (no discounting, no tariff escalation, no degradation).

### Data and scope
- The demo dataset is synthetic, generated with a fixed seed. It is not data from a real installation.
- Tariffs and emission factors preloaded as examples are labeled as editable example values, not real data.
- Data is stored in the browser's `localStorage` (no accounts, no server database, no sync between devices).
- Out of scope: authentication, native mobile apps, payments, enterprise infrastructure and IoT integrations.
- No public deployment exists yet. Deployment files are prepared (`render.yaml`, `docs/DEPLOYMENT.md`). On Render's free plan the backend sleeps after inactivity and the first request is slow.
- A moderate dependency vulnerability is documented with a remediation plan in `docs/SECURITY_NOTES.md`.

---

## Español

### Verificación
- La propietaria ejecutó la suite de pruebas del backend (2 628 pruebas aprobadas, 0 fallidas, 1 advertencia), `tsc --noEmit`, ESLint y `next build` (todos correctos). El flujo completo aún no se ha recorrido en navegador: [PENDIENTE: recorrido end-to-end en navegador por la propietaria].
- La propietaria ejecutó el experimento comparativo (`backend/experiments/compare_detectors.py`) sobre las semillas sintéticas de evaluación 100–129 (30 semillas, 25 200 lecturas evaluadas). Precisión / exhaustividad / F1: Z-score 0,225 / 0,030 / 0,054; IQR 0,054 / 0,022 / 0,032; Isolation Forest 0,165 / 0,083 / 0,110; EHDE 0,103 / 0,286 / 0,151 (TP 770, FP 6 721, TN 15 784, FN 1 925).
- **El EHDE original tenía muchos falsos positivos**: marcaba todas las lecturas de refrigeración, las variaciones legítimas y los cambios de régimen declarados. Al repetir 100–129 con las reglas originales se reprodujo esta línea base (MATCH en los cuatro métodos).
- Evaluación final en las semillas 130–159 tras las correcciones del EHDE (25 200 lecturas evaluadas, cobertura 99,6 %): F1 0,154 para el EHDE original con la regla original, 0,158 solo con la regla revisada, 0,700 solo con las correcciones y 0,745 con ambas (TP 2 516, FP 1 524, TN 20 966, FN 194). Tabla completa en `docs/EHDE_METHOD.md` §9. No se afirma superioridad universal.
- **Datos sintéticos de un único generador** del propio proyecto; sin validación con datos industriales reales.
- **Independencia parcial.** Las correcciones se diseñaron viendo los resultados de 100–129 y conociendo el generador: 130–159 son independientes de esos resultados, pero no del conocimiento de los escenarios.
- **Quedan 1 524 falsos positivos**, sobre todo estadísticos en series sin contexto.
- **Punto ciego de la regla revisada**: un problema real que coincida con un régimen declarado no se mediría.
- **La detección de eficiencia** pierde sensibilidad en degradaciones extensas o graduales.
- **Las recomendaciones** no leen todavía `equipment_conditions`, así que el factor de potencia bajo persistente no genera la recomendación de compensación.
- La regla de verdad fundamental (solo `excess_consumption`, `outlier` y `efficiency_loss` son positivas) es una elección del protocolo, y la muestra es pequeña.

### Método
- **Los pesos de fusión son hipótesis.** Los valores por defecto (0,30 / 0,20 / 0,35 / 0,15) tienen una justificación escrita pero no se han calibrado. Las semillas de calibración están reservadas para ello y aún no se usan.
- **Los hallazgos no son diagnósticos.** Toda clasificación distinta de "sin hallazgo" es un patrón que requiere revisión técnica. `confirmed_fault` siempre es falso y `demonstrated_causes` siempre está vacío, porque el sistema no recibe evidencia independiente (inspección, sensores redundantes, registros de mantenimiento verificados por una persona).
- **"Sin hallazgo" no certifica el funcionamiento correcto.** Solo indica que ninguna familia disponible superó su umbral.
- **El contexto es declarado, no medido.** Cambios de régimen, horarios y mantenimientos los aporta la persona usuaria o el generador demo. Una declaración errónea cambia la clasificación.
- **La física depende de las variables disponibles.** Factor de potencia, pérdidas Joule y eficiencia solo se calculan si existen sus entradas; si no, quedan `not_computable`.
- **Series univariadas.** Isolation Forest se aplica a una única serie de potencia por equipo, donde se solapa con los métodos estadísticos.
- **El nivel de evidencia y el recuento de coincidencias son ordinales y discretos**, no probabilidades.

### Simulación y optimización
- El simulador usa un modelo simplificado (potencia y horas diarias constantes, lineal en el período, modelos simplificados de FV y costo reactivo). Los resultados son proyecciones, marcadas como PROYECTADO.
- El optimizador evalúa como máximo 10 medidas candidatas (1 023 combinaciones). Su mejor resultado lo es solo dentro de ese conjunto.
- El retorno es simple (sin descuento, sin escalada de tarifas, sin degradación).

### Datos y alcance
- El dataset demo es sintético, generado con semilla fija. No son datos de una instalación real.
- Las tarifas y factores de emisión precargados se rotulan como valores de ejemplo editables, no como datos reales.
- Los datos se guardan en el `localStorage` del navegador (sin cuentas, sin base de datos en servidor, sin sincronización entre dispositivos).
- Fuera de alcance: autenticación, aplicaciones móviles nativas, pagos, infraestructura empresarial e integraciones IoT.
- Aún no hay despliegue público. Los archivos de despliegue están preparados (`render.yaml`, `docs/DEPLOYMENT.md`). En el plan gratuito de Render el backend se suspende tras inactividad y la primera petición es lenta.
- Una vulnerabilidad moderada de dependencias está documentada con su plan de remediación en `docs/SECURITY_NOTES.md`.
