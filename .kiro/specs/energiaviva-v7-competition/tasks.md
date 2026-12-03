# Implementation Plan: ENERGIAVIVA AI V7 — Kiroween 2026 (Frankenstein)

## Overview

Plan incremental para V7 organizado en tres carriles que avanzan en paralelo (ver `design.md` §Architecture):

- **Carril Backend** (secuencial): módulos y endpoints nuevos en `backend/`. Solo este carril edita `backend/app/main.py`, y nunca dos veces en la misma *wave*. Los esquemas nuevos van en módulos `schemas_*.py` propios; `backend/app/models/schemas.py` no se toca.
- **Carril Frontend** (secuencial): cada tarea depende del endpoint de backend que consume. Solo este carril edita los archivos calientes `page.tsx`, `Layout.tsx`, `lib/api.ts`, `lib/types.ts`, `lib/i18n.ts`, `lib/storage.ts`.
- **Carril Docs/Deploy** (paralelo): solo toca documentación y configuración.

**Prioridades:** P0 primero (reparación de integración, EHDE, análisis explicable, simulador, flujo demo end-to-end, pruebas críticas, preparación de despliegue, docs de submission). P1 después (optimizador, recomendaciones, dashboard avanzado, diseño premium, experimento comparativo, i18n completo). P2 al final sin bloquear a P0/P1 (exportaciones avanzadas, casos demo extra, animaciones extra).

**Reglas de ejecución para los agentes:**
- No se añaden dependencias nuevas (backend ni frontend). Las pruebas de propiedad usan `pytest.mark.parametrize` con `numpy.random.default_rng(seed)` y ≥ 100 iteraciones; no se usa Hypothesis.
- No se altera el comportamiento de funciones ni endpoints existentes; las 72 pruebas deben seguir aprobando.
- Los agentes escriben las pruebas pero NO las ejecutan. Toda verificación por ejecución la realiza la persona propietaria con los comandos indicados (`npm.cmd` y `backend\venv\Scripts\python.exe`).
- Antes de editar frontend, leer las guías aplicables en `node_modules/next/dist/docs/` (regla de `frontend/AGENTS.md`: Next.js 16 tiene cambios incompatibles).

## Tasks

- [x] 1. Fundaciones del backend (P0 · Carril Backend)
  - [x] 1.1 Módulo de unidades `units.py` y sus pruebas de propiedad
    - Crear `backend/app/services/units.py`: `normalize_power_to_w(value, unit)`, `to_kw(power_w)`, `ensure_finite(value, name)`.
    - Crear `backend/tests/test_units.py`.
    - **Property 1: Normalización de potencia coherente y reversible** (≥ 100 iteraciones con semilla). Comentario de etiqueta: `# Feature: energiaviva-v7-competition, Property 1`.
    - Criterios (estáticos): imports resueltos; `kW→W` multiplica por 1000; NaN/Inf → `ValueError`.
    - Criterio (manual, propietaria): `backend\venv\Scripts\python.exe -m pytest tests/test_units.py -q` sin fallos.
    - _Requirements: 3.4, 19.1_
  - [x] 1.2 Módulo estadístico `statistics.py` y sus pruebas de propiedad
    - Crear `backend/app/services/statistics.py`: `summarize`, `robust_zscores` (Z basado en MAD), `trend_slope`, `baseline`. Reutiliza `detect_zscore`/`detect_iqr` existentes sin modificarlos.
    - Crear `backend/tests/test_statistics.py` con la propiedad y casos de borde (serie vacía, < mínimo, NaN/Inf).
    - **Property 2: Estadísticos finitos y bien formados** (≥ 100 iteraciones). Etiqueta: `# Feature: energiaviva-v7-competition, Property 2`.
    - Criterios (estáticos): `MAD ≥ 0`; índices anómalos ⊆ `[0, n)`; datos insuficientes/no finitos devuelven indicador sin excepción.
    - Criterio (manual): `backend\venv\Scripts\python.exe -m pytest tests/test_statistics.py -q` sin fallos.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6_
  - [x] 1.3 CORS por entorno y límite de tamaño en `main.py`
    - Editar `backend/app/main.py`: leer `CORS_ORIGINS` (lista por comas) con valor por defecto `["http://localhost:3000"]`; `allow_credentials=True` solo con orígenes explícitos; nunca `"*"` con credenciales. Definir constante `MAX_READINGS`.
    - Criterios (estáticos): routers y endpoints existentes intactos; el middleware no combina `"*"` con credenciales.
    - Criterio (manual): `backend\venv\Scripts\python.exe -m pytest -q` sigue en 72 aprobadas; `backend\venv\Scripts\python.exe -m uvicorn app.main:app --reload` arranca.
    - _Requirements: 19.3, 19.4, 2.5_

