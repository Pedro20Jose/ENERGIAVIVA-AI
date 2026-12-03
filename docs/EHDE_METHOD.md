# Método del EHDE (ENERGIAVIVA Hybrid Energy Discovery Engine)

## Summary (English)

The EHDE classifies each reading of one piece of equipment by combining four families of evidence: statistical (Z-score, IQR, MAD-based robust Z), machine learning (Isolation Forest), physical (measured vs. nominal power, power factor, declared load level) and operating context (declared regime, declared schedule). Raw scores are never mixed: each method is mapped to [0, 1] by a monotone transform anchored at 0.5 exactly on that method's own decision threshold. The fused score is a weighted mean over the families available for the reading; the default weights (0.30 / 0.20 / 0.35 / 0.15) are initial hypotheses, not calibrated parameters. A data-quality gate decides which methods apply and returns `insufficient_information` when there is not enough evidence. One classification per reading is chosen by a fixed precedence (`insufficient_information` > `physical_deviation` > `operating_regime_change` > `statistical_anomaly` > `possible_inefficiency` > `normal`), with an ordinal evidence level (`low` / `medium` / `high`) based on how many independent families agree. The engine also reports how many detection methods flag the reading and a disagreement index. Everything is deterministic and template-based: no generative AI. A finding is an unusual pattern that needs technical review; the engine does not compute a probability of failure and never confirms a fault or its cause. A synthetic comparative experiment has been run on evaluation seeds 100–129 (baseline in section 9): the EHDE reached precision 0.103, recall 0.286 and F1 0.151, with many false positives (6 721 FP vs. 770 TP). Re-running 100–129 reproduced that baseline exactly (MATCH for all four methods). Three corrections followed (persistent low power factor reported at equipment level, efficiency compared with the equipment's own robust baseline, declared regime outside schedule classified as `operating_regime_change`) plus a revised evaluation rule in which `operating_regime_change` is informative. On seeds 130–159 (25 200 evaluated readings, coverage 99.6 %), F1 went from 0.154 (original EHDE, original rule) to 0.158 with the revised rule only (methodological effect), to 0.700 with the corrections only (algorithmic effect) and to 0.745 with both (TP 2 516, FP 1 524, TN 20 966, FN 194; FP −77.4 %, FN −89.9 %). The data are synthetic from a single project generator, the corrections were designed knowing that generator, and there is no validation with real industrial data. No universal superiority is claimed.

---

Este documento describe el método tal como está implementado en el código:

| Módulo | Archivo | Función |
|---|---|---|
| Statistics_Module | `backend/app/services/statistics.py` | Resumen, Z robusto (MAD), tendencia, línea base |
| Anomaly_Detector | `backend/app/services/anomaly.py` | `detect_zscore`, `detect_iqr`, `detect_isolation_forest` |
| Physics_Module | `backend/app/services/physics.py` | Magnitudes físicas y criterios por lectura |
| Context_Module | `backend/app/services/context.py` | Régimen, horario, mantenimiento, actividad |
| Fusion_Module | `backend/app/services/fusion.py` | Normalización, calidad, fusión, clasificación |
| Orquestador | `backend/app/services/ehde.py` | Pipeline completo y hallazgos (`POST /api/ehde/analyze`) |

Si este documento y el código difieren, manda el código; las constantes citadas (`DEFAULT_WEIGHTS`, `NORMALIZATION_FORMULAS`, `PRECEDENCE`, `EVIDENCE_RULE`, `DISAGREEMENT_DEFINITION`) están definidas en `fusion.py`.

## 1. Pipeline

`ehde.analyze` procesa las lecturas de un equipo en este orden:

1. **Calidad de la entrada**: validación del esquema (`app/models/schemas_ehde.py`), marcas temporales, duraciones y cobertura de variables opcionales.
2. **Estadística**: resumen, Z robusto, pendiente de tendencia y línea base, sobre la serie completa y por grupo de equipo, magnitud y régimen declarado.
3. **Detectores** sobre la misma serie: Z-score, IQR, Isolation Forest (`random_state=42`) y Z robusto.
4. **Física**: `physics.assess_reading` en cada lectura.
5. **Contexto**: `context.build_context` con el contexto declarado.
6. **Fusión**: `fusion.fuse` clasifica cada lectura.
7. **Hallazgos**: las lecturas consecutivas con la misma clasificación forman un episodio; cada episodio es un hallazgo con textos bilingües (es/en) generados con plantillas.

