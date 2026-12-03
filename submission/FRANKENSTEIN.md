# Why ENERGIAVIVA AI is a Frankenstein project / Por qué es un proyecto Frankenstein

## English

The Frankenstein category asks for a single working creature built from parts that were never meant to go together. ENERGIAVIVA AI stitches seven parts into one pipeline, and each seam has a rule that keeps the whole rigorous.

### The parts

| Part | Discipline | Where in the repo | What it contributes |
|------|-----------|-------------------|---------------------|
| Energy math | Electrical engineering | `backend/app/services/energy_math.py` | E = P·t/1000, cost, CO₂, power factor, load factor, I²R losses |
| Robust statistics | Statistics | `backend/app/services/statistics.py`, `anomaly.py` | Z-score, IQR (Tukey fences), median, MAD, robust Z, trend, baseline |
| Isolation Forest | Unsupervised machine learning | `backend/app/services/anomaly.py` (scikit-learn, `random_state=42`) | Detection of isolated points without labels |
| Physical rules | Equipment physics | `backend/app/services/physics.py` | Load ratio vs nameplate, PF, Joule losses, efficiency |
| Operating context | Operations | `backend/app/services/context.py` | Schedule, declared regime, maintenance events, notes |
| Optimization | Operations research | `backend/app/services/optimization.py`, `simulation.py` | Scenario simulation and discrete search under budget and limits |
| Web stack | Software engineering | `frontend/` (Next.js 16, React 19, Recharts) + `backend/` (FastAPI, Pydantic) | Bilingual UI, typed API, charts, printable report |

### The stitches (how the parts fit without losing rigor)

1. **Common scale before fusion.** Each method's raw score is mapped to [0, 1] by a monotonic function that equals 0.5 exactly at that method's own decision threshold (`fusion.normalize_score`). A Z-score of 3, an IQR distance of 1.5 and an Isolation Forest score of 0.5 all land on 0.5. Raw scores are never added together.
2. **Weights are declared hypotheses.** Family weights (statistical 0.30, machine learning 0.20, physical 0.35, context 0.15) are stored with a written rationale and flagged as not validated. They are renormalized over the families available for each reading, so a missing family does not count as evidence against.
3. **Physics only with its variables.** Power factor is computed only if active and apparent power exist; Joule losses only if current and resistance exist. Otherwise the quantity is marked `not_computable`. Exceeding nameplate power within the configured limit is a warning, never a fault.
4. **Context can override statistics, not physics.** A statistical deviation that matches a declared regime change becomes `operating_regime_change`. A physical over-limit keeps precedence over context.
5. **Agreement is a count.** `agreeing_methods` counts detectors that flag a reading. It is never presented as a probability of failure.
6. **One simulator for everything.** The optimizer evaluates every combination with the same simulator, so it inherits its canonical order and its no-double-counting rule.
7. **Ground truth is kept apart.** The demo generator returns labels in a separate key that no detector receives.

### Why this matters

Each part alone has a known weakness: statistics flag legitimate changes, Isolation Forest gives no reason, physics needs variables that are often missing, and context is only declared. Stitched together with explicit rules, each part covers part of another's blind spot, and the output stays traceable to the part that produced it.

---

## Español

La categoría Frankenstein pide una sola criatura que funcione, hecha de piezas que no estaban pensadas para ir juntas. ENERGIAVIVA AI cose siete piezas en un mismo flujo, y cada costura tiene una regla que mantiene el rigor del conjunto.

### Las piezas

| Pieza | Disciplina | Dónde está | Qué aporta |
|-------|-----------|-----------|-----------|
| Matemática energética | Ingeniería eléctrica | `backend/app/services/energy_math.py` | E = P·t/1000, costo, CO₂, factor de potencia, factor de carga, pérdidas I²R |
| Estadística robusta | Estadística | `backend/app/services/statistics.py`, `anomaly.py` | Z-score, IQR (vallas de Tukey), mediana, MAD, Z robusto, tendencia, línea base |
| Isolation Forest | Aprendizaje automático no supervisado | `backend/app/services/anomaly.py` (scikit-learn, `random_state=42`) | Detección de puntos aislados sin etiquetas |
| Reglas físicas | Física del equipo | `backend/app/services/physics.py` | Relación de carga frente a placa, FP, pérdidas Joule, eficiencia |
| Contexto operativo | Operación | `backend/app/services/context.py` | Horario, régimen declarado, mantenimientos, notas |
| Optimización | Investigación operativa | `backend/app/services/optimization.py`, `simulation.py` | Simulación de escenarios y búsqueda discreta con presupuesto y límites |
| Stack web | Ingeniería de software | `frontend/` (Next.js 16, React 19, Recharts) + `backend/` (FastAPI, Pydantic) | Interfaz bilingüe, API tipada, gráficos, informe imprimible |

### Las costuras (cómo encajan sin perder rigor)

1. **Escala común antes de fusionar.** La puntuación cruda de cada método se lleva a [0, 1] con una función monótona que vale 0,5 exactamente en el umbral de decisión del propio método (`fusion.normalize_score`). Un Z-score de 3, una distancia IQR de 1,5 y una puntuación de Isolation Forest de 0,5 caen en 0,5. Nunca se suman puntuaciones crudas.
2. **Los pesos son hipótesis declaradas.** Los pesos por familia (estadística 0,30, aprendizaje automático 0,20, física 0,35, contexto 0,15) se guardan con su justificación escrita y marcados como no validados. Se renormalizan sobre las familias disponibles en cada lectura: una familia ausente no cuenta como evidencia en contra.
3. **Física solo con sus variables.** El factor de potencia solo se calcula si hay potencia activa y aparente; las pérdidas Joule, si hay corriente y resistencia. Si no, la magnitud queda `not_computable`. Superar la potencia nominal dentro del límite configurado es una advertencia, nunca una falla.
4. **El contexto puede corregir a la estadística, no a la física.** Una desviación estadística que coincide con un cambio de régimen declarado pasa a `operating_regime_change`. Superar el límite físico conserva la precedencia sobre el contexto.
5. **La coincidencia es un recuento.** `agreeing_methods` cuenta los detectores que marcan una lectura. Nunca se presenta como probabilidad de falla.
6. **Un solo simulador para todo.** El optimizador evalúa cada combinación con el mismo simulador, así que hereda su orden canónico y su regla sin doble conteo.
7. **La verdad fundamental va aparte.** El generador demo devuelve las etiquetas en una clave separada que ningún detector recibe.

### Por qué importa

Cada pieza por separado tiene una debilidad conocida: la estadística marca cambios legítimos, Isolation Forest no da razones, la física necesita variables que a menudo faltan y el contexto solo es declarado. Cosidas con reglas explícitas, cada pieza cubre parte del punto ciego de otra, y el resultado sigue siendo trazable hasta la pieza que lo produjo.