- [x] 2. Contratos y librerías del frontend (P0 · Carril Frontend)
  - [x] 2.1 Corregir y extender `types.ts`
    - Editar `frontend/src/lib/types.ts`: `EnergyCalculationResponse` → `{result, formula_str, units}`; alinear `AnomalyDetectionResponse` a los campos reales del backend (sin `warning_code`); añadir `EhdeRequest/Finding/EhdeResult`, `ScenarioRequest/Result`, `OptimizeRequest/Result`, `Recommendation`, `DemoDataset`; extender `Installation` (`type?`, `tariff?`, `carbonFactor?`), `Equipment` (nominal), `EnergyReading` (`installationId?`, `dataSource`, campos físicos opcionales).
    - Leer guías en `node_modules/next/dist/docs/` antes de editar (AGENTS.md).
    - Criterios (estáticos): sin campos huérfanos; cada campo con unidad en JSDoc.
    - Criterio (manual): `npm.cmd exec tsc -- --noEmit` en `frontend/` sin errores.
    - _Requirements: 2.1, 2.2, 2.3, 3.5_
  - [x] 2.2 Almacenamiento demo-seguro y ajustes en `storage.ts`
    - Editar `frontend/src/lib/storage.ts`: separar claves de datos reales y demo (restablecer demo no borra datos reales); añadir ajustes de moneda y valores de ejemplo de tarifa/factor; manejar registros huérfanos al eliminar padre.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterios (estáticos): guard `typeof window`; claves `energiaviva_*` reales distintas de `energiaviva_demo_*`.
    - Criterio (manual): `npm.cmd exec tsc -- --noEmit` sin errores.
    - _Requirements: 16.5, 18.2, 3.6, 19.5_
  - [x] 2.3 Corregir `api.ts` y añadir clientes base + salud
    - Editar `frontend/src/lib/api.ts`: energía lee `result`; añadir `EhdeAPI`, `SimulationAPI`, `DemoAPI`; conservar `HealthAPI.check` para el indicador de conexión; manejo `APIError` para backend dormido.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterios (estáticos): firmas coinciden con los esquemas de `design.md`; sin dependencia de campos ausentes.
    - Criterio (manual): `npm.cmd exec tsc -- --noEmit` sin errores.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 14.5, 19.2_
  - [x] 2.4 Claves i18n base (navegación y comunes)
    - Editar `frontend/src/lib/i18n.ts`: añadir claves ES/EN de navegación nueva (discovery, simulation, optimizer, recommendations, reports) y estados comunes.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterios (estáticos): paridad de claves ES/EN.
    - Criterio (manual): `npm.cmd exec tsc -- --noEmit` sin errores.
    - _Requirements: 18.1_
  - [x] 2.5 Biblioteca de gráficos Recharts
    - Crear `frontend/src/components/charts/`: `ConsumptionChart.tsx`, `EquipmentBreakdown.tsx`, `AnomalyMarker.tsx`, `ScenarioComparison.tsx`, `AlgorithmComparison.tsx`, `BaselineRange.tsx` (solo archivos nuevos; sin editar archivos calientes).
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterios (estáticos): tooltips con unidades; datos simulados con estilo diferenciado; legibles en fondo oscuro.
    - Criterio (manual): `npm.cmd exec tsc -- --noEmit` y `npm.cmd run build` en `frontend/` sin errores.
    - _Requirements: 14.2, 14.4_