## 2. Las cuatro familias de evidencia

| Familia | Métodos o criterios | Puntuación de la familia | La familia marca la lectura si |
|---|---|---|---|
| `statistical` | `zscore`, `iqr`, `robust_zscore` (los aplicables) | Media de sus puntuaciones normalizadas | Media > 0,5 |
| `machine_learning` | `isolation_forest` | Su puntuación normalizada | N > 0,5 |
| `physical` | `physics_over_nominal`, `physics_power_factor`, `physics_load_level` (los calculables) | Máximo de sus criterios | Algún criterio supera su umbral |
| `context` | `context_regime`, `context_schedule` (los evaluables) | Máximo de sus criterios | Algún criterio se cumple |

Solo las tres primeras son **familias de detección**. El contexto no detecta desviaciones: las sitúa. Sin al menos una familia de detección disponible no se emite conclusión.

### 2.1 Estadística

- **Z-score**: z = (x − μ) / σ, umbral |z| > 3,0 (valor por defecto de `detect_zscore`).
- **IQR**: vallas Q1 − 1,5·IQR y Q3 + 1,5·IQR (multiplicador por defecto de `detect_iqr`).
- **Z robusto (MAD)**: Z = 0,6745 · (x − mediana) / MAD, umbral |Z| > 3,5. La constante 0,6745 hace que MAD / 0,6745 estime σ con datos normales.

Mínimo de 4 lecturas válidas para cada uno. Z-score no se considera aplicable si el tamaño de la serie no permite superar el umbral (cota √(n − 1) de |z|). IQR = 0 o MAD = 0 son escalas degeneradas: el método se declara no aplicable con su motivo.

### 2.2 Aprendizaje automático

Isolation Forest de scikit-learn, 100 árboles, `random_state=42`, `contamination=0.05`, mínimo de 10 lecturas. La serie es univariada, por eso su peso por defecto es menor: repite buena parte de la información estadística y marca una cuota fija de lecturas.

### 2.3 Física

Con la relación de carga L = P_medida / P_nominal y los límites de `physics.DEFAULT_LIMITS` (hipótesis configurables):

- **Sobre la nominal** (`physics_over_nominal`): hasta P_nominal · (1 + 0,10) es una advertencia informativa; por encima es una desviación física que requiere revisión.
- **Factor de potencia bajo** (`physics_power_factor`): FP < 0,90.
- **Nivel de carga** (`physics_load_level`): carga medida superior a la declarada en más de 0,15 (fracción de la nominal).

Una magnitud solo se calcula si están todas sus variables. Si falta alguna, queda como no calculable; nunca se sustituye por cero ni por un valor inventado. Valores imposibles (por ejemplo P_activa > S) generan un indicador de calidad física.

### 2.4 Contexto

- **Régimen** (`context_regime`): 1 si el régimen, estado o nivel de carga declarado de la lectura difiere del grupo de referencia; 0 si coincide. Solo se evalúa si hay régimen declarado.
- **Horario** (`context_schedule`): 1 si la lectura cae fuera del horario declarado y el equipo está en marcha. Si la física indica reposo, se anota como informativo y vale 0.
- **Mantenimiento cercano** (ventana de 24 h) e **intensidad energética** (kWh por unidad producida, solo si hay datos de producción): indicadores informativos que no cambian la clasificación.

## 3. Normalización anclada al umbral

Las puntuaciones crudas de métodos distintos no son comparables y nunca se combinan. `normalize_score` lleva cada una a [0, 1] con una transformación monótona no decreciente que vale **exactamente 0,5 en el umbral de decisión del propio método** y supera 0,5 solo por encima de él. N no es una probabilidad.

Se usan dos formas:

- **Saturante**, para excesos e ≥ 0 con escala s: N = 1 − s / (e + s) = e / (e + s). Vale 0 en e = 0, 0,5 en e = s y tiende a 1. Si s = 0, N = 1 cuando e > 0 y N = 0 cuando e = 0.
- **Lineal a tramos**, para valores acotados r ∈ [0, 1] con ancla a: N = 0,5 · r / a si r ≤ a; N = 0,5 + 0,5 · (r − a) / (1 − a) si r > a.