- [x] 3. Motor EHDE — backend (P0 · Carril Backend)
  - [x] 3.1 Módulo físico `physics.py` y pruebas de propiedad
    - Crear `backend/app/services/physics.py`: `assess_reading` (load ratio, factor de potencia/pérdidas Joule/eficiencia solo si existen las variables; superar nominal dentro del límite = advertencia, no falla). Usa `Calculation_Engine` existente.
    - Crear `backend/app/models/schemas_ehde.py` (contextos de equipo y análisis compartidos) y `backend/tests/test_physics.py`.
    - **Property 6: La física se calcula si y solo si están sus variables** y **Property 7: Superar la nominal dentro del límite no es falla** (≥ 100 iteraciones cada una). Etiquetas: `# Feature: energiaviva-v7-competition, Property 6` y `Property 7`.
    - Criterios (estáticos): magnitudes ausentes marcadas `not_computable`, nunca valores inventados.
    - Criterio (manual): `backend\venv\Scripts\python.exe -m pytest tests/test_physics.py -q` sin fallos.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6_
  - [x] 3.2 Módulo de contexto `context.py` y pruebas
    - Crear `backend/app/services/context.py`: `build_context`, `compare_regime` (cambio declarado ⇒ regime_change; sin contexto ⇒ ambigüedad en calidad de datos).
    - Crear `backend/tests/test_context.py` (ejemplos y bordes).
    - Criterios (estáticos): compara lecturas del mismo equipo por magnitud y régimen.
    - Criterio (manual): `backend\venv\Scripts\python.exe -m pytest tests/test_context.py -q` sin fallos.
    - _Requirements: 7.1, 7.2, 7.3, 7.4_
  - [x] 3.3 Módulo de fusión `fusion.py` y pruebas de propiedad
    - Crear `backend/app/services/fusion.py`: `normalize_score`, `assess_data_quality`, `fuse` (clasificación única; evidence_level; `insufficient_information`; sin falla confirmada sin evidencia independiente; `agreeing_methods` como recuento; pesos documentados como hipótesis).
    - Crear `backend/tests/test_fusion.py`.
    - **Property 5, 8, 9, 10, 11** (≥ 100 iteraciones cada una). Etiquetas `# Feature: energiaviva-v7-competition, Property 5/8/9/10/11`.
    - Criterios (estáticos): nunca combina puntuaciones crudas; `normalize_score ∈ [0,1]` y monótona.
    - Criterio (manual): `backend\venv\Scripts\python.exe -m pytest tests/test_fusion.py -q` sin fallos.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 5.5_
  - [x] 3.4 Orquestador `ehde.py` y pruebas de propiedad
    - Crear `backend/app/services/ehde.py`: `analyze` (calidad de datos → estadística → z/iqr/isolation_forest + comparación + desacuerdo → física → contexto → fusión → Finding con explicación completa, causas posibles vs demostradas, determinista).
    - Crear `backend/tests/test_ehde.py`.
    - **Property 3: Comparación de métodos y desacuerdo correctos** y **Property 4: Determinismo del análisis híbrido** (≥ 100 iteraciones). Etiquetas `# Feature: energiaviva-v7-competition, Property 3/4`.
    - Criterios (estáticos): Finding incluye los 13 campos de explicabilidad (Req 10.1); explicación determinista sin IA generativa.
    - Criterio (manual): `backend\venv\Scripts\python.exe -m pytest tests/test_ehde.py -q` sin fallos.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 9.2, 10.1, 10.2, 10.3_
  - [x] 3.5 Router EHDE y endpoint `POST /api/ehde/analyze`
    - Crear `backend/app/routers/ehde.py`; completar `backend/app/models/schemas_ehde.py`; registrar el router en `backend/app/main.py`; crear `backend/tests/test_ehde_api.py`.
    - Criterios (estáticos): validación de entrada con `max_items=MAX_READINGS`; routers existentes intactos; endpoint visible en `/docs`.
    - Criterio (manual): `backend\venv\Scripts\python.exe -m pytest tests/test_ehde_api.py -q` sin fallos; `POST /api/ehde/analyze` responde 200 con un payload de ejemplo.
    - _Requirements: 9.1, 9.3, 9.5_

- [x] 4. Simulador de escenarios — backend (P0 · Carril Backend)
  - [x] 4.1 Servicio `simulation.py`, esquemas y pruebas de propiedad
    - Crear `backend/app/services/simulation.py`: `compare_scenarios`, `apply_measures` (9 medidas; sin doble conteo; corrección de factor de potencia no reduce energía activa; sensibilidades; supuestos; `data_source="simulated"`).
    - Crear `backend/app/models/schemas_simulation.py` y `backend/tests/test_simulation.py`.
    - **Property 12, 13, 14** (≥ 100 iteraciones cada una). Etiquetas `# Feature: energiaviva-v7-competition, Property 12/13/14`.
    - Criterios (estáticos): `0 ≤ savings ≤ base`; alternativa==base ⇒ savings 0.
    - Criterio (manual): `backend\venv\Scripts\python.exe -m pytest tests/test_simulation.py -q` sin fallos.
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7_
  - [x] 4.2 Router de simulación y endpoints `POST /api/simulation/*`
    - Crear `backend/app/routers/simulation.py` (`/compare`, `/scenario`); registrar en `backend/app/main.py`; crear `backend/tests/test_simulation_api.py`.
    - Criterios (estáticos): respuesta siempre con `data_source="simulated"` y `assumptions`; routers existentes intactos.
    - Criterio (manual): `backend\venv\Scripts\python.exe -m pytest tests/test_simulation_api.py -q` sin fallos; endpoints en `/docs`.
    - _Requirements: 11.8_

- [x] 5. Generador demo — backend (P0 · Carril Backend)
  - [x] 5.1 `demo_generator.py`, esquemas y pruebas de propiedad
    - Crear `backend/app/services/demo_generator.py`: `generate_dataset(seed, profile)` (categorías requeridas, ≥ 1 caso industrial, ground-truth separado).
    - Crear `backend/app/models/schemas_demo.py` y `backend/tests/test_demo_generator.py`.
    - **Property 18: Generador demo determinista y completo** y **Property 19: Separación de la verdad fundamental** (≥ 100 iteraciones / semillas). Etiquetas `# Feature: energiaviva-v7-competition, Property 18/19`.
    - Criterios (estáticos): `ground_truth` en clave separada; lecturas sin etiqueta.
    - Criterio (manual): `backend\venv\Scripts\python.exe -m pytest tests/test_demo_generator.py -q` sin fallos.
    - _Requirements: 16.1, 16.2, 16.3_
  - [x] 5.2 Router demo y endpoint `GET /api/demo/dataset`
    - Crear `backend/app/routers/demo.py`; registrar en `backend/app/main.py`; crear `backend/tests/test_demo_api.py`.
    - Criterios (estáticos): parámetro `seed`; no devuelve resultados de detección precargados; routers existentes intactos.
    - Criterio (manual): `backend\venv\Scripts\python.exe -m pytest tests/test_demo_api.py -q` sin fallos; endpoint en `/docs`.
    - _Requirements: 16.1, 16.4_

- [x] 6. Integración end-to-end del frontend (P0 · Carril Frontend)
  - [x] 6.1 Reescribir `ReadingsPage.tsx` y conectarla
    - Reescribir `frontend/src/components/pages/ReadingsPage.tsx` (sin literales corruptos; usa `result` de energía; tarifa y factor como valor de ejemplo editable de la instalación/ajustes; normaliza W/kW; valida numéricos). Conectar en `frontend/src/app/page.tsx` y en el menú de `frontend/src/components/Layout.tsx`; añadir claves en `frontend/src/lib/i18n.ts`.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterios (estáticos): sin `colors.accent` inexistente; sin valores ficticios ocultos; cálculo vía backend.
    - Criterio (manual): `npm.cmd exec tsc -- --noEmit` y `npm.cmd run build` sin errores.
    - _Requirements: 1.5, 1.1, 1.3, 2.1, 3.3, 3.4, 3.7, 3.8_
  - [x] 6.2 `DiscoveryPage.tsx` (EHDE) y conexión
    - Crear `frontend/src/components/pages/DiscoveryPage.tsx`: selección de equipo; ejecutar métodos individuales y EHDE completo; visualización de explicabilidad con `AlgorithmComparison`. Conectar en `page.tsx`, `Layout.tsx`, `i18n.ts`.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterios (estáticos): muestra factores contribuyentes, evidencia, calidad de datos, causas posibles vs demostradas; etiqueta "requiere revisión técnica".
    - Criterio (manual): `npm.cmd run build` sin errores; con backend activo, `/discovery` ejecuta EHDE y muestra el Finding.
    - _Requirements: 5.2, 9.4, 10.4, 10.5_
  - [x] 6.3 `SimulationPage.tsx` y conexión
    - Crear `frontend/src/components/pages/SimulationPage.tsx`: escenario base vs alternativo con medidas combinables; usa `ScenarioComparison`; todo rotulado `SIMULADO`. Conectar en `page.tsx`, `Layout.tsx`, `i18n.ts`.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterios (estáticos): separa resultados proyectados de observados; lista de supuestos visible.
    - Criterio (manual): `npm.cmd run build` sin errores; con backend activo, `/simulation` devuelve comparación.
    - _Requirements: 11.1, 11.5, 11.6, 14.2_
  - [x] 6.4 Ampliar `DashboardPage.tsx` con gráficos e indicador de conexión
    - Editar `frontend/src/components/pages/DashboardPage.tsx`: KPIs (kWh total, potencia media/máx, costo, emisiones, por equipo/instalación, tendencias, anomalías, oportunidades, ahorro potencial, resultados EHDE, estado backend); usar gráficos de `components/charts`; indicador de conexión vía `HealthAPI`; distinguir procedencias; estados vacíos sin inventar valores.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterios (estáticos): estados vacíos no rellenan con datos ficticios; procedencias distinguidas visualmente.
    - Criterio (manual): `npm.cmd run build` sin errores.
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5_
  - [x] 6.5 Modo demo y recorrido guiado
    - Crear componentes de modo demo y recorrido guiado (explorar → analizar híbrido → entender → simular → comparar → visualizar impacto); cargar dataset desde `GET /api/demo/dataset`; etiquetar todo como sintético; no precargar detecciones. Conectar en `page.tsx`, `Layout.tsx`, `i18n.ts`; usar `storage.ts` demo-seguro.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterios (estáticos): restablecer demo no borra datos reales; sin resultados de detección precargados.
    - Criterio (manual): `npm.cmd run build` sin errores; con backend activo, el recorrido completa los 6 pasos.
    - _Requirements: 16.4, 16.5, 16.6, 23.1, 23.2, 23.3, 23.4, 23.5, 23.6_