| Método | Puntuación cruda | Normalización | Umbral (N = 0,5) |
|---|---|---|---|
| `zscore` | \|z\| | Saturante, s = T | T = 3,0 |
| `iqr` | d = distancia al cuartil más cercano en unidades de IQR (0 entre Q1 y Q3) | Saturante, s = m | m = 1,5 |
| `robust_zscore` | \|Z robusto\| | Saturante, s = T | T = 3,5 |
| `isolation_forest` | s = −`score_samples` ∈ [0, 1] | Lineal a tramos, a = s* | s* = 0,5 (con este ancla, N = s) |
| `physics_over_nominal` | L | Saturante sobre e = max(L − 1, 0), s = 0,10 | L = 1,10 |
| `physics_power_factor` | 1 − FP | Lineal a tramos, a = 1 − 0,90 | FP = 0,90 |
| `physics_load_level` | L − nivel declarado | Saturante sobre e = max(raw, 0), s = 0,15 | exceso de 0,15 |
| `context` | indicador 0 o 1 | N = raw | — |

Detalles que conviene conocer:

- En Isolation Forest el ancla es s* = 0,5, el umbral de la puntuación de anomalía del método original, y no la cuota de contaminación de 0,05 que usa `detect_isolation_forest` (cuyo umbral no se expone). Por eso una lectura marcada solo por la cuota puede tener N < 0,5.
- Si Isolation Forest no marcó una lectura, el detector no informa su puntuación y se usa N = 0 (cota conservadora).

## 4. Pesos por defecto (hipótesis)

| Familia | Peso | Justificación de la hipótesis |
|---|---|---|
| `statistical` | 0,30 | Tres estimadores con umbrales de referencia conocidos que solo comparan la lectura con la propia serie |
| `machine_learning` | 0,20 | En una serie univariada repite información estadística y marca una cuota fija |
| `physical` | 0,35 | Criterios anclados a datos de placa y límites del equipo, no a la distribución de la serie |
| `context` | 0,15 | Indicadores binarios de condiciones declaradas, no medidas |

Estos pesos son **hipótesis iniciales, no parámetros validados**. Solo importan sus proporciones. Se pueden cambiar por solicitud (valores finitos ≥ 0, al menos uno > 0). Peso 0 excluye la familia de la fusión.

Puntuación fusionada de una lectura, sobre las familias disponibles F:

```
fused = Σ_{f∈F} w_f · N_f / Σ_{f∈F} w_f
```

Los pesos se renormalizan sobre las familias disponibles en esa lectura: una familia sin datos no cuenta como evidencia en contra. La contribución de cada familia (N_f × peso efectivo) se informa en `contributing_factors`. La puntuación fusionada sirve para ordenar y explicar; la clasificación depende de las reglas de la sección 6.

## 5. Calidad de datos

`assess_data_quality` produce un nivel `sufficient`, `limited` o `insufficient` y una lista de indicadores con código y mensaje. Considera:

- Serie vacía (`EMPTY_SERIES`), valores no finitos o no numéricos (`INVALID_VALUES`), lecturas válidas por debajo del mínimo configurado (`BELOW_MIN_SAMPLES`).
- Métodos no proporcionados o no aplicables (`METHOD_NOT_PROVIDED`, `METHOD_NOT_APPLICABLE`), con el motivo: datos insuficientes, sin variación, IQR nulo, Z-score incapaz de superar su umbral, desbordamiento numérico.
- Física no proporcionada, no calculable en algunas lecturas o con indicadores de calidad (`PHYSICS_*`).
- Contexto ausente, ambiguo (sin régimen, estado ni nivel de carga declarado) o con marcas de tiempo inválidas (`CONTEXT_*`).
- Ninguna familia de detección aplicable (`NO_DETECTION_FAMILY`).

El nivel es `insufficient` si la serie está vacía, si hay menos lecturas válidas que el mínimo o si no hay ninguna familia de detección; `limited` si hay algún indicador; `sufficient` en otro caso. Con `insufficient`, todas las lecturas se clasifican como `insufficient_information`. Los problemas de los datos nunca lanzan excepciones; una inconsistencia entre señales (error de programación) sí.

## 6. Reglas de precedencia y clasificación

Cada lectura recibe una sola clasificación: la primera regla que se cumple en este orden. Todas las reglas que se cumplen se informan en `matched_rules`.