- [x] 7. Checkpoint P0 — flujo end-to-end mínimo verificable
  - Asegurar que todas las pruebas pasan y preguntar a la persona usuaria si surgen dudas. Verificación manual consolidada: `backend\venv\Scripts\python.exe -m pytest -q` (72 + nuevas) y `npm.cmd run build` en `frontend/`; recorrer registrar→calcular→EHDE→simular→demo.
  - _Requirements: 23.1, 23.2, 23.3, 23.4, 23.6, 23.7_

- [x] 8. Optimizador (P1)
  - [x] 8.1 Servicio `optimization.py`, esquemas y pruebas de propiedad (Carril Backend)
    - Crear `backend/app/services/optimization.py`: `optimize(candidates, objective, constraints)` con NumPy/SciPy; escenarios conservador/equilibrado/máximo; `no_feasible_solution`; ranking explicable; nunca óptimo global.
    - Crear `backend/app/models/schemas_optimization.py` y `backend/tests/test_optimization.py`.
    - **Property 15: Factibilidad del optimizador** y **Property 16: Ranking monótono** (≥ 100 iteraciones). Etiquetas `# Feature: energiaviva-v7-competition, Property 15/16`.
    - Criterio (manual): `backend\venv\Scripts\python.exe -m pytest tests/test_optimization.py -q` sin fallos.
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7_
  - [x] 8.2 Router del optimizador y endpoint (Carril Backend)
    - Crear `backend/app/routers/optimization.py`; registrar en `backend/app/main.py`; crear `backend/tests/test_optimization_api.py`.
    - Criterio (manual): `backend\venv\Scripts\python.exe -m pytest tests/test_optimization_api.py -q` sin fallos; endpoint en `/docs`.
    - _Requirements: 12.8_
  - [x] 8.3 Cliente `OptimizationAPI` en `api.ts` (Carril Frontend)
    - Editar `frontend/src/lib/api.ts`: añadir `OptimizationAPI`.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterio (manual): `npm.cmd exec tsc -- --noEmit` sin errores.
    - _Requirements: 12.8_
  - [x] 8.4 `OptimizerPage.tsx` y conexión (Carril Frontend)
    - Crear `frontend/src/components/pages/OptimizerPage.tsx`: objetivo, límites, presupuesto; escenarios y ranking; estado `no_feasible_solution`. Conectar en `page.tsx`, `Layout.tsx`, `i18n.ts`.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterio (manual): `npm.cmd run build` sin errores; con backend activo, `/optimizer` devuelve ranking o `no_feasible_solution`.
    - _Requirements: 12.4, 12.5, 12.6, 12.7_

- [x] 9. Recomendaciones (P1)
  - [x] 9.1 Servicio `recommendations.py`, esquemas y prueba de propiedad (Carril Backend)
    - Crear `backend/app/services/recommendations.py`: `generate(findings, simulations, catalog)` (cada recomendación referencia un finding/simulación; clasificación por impactos/inversión/complejidad/evidencia/prioridad; catálogo de 8 dominios; aviso de personal cualificado; sin cambios físicos automáticos).
    - Crear `backend/app/models/schemas_recommendations.py` y `backend/tests/test_recommendations.py`.
    - **Property 17: Integridad y prioridad de las recomendaciones** (≥ 100 iteraciones). Etiqueta `# Feature: energiaviva-v7-competition, Property 17`.
    - Criterio (manual): `backend\venv\Scripts\python.exe -m pytest tests/test_recommendations.py -q` sin fallos.
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.6_
  - [x] 9.2 Router de recomendaciones y endpoint (Carril Backend)
    - Crear `backend/app/routers/recommendations.py`; registrar en `backend/app/main.py`; crear `backend/tests/test_recommendations_api.py`.
    - Criterio (manual): `backend\venv\Scripts\python.exe -m pytest tests/test_recommendations_api.py -q` sin fallos; endpoint en `/docs`.
    - _Requirements: 13.7_
  - [x] 9.3 Cliente `RecommendationAPI` en `api.ts` (Carril Frontend)
    - Editar `frontend/src/lib/api.ts`: añadir `RecommendationAPI`.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterio (manual): `npm.cmd exec tsc -- --noEmit` sin errores.
    - _Requirements: 13.7_
  - [x] 9.4 `RecommendationsPage.tsx` y conexión (Carril Frontend)
    - Crear `frontend/src/components/pages/RecommendationsPage.tsx`: lista priorizada con impactos, inversión, evidencia y aviso de personal cualificado para intervenciones peligrosas. Conectar en `page.tsx`, `Layout.tsx`, `i18n.ts`.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterio (manual): `npm.cmd run build` sin errores; con backend activo, `/recommendations` lista recomendaciones.
    - _Requirements: 13.2, 13.4, 13.5, 23.5_

- [x] 10. Diseño premium (P1 · Carril Frontend)
  - [x] 10.1 Set de iconos SVG propios
    - Crear `frontend/src/components/icons/Icon.tsx` con iconos SVG propios (sin librerías nuevas) para navegación y acciones.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterio (manual): `npm.cmd exec tsc -- --noEmit` sin errores.
    - _Requirements: 15.2_
  - [x] 10.2 Efectos propios y `prefers-reduced-motion`
    - Crear `frontend/src/components/effects/`: `Aurora`, `SpotlightCard`, `ElectricBorder`, `AnimatedList`, `CountUp`, `BlurText`, `Glass` con CSS/TSX propios (sin copiar React Bits). Editar `frontend/src/app/globals.css` para respetar `prefers-reduced-motion: reduce`.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterio (manual): `npm.cmd run build` sin errores.
    - _Requirements: 15.3, 15.4_
  - [x] 10.3 Pase premium en `Layout.tsx`
    - Editar `frontend/src/components/Layout.tsx`: reemplazar emojis por iconos SVG; aplicar tema oscuro profundo con esmeralda/petróleo; estados de carga/error/vacío coherentes; responsive 375–2560px.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterio (manual): `npm.cmd run build` sin errores.
    - _Requirements: 15.1, 15.2, 15.5_

- [x] 11. Reportes y exportación (P1 · Carril Frontend)
  - [x] 11.1 Utilidades de reporte `report.ts`
    - Crear `frontend/src/lib/report.ts`: exportación CSV e impresión vía `window.print()` (sin dependencias).
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterio (manual): `npm.cmd exec tsc -- --noEmit` sin errores.
    - _Requirements: 18.3, 18.4_
  - [x] 11.2 `ReportsPage.tsx` y conexión
    - Crear `frontend/src/components/pages/ReportsPage.tsx`: informe imprimible con resumen ejecutivo, resultados de simulación, recomendaciones, supuestos y limitaciones; distinguir reales/sintéticos/proyecciones; botón de exportar CSV. Conectar en `page.tsx`, `Layout.tsx`, `i18n.ts`.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterio (manual): `npm.cmd run build` sin errores; el diálogo de impresión del navegador genera el informe.
    - _Requirements: 18.4, 18.5, 23.6_

- [x] 12. Validación comparativa (P1 · Carril Backend)
  - [x] 12.1 Experimento `compare_detectors.py` y prueba de métricas
    - Crear `backend/experiments/compare_detectors.py` (semillas de calibración separadas de evaluación; TP/FP/TN/FN, precisión, recall, F1 por método; incluye anomalías estadísticas que no son problemas físicos; sin afirmar superioridad; sin citas inventadas). Crear `backend/tests/test_experiment.py`.
    - **Property 20: Métricas de evaluación bien definidas** (≥ 100 iteraciones). Etiqueta `# Feature: energiaviva-v7-competition, Property 20`.
    - Criterio (manual): `backend\venv\Scripts\python.exe -m pytest tests/test_experiment.py -q` sin fallos; `backend\venv\Scripts\python.exe experiments\compare_detectors.py` imprime la tabla.
    - _Requirements: 17.2, 17.3, 17.4, 17.5, 17.6, 17.7_