| Orden | Clasificación | Condición |
|---|---|---|
| 1 | `insufficient_information` | Calidad insuficiente, lectura no finita o ninguna familia de detección disponible en la lectura |
| 2 | `physical_deviation` | La potencia medida supera la nominal más la tolerancia. Prevalece sobre el contexto: un régimen declarado no hace aceptable superar el límite físico |
| 3 | `operating_regime_change` | La familia estadística o la de aprendizaje automático marca la lectura y coincide con un cambio de régimen declarado |
| 4 | `statistical_anomaly` | La familia estadística o la de aprendizaje automático marca la lectura, sin desviación física ni cambio de régimen que la explique |
| 5 | `possible_inefficiency` | Sin desviación de consumo, pero con factor de potencia bajo, carga superior a la declarada u operación fuera de horario con el equipo en marcha |
| 6 | `normal` | Ninguna familia disponible supera su umbral. No certifica que el equipo funcione bien |

La regla 3 es la que separa una desviación estadística de un cambio legítimo de condiciones. Los detectores estadísticos aislados no reciben contexto y no pueden hacer esa distinción.

El resultado de la serie (`overall`) es el hallazgo con mayor nivel de evidencia y, en empate, mayor puntuación fusionada y menor índice.

## 7. Nivel de evidencia

Ordinal, no es una probabilidad. Se cuentan las familias independientes **concordantes** con la clasificación:

- `physical_deviation`: física más las familias de medición que marcan la lectura.
- `operating_regime_change`: familias de medición que marcan la lectura más contexto.
- `statistical_anomaly`: familias de medición que marcan la lectura.
- `possible_inefficiency`: física y/o contexto, según qué indicador se cumple.

| Familias concordantes | Nivel |
|---|---|
| 1 | `low` |
| 2 | `medium` |
| 3 o más | `high` |

Se rebaja un escalón (mínimo `low`) si la serie tiene valores inválidos, si el contexto está ausente o es ambiguo (salvo en `operating_regime_change`, que exige contexto declarado) o si la física es concordante y la lectura tiene indicadores de calidad física. Los motivos se informan en `evidence_downgrades`. `insufficient` solo acompaña a `insufficient_information`; `normal` no lleva nivel.

## 8. Comparación de métodos y desacuerdo

Para cada lectura se registran las banderas binarias de los métodos de detección evaluados: `zscore`, `iqr`, `robust_zscore`, `isolation_forest` (bandera propia del detector, incluida la cuota de contaminación) y `physics` (criterio de sobre la nominal).

- `agreeing_methods` = k, número de métodos que marcan la lectura. Es un recuento, no una probabilidad de falla.
- Índice de desacuerdo, con m métodos evaluados:

```
D = min(k, m − k) / ⌊m / 2⌋
```

D = 0 si todos coinciden (k = 0 o k = m), D = 1 en el reparto más equilibrado posible, y no se calcula si m < 2.

## 9. Protocolo del experimento comparativo

Script: `backend/experiments/compare_detectors.py`. Compara `zscore`, `iqr`, `isolation_forest` (funciones de `anomaly.py`) y `ehde` (`ehde.analyze` completo) sobre los conjuntos sintéticos de `app/services/demo_generator.py`.

**Regla de verdad fundamental.** Una lectura es positiva si la categoría que le asigna `ground_truth["labels"]` tiene `requires_review = True` en `ground_truth["categories"]`: `excess_consumption`, `outlier`, `efficiency_loss`. Las demás son negativas aunque sean estadísticamente atípicas: `normal`, `legitimate_variation` (declarada), `regime_change` (declarado), `maintenance_test` (prueba durante un mantenimiento declarado) e `insufficient_data`. La regla se lee de las banderas del dataset, no de una lista fija. Los conjuntos incluyen así anomalías estadísticas que no son problemas físicos.

**Reglas de predicción.** Ningún detector recibe las etiquetas. Los estadísticos reciben solo la serie `measured_power_w` de un equipo; el EHDE recibe lecturas, catálogo del equipo y eventos declarados, sin `ground_truth`.

- `zscore`, `iqr`, `isolation_forest`: positiva si el índice aparece en `anomalies`. Si el detector no puede evaluar la serie (`INSUFFICIENT_DATA`, `EMPTY_SERIES`, `INVALID_VALUES`), esas lecturas se cuentan como no evaluadas. `NO_VARIATION` sí es una evaluación, sin lecturas marcadas.
- `ehde`: positiva si la clasificación no es `normal` ni `insufficient_information`; negativa si es `normal`; `insufficient_information` cuenta como no evaluada y se informa aparte.