- [x] 13. Preparación de despliegue — configuración (P0 · Carril Docs/Deploy)
  - [x] 13.1 Archivos `.env.example` y revisión de `.gitignore`
    - Crear `frontend/.env.example` (`NEXT_PUBLIC_API_URL`) y `backend/.env.example` (`CORS_ORIGINS`, `PYTHON_VERSION`). Verificar que `.gitignore` excluye `node_modules`, venvs, cachés, `.env` privados, `Kiro/` e `INFORME_TECNICO*.md`, y documentar que los archivos ya versionados requieren un paso manual de git.
    - Criterios (estáticos): `.kiro/` permanece incluido; sin credenciales.
    - _Requirements: 20.1, 20.3, 20.4, 19.6_
  - [x] 13.2 `render.yaml`, `.python-version` y versiones fijadas
    - Crear `render.yaml` (servicio web Python, `rootDir: backend`, build `pip install -r requirements.txt`, start `uvicorn app.main:app --host 0.0.0.0 --port $PORT`, `CORS_ORIGINS` por entorno) y `backend/.python-version` (`3.14.10`). Editar `frontend/package.json` para fijar `engines.node`. Documentar Root Directory `frontend` en Vercel.
    - Criterios (estáticos): versiones verificadas por búsqueda web (Python 3.14.10 en Render; Node 22/24/26 en Vercel; Next.js 16 requiere Node ≥ 20.9); sin URLs inventadas.
    - _Requirements: 20.1, 20.2, 20.6_
  - [x] 13.3 Nota de seguridad y plan de remediación de auditoría
    - Crear `docs/SECURITY_NOTES.md`: plan para la vulnerabilidad moderada de dependencias (comandos seguros para la persona propietaria; sin `npm audit fix --force`), checklist de validación de entradas, CORS y límites de tamaño.
    - Criterios (estáticos): no ejecuta comandos; solo documenta.
    - _Requirements: 19.7, 20.1_

- [x] 14. Internacionalización completa (P1 · Carril Frontend)
  - [x] 14.1 Pase de paridad i18n de todas las funciones
    - Editar `frontend/src/lib/i18n.ts`: completar y verificar paridad ES/EN de todas las claves de EHDE, simulación, optimizador, recomendaciones, reportes y demo; unidades visibles; moneda configurable.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterios (estáticos): toda clave usada existe en ES y EN.
    - Criterio (manual): `npm.cmd run build` sin errores.
    - _Requirements: 18.1, 18.2_

- [x] 15. Extras (P2 — no bloquean P0/P1)
  - [x] 15.1 Exportaciones avanzadas (Carril Frontend)
    - Crear `frontend/src/lib/report_advanced.ts` (CSV por secciones, exportación de hallazgos y escenarios) y conectar un botón en `ReportsPage.tsx`.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterio (manual): `npm.cmd run build` sin errores.
    - _Requirements: 18.3_
  - [x] 15.2 Casos demo adicionales (Carril Backend)
    - Editar `backend/app/services/demo_generator.py`: añadir perfiles adicionales (p. ej. bomba, refrigeración) sin romper el perfil base; ampliar `backend/tests/test_demo_generator.py`.
    - Criterio (manual): `backend\venv\Scripts\python.exe -m pytest tests/test_demo_generator.py -q` sin fallos.
    - _Requirements: 16.1, 16.2_
  - [x] 15.3 Animaciones adicionales (Carril Frontend)
    - Crear efectos adicionales en `frontend/src/components/effects/` (archivos nuevos), respetando `prefers-reduced-motion`.
    - Leer guías en `node_modules/next/dist/docs/` (AGENTS.md).
    - Criterio (manual): `npm.cmd run build` sin errores.
    - _Requirements: 15.3, 15.4_

- [x] 16. Checkpoint P1/P2 — funciones completas
  - Asegurar que todas las pruebas pasan y preguntar a la persona usuaria si surgen dudas. Verificación manual: `backend\venv\Scripts\python.exe -m pytest -q` y `npm.cmd run build`.
  - _Requirements: 23.7_