**Semillas.** Calibración `0–9` y evaluación `100–129`, disjuntas. El script no calibra nada: cada método usa los valores por defecto de su función, que se imprimen. El conjunto de calibración queda reservado para ajustar umbrales en el futuro sin tocar el de evaluación. Si `--seeds` incluye semillas de calibración, la salida lo indica.

**Métricas.** TP, FP, TN y FN sobre lecturas evaluadas.

```
precision = TP / (TP + FP)      sin valor si TP + FP = 0
recall    = TP / (TP + FN)      sin valor si TP + FN = 0
F1        = 2·P·R / (P + R)     sin valor si P o R no tienen valor; 0 si P + R = 0
```

Las agregaciones suman las matrices de confusión de todas las semillas (micro-promedio). El número de lecturas no evaluadas se informa siempre, así que métodos distintos pueden tener distinto número de lecturas evaluadas.

Ejecución, desde `backend/`:

```powershell
.\venv\Scripts\python.exe experiments\compare_detectors.py
.\venv\Scripts\python.exe experiments\compare_detectors.py --seeds 100-129 --profile compact --json resultados.json
```

### Resultados de la línea base (semillas de evaluación 100–129)

La propietaria ejecutó el script sobre las semillas de evaluación 100–129 (30 semillas, 25 200 lecturas evaluadas), con los valores por defecto de cada método:

| Método | Precisión | Exhaustividad (recall) | F1 |
|---|---|---|---|
| Z-score | 0,225 | 0,030 | 0,054 |
| IQR | 0,054 | 0,022 | 0,032 |
| Isolation Forest | 0,165 | 0,083 | 0,110 |
| EHDE | 0,103 | 0,286 | 0,151 |

Matriz de confusión del EHDE: TP 770, FP 6 721, TN 15 784, FN 1 925.

- **El EHDE original tenía muchos falsos positivos** (6 721 frente a 770 verdaderos positivos). Marcaba todas las lecturas de refrigeración, las variaciones legítimas y los cambios de régimen declarados.
- **Reproducción.** Al repetir 100–129 con las reglas originales, los cuatro métodos coinciden con la línea base (MATCH; `backend/resultados_reproduccion_100_129.json`).

### Correcciones y regla revisada

- **Factor de potencia persistente:** si más de la mitad de las lecturas con factor de potencia calculable (al menos `MIN_SAMPLES_BASELINE`) están por debajo del umbral, se informa como condición del equipo (`equipment_conditions`) y no clasifica cada lectura.
- **Eficiencia frente a su propia línea base:** una eficiencia por debajo de mediana − k·MAD/0,6745 de la eficiencia del equipo (k = umbral del Z robusto, 3,5) es indicador de posible ineficiencia.
- **Régimen declarado fuera de horario:** operar fuera del horario declarado con un régimen declarado distinto del de referencia es `operating_regime_change`, no posible ineficiencia.
- **Regla de evaluación revisada:** `operating_regime_change` es informativa y cuenta como negativa; la regla original la contaba como positiva. Solo `statistical_anomaly`, `physical_deviation` y `possible_inefficiency` son positivas.

Ningún parámetro se ajustó con ninguna semilla; las semillas de calibración 0–9 siguen sin usarse.

### Evaluación final (semillas 130–159)

Semillas no ejecutadas antes de las correcciones. 25 290 lecturas generadas, 25 200 evaluadas, cobertura 99,6 % (`backend/resultados_corregido.json`):

| Método | Precisión | Exhaustividad (recall) | F1 |
|---|---|---|---|
| Z-score | 0,223 | 0,030 | 0,053 |
| IQR | 0,053 | 0,022 | 0,031 |
| Isolation Forest | 0,167 | 0,083 | 0,111 |
| EHDE original, regla original | 0,105 | 0,292 | 0,154 |
| EHDE original, regla revisada | 0,108 | 0,292 | 0,158 |
| EHDE corregido, regla original | 0,562 | 0,928 | 0,700 |
| EHDE corregido, regla revisada | 0,623 | 0,928 | 0,745 |

EHDE corregido con la regla revisada: TP 2 516, FP 1 524, TN 20 966, FN 194.

| Efecto | Comparación | TP | FP | FN | F1 |
|---|---|---|---|---|---|
| Metodológico | EHDE original: regla revisada − original | 0 | −224 (−3,3 %) | 0 | +0,3 puntos (0,154 → 0,158) |
| Algorítmico, regla original | corregido − original | +1 726 | −4 770 (−70,9 %) | −1 726 | +54,6 puntos (0,154 → 0,700) |
| Algorítmico, regla revisada | corregido − original | +1 726 | −4 983 (−76,6 %) | −1 726 | +58,8 puntos (0,158 → 0,745) |
| Combinado | corregido + revisada − original + original | +1 726 | −5 207 (−77,4 %) | −1 726 (−89,9 %) | +59,1 puntos (0,154 → 0,745) |

El cambio de regla tiene un efecto mínimo; la mejora procede sobre todo de las correcciones del EHDE. No se afirma superioridad universal.

Limitaciones de este experimento:

- **Datos sintéticos de un único generador** del propio proyecto (`demo_generator.py`); no son mediciones. Sin validación con datos industriales reales.
- **Independencia parcial.** Las correcciones se diseñaron viendo los resultados de 100–129 y conociendo el generador: 130–159 son independientes de esos resultados, pero no del conocimiento de los escenarios.
- **Falsos positivos restantes.** Quedan 1 524, sobre todo estadísticos en series sin contexto.
- **Punto ciego de la regla revisada.** Un problema real que coincida con un régimen declarado no se mediría; los datos sintéticos no contienen ese caso.
- **Sensibilidad de la eficiencia.** Si la degradación cubre gran parte de la serie, la MAD crece y la mediana se desplaza; el inicio de una rampa gradual no se marca.
- **Recomendaciones.** El motor de recomendaciones no lee todavía `equipment_conditions`, así que el factor de potencia bajo persistente no genera la recomendación de compensación. Esa condición tampoco se puntúa en este experimento por lectura.
- **Regla de verdad fundamental elegida.** Qué cuenta como positivo es una decisión del protocolo (solo `excess_consumption`, `outlier` y `efficiency_loss`). Con otra regla, las métricas serían otras.
- **Tamaño de muestra.** 30 semillas por conjunto, pocos equipos y pocas lecturas positivas por semilla; no se calculan intervalos de confianza.

## 10. Explicabilidad determinista

- La misma entrada produce la misma salida. La única aleatoriedad es la semilla fija de Isolation Forest; no se usa el reloj, estado global ni IA generativa.
- Cada lectura incluye: puntuación normalizada, peso, peso efectivo y contribución de cada familia; método que la produjo; fundamento en texto (`basis`); reglas cumplidas; familias concordantes; motivos de rebaja de evidencia; banderas por método y desacuerdo.
- Los hallazgos se redactan con plantillas en español e inglés. Las causas se presentan como posibilidades e indican el dato que confirmaría cada hipótesis; las acciones son verificaciones. Las intervenciones eléctricas, frigoríficas o en sistemas a presión llevan aviso de personal cualificado.
- La salida es JSON estricto, sin NaN ni infinitos.

## 11. Qué no hace

- **No calcula una probabilidad de falla.** N, la puntuación fusionada, `agreeing_methods` y el nivel de evidencia no son probabilidades.
- **No confirma fallas ni causas.** `confirmed_fault` es siempre `false` y `demonstrated_causes` siempre `[]`, porque el análisis no recibe evidencia independiente. Toda clasificación distinta de `normal` es un patrón inusual que requiere revisión técnica.
- **No usa IA generativa.** Los textos salen de plantillas; la única técnica de aprendizaje automático es Isolation Forest.
- **No certifica el buen funcionamiento.** `normal` significa sin hallazgo con la evidencia disponible.

## 12. Limitaciones

- Los pesos de familia y los límites físicos son hipótesis sin calibrar.
- El comportamiento solo se ha probado con datos sintéticos; no hay validación con instalaciones reales. En la evaluación sintética 130–159 el EHDE corregido mantiene 1 524 falsos positivos, y sus correcciones se diseñaron conociendo el generador (sección 9).
- El análisis es univariado por equipo (potencia medida). Isolation Forest sobre una sola variable aporta poca información nueva respecto a los métodos estadísticos.
- La familia de contexto depende de lo que la persona usuaria declara; un contexto erróneo o incompleto cambia la clasificación (por ejemplo, entre `statistical_anomaly` y `operating_regime_change`).
- Z-score e IQR usan la propia serie como referencia: valores atípicos numerosos desplazan la media, la desviación y los cuartiles.
- Las tolerancias físicas son iguales para todos los tipos de equipo salvo que se configuren.