- [x] 17. Cierre: QA, documentación, submission e informe final
  - [x] 17.1 Pase de QA estático en todo el repositorio
    - Revisar y corregir contratos frontend–backend, imports, claves i18n y diagnósticos del IDE en `backend/` y `frontend/`.
    - Criterio (manual): `npm.cmd exec tsc -- --noEmit`, `npm.cmd run lint`, `npm.cmd run build` en `frontend/` y `backend\venv\Scripts\python.exe -m pytest -q` sin errores.
    - _Requirements: 22.1_
  - [x] 17.2 README en inglés, documentación en español, método EHDE y licencia
    - Crear `README.md` (inglés), `docs/README.es.md` (español), `docs/EHDE_METHOD.md` (fundamento matemático y limitaciones) y `LICENSE` (borrador MIT pendiente de aprobación).
    - Criterios (estáticos): instrucciones de instalación reproducibles; sin URLs de despliegue inventadas; sin citas/DOIs inventados.
    - _Requirements: 20.1, 20.5, 17.7_
  - [x] 17.3 Carpeta `submission/`
    - Crear `submission/` con descripción EN y ES, problema, solución, innovación, arquitectura, explicación de la categoría Frankenstein, uso real de Kiro (specs y ejecución por sub-agentes), fundamento matemático, limitaciones, impacto potencial, guion de video (< 3 min), guía de capturas y checklist de Devpost.
    - Criterios (estáticos): sin clientes, usuarios, resultados, premios, ahorros ni métricas inventados.
    - _Requirements: 21.1, 21.2, 21.3, 21.4_
  - [x] 17.4 Sincronizar los specs de nivel raíz con el estado real
    - Editar `.kiro/specs/requirements.md`, `.kiro/specs/design.md`, `.kiro/specs/tasks.md` para reflejar el estado real tras V7 (sin tocar el nuevo spec `energiaviva-v7-competition/`).
    - Criterios (estáticos): coherencia con el código realmente implementado.
    - _Requirements: 22.2_
  - [x] 17.5 Escribir `INFORME_TECNICO_V7.md` (última tarea)
    - Crear `INFORME_TECNICO_V7.md` en la raíz: funciones implementadas, archivos creados/modificados, estado de cada criterio de completitud, resultados verificados, pruebas no ejecutadas, limitaciones, bloqueos reales, dependencias pendientes, comandos exactos de validación, pasos de publicación pendientes y checklist final de Kiroween, con un único bloque consolidado de verificación manual.
    - Criterios (estáticos): sin porcentaje de avance sin criterios que lo justifiquen; distingue implementación, revisión estática y verificación por ejecución.
    - _Requirements: 22.3, 22.4, 22.5_

## Notes

- Cada tarea referencia los requisitos (sub-cláusulas) que cubre, para trazabilidad.
- Todas las tareas de prueba son obligatorias; no hay tareas opcionales. Los agentes escriben las pruebas; la persona propietaria las ejecuta con los comandos indicados.
- Las pruebas de propiedad implementan cada propiedad de `design.md` con un único test de ≥ 100 iteraciones y semilla fija, etiquetado `# Feature: energiaviva-v7-competition, Property N`.
- Concurrencia: dentro de una *wave*, las tareas de distintos carriles editan archivos disjuntos; los archivos calientes (`main.py`, `page.tsx`, `Layout.tsx`, `api.ts`, `types.ts`, `i18n.ts`, `storage.ts`, `demo_generator.py`, `globals.css`) nunca se editan por dos tareas en la misma *wave*.
- P2 (tareas 15.x) no es dependencia de ninguna tarea P0/P1; solo precede al cierre.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "13.1"] },
    { "id": 1, "tasks": ["1.2", "2.2", "13.2"] },
    { "id": 2, "tasks": ["1.3", "2.3", "13.3"] },
    { "id": 3, "tasks": ["3.1", "2.4"] },
    { "id": 4, "tasks": ["3.2", "2.5"] },
    { "id": 5, "tasks": ["3.3", "6.1"] },
    { "id": 6, "tasks": ["3.4", "10.1"] },
    { "id": 7, "tasks": ["3.5", "10.2"] },
    { "id": 8, "tasks": ["4.1", "11.1"] },
    { "id": 9, "tasks": ["4.2", "6.2"] },
    { "id": 10, "tasks": ["5.1", "6.3"] },
    { "id": 11, "tasks": ["5.2", "6.4"] },
    { "id": 12, "tasks": ["8.1", "6.5"] },
    { "id": 13, "tasks": ["7"] },
    { "id": 14, "tasks": ["8.2", "10.3"] },
    { "id": 15, "tasks": ["9.1", "8.3"] },
    { "id": 16, "tasks": ["9.2", "8.4"] },
    { "id": 17, "tasks": ["12.1", "9.3"] },
    { "id": 18, "tasks": ["15.2", "9.4"] },
    { "id": 19, "tasks": ["11.2"] },
    { "id": 20, "tasks": ["14.1"] },
    { "id": 21, "tasks": ["15.1"] },
    { "id": 22, "tasks": ["15.3"] },
    { "id": 23, "tasks": ["16"] },
    { "id": 24, "tasks": ["17.1"] },
    { "id": 25, "tasks": ["17.2"] },
    { "id": 26, "tasks": ["17.3"] },
    { "id": 27, "tasks": ["17.4"] },
    { "id": 28, "tasks": ["17.5"] }
  ]
}
```
