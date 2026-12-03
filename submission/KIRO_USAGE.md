# How Kiro was used / Cómo se usó Kiro

This document lists only what can be checked in the repository. Every item points to a file under `.kiro/specs/` or to code and tests that the specs reference.

Este documento solo enumera lo que puede comprobarse en el repositorio. Cada punto remite a un archivo de `.kiro/specs/` o al código y las pruebas que esos specs referencian.

---

## English

### 1. Spec-driven development

The repository keeps two specs in `.kiro/specs/`:

| Spec | Files | Role |
|------|-------|------|
| Root spec | `.kiro/specs/requirements.md`, `design.md`, `tasks.md` | Original platform spec (calculation engine, anomaly detection, phases). Being synchronized with the V7 state by task 17.4. |
| V7 competition spec | `.kiro/specs/energiaviva-v7-competition/requirements.md`, `design.md`, `tasks.md` | The Kiroween 2026 version: EHDE, simulator, optimizer, recommendations, demo mode, design, i18n, deployment prep and this submission folder. |

The V7 spec follows a requirements → design → tasks flow:

- **`requirements.md`** has 23 requirements written as user stories with numbered acceptance criteria in EARS style ("WHEN … THE Backend SHALL …", "IF … THEN …", "WHERE …"), plus a glossary of system components.
- **`design.md`** has the architecture (Mermaid diagrams of the two layers, the EHDE pipeline and the execution lanes), module interfaces, data models and **20 correctness properties**, each with a "Validates: Requirements x.y" line.
- **`tasks.md`** has the implementation plan. Each task lists the files it touches, static criteria, the manual command the owner runs, and the requirement clauses it covers. At the end there is a **task dependency graph** in JSON, grouped into waves (ids 0 to 28).

### 2. Task execution with sub-agents in parallel lanes

`tasks.md` and `design.md` (§Architecture, "Carriles de ejecución") define three lanes:

- **Backend lane** (sequential): new services, schemas and routers in `backend/`. Only this lane edits `backend/app/main.py`, never twice in one wave.
- **Frontend lane** (sequential): pages and libraries in `frontend/`. Each task is scheduled after the wave that creates the endpoint it consumes. Only this lane edits the "hot" files (`page.tsx`, `Layout.tsx`, `lib/api.ts`, `lib/types.ts`, `lib/i18n.ts`, `lib/storage.ts`).
- **Docs/Deploy lane** (parallel): documentation and configuration only.

Within a wave, tasks from different lanes edit disjoint files, so sub-agents could run them in parallel (for example wave 0 runs 1.1 backend units, 2.1 frontend types and 13.1 deployment env files). Tasks were executed one at a time per sub-agent, with the task status tracked in `tasks.md` checkboxes.

### 3. Property tests derived from the design

Each of the 20 correctness properties in `design.md` maps to a test in `backend/tests/`, tagged with a comment `# Feature: energiaviva-v7-competition, Property N`. Examples:

- Property 8 (score normalization in [0, 1] and monotonic) → `backend/tests/test_fusion.py`
- Property 12 (simulator savings bounds, no double counting) → `backend/tests/test_simulation.py`
- Property 15 (optimizer feasibility) → `backend/tests/test_optimization.py`
- Property 19 (ground truth kept apart) → `backend/tests/test_demo_generator.py`

The spec forbids new dependencies, so property tests use `pytest.mark.parametrize` with `numpy.random.default_rng(seed)` and at least 100 iterations instead of Hypothesis.

### 4. Checkpoints with owner verification

The plan puts the execution of tests and builds in the owner's hands: agents write tests but do not run them. Two checkpoint tasks (7 "Checkpoint P0" and 16 "Checkpoint P1/P2") consolidate the manual verification. According to the owner:

- Backend: `pytest` → **2 628 tests passed**, 0 failed, 1 warning.
- Frontend: `tsc --noEmit`, ESLint and `next build` → **succeeded**.
- Comparative experiment (synthetic data, evaluation seeds 100–129) → **run**. Baseline F1: Z-score 0.054, IQR 0.032, Isolation Forest 0.110, EHDE 0.151; the EHDE has many false positives (6 721 FP vs. 770 TP). No method is claimed to be superior. Limits: generated data, a chosen ground-truth rule and a small sample. Full table: `docs/EHDE_METHOD.md` §9.
- Reproduction of 100–129 with the original rules → **MATCH** for all four methods.
- Final evaluation on seeds 130–159 after the EHDE corrections → F1 0.154 (original EHDE, original rule), 0.158 (revised rule only), 0.700 (corrections only), 0.745 (both; FP 1 524). Synthetic data from one generator; the corrections were designed knowing it; no validation with real industrial data.

Still pending: [PENDIENTE: recorrido end-to-end en navegador por la propietaria].

### 5. What this document does not claim

It does not describe Kiro features that leave no trace in this repository. There are no Kiro hooks or steering files under `.kiro/` at the time of writing.

---

## Español

### 1. Desarrollo guiado por specs

El repositorio conserva dos specs en `.kiro/specs/`:

| Spec | Archivos | Papel |
|------|----------|-------|
| Spec raíz | `.kiro/specs/requirements.md`, `design.md`, `tasks.md` | Spec original de la plataforma (motor de cálculo, detección de anomalías, fases). La tarea 17.4 lo sincroniza con el estado de V7. |
| Spec de competencia V7 | `.kiro/specs/energiaviva-v7-competition/requirements.md`, `design.md`, `tasks.md` | La versión Kiroween 2026: EHDE, simulador, optimizador, recomendaciones, modo demo, diseño, i18n, preparación de despliegue y esta carpeta de presentación. |

El spec V7 sigue el flujo requisitos → diseño → tareas:

- **`requirements.md`** tiene 23 requisitos redactados como historias de usuario con criterios de aceptación numerados en estilo EARS ("WHEN … THE Backend SHALL …", "IF … THEN …", "WHERE …") y un glosario de componentes.
- **`design.md`** tiene la arquitectura (diagramas Mermaid de las dos capas, del pipeline del EHDE y de los carriles de ejecución), interfaces de módulos, modelos de datos y **20 propiedades de corrección**, cada una con su línea "Validates: Requirements x.y".
- **`tasks.md`** tiene el plan de implementación. Cada tarea indica los archivos que toca, criterios estáticos, el comando manual que ejecuta la propietaria y las cláusulas de requisitos que cubre. Al final hay un **grafo de dependencias** en JSON agrupado en olas (ids 0 a 28).

### 2. Ejecución por tareas con sub-agentes en carriles paralelos

`tasks.md` y `design.md` (§Architecture, "Carriles de ejecución") definen tres carriles:

- **Carril backend** (secuencial): servicios, esquemas y routers nuevos en `backend/`. Solo este carril edita `backend/app/main.py`, nunca dos veces en la misma ola.
- **Carril frontend** (secuencial): páginas y librerías en `frontend/`. Cada tarea se agenda después de la ola que crea el endpoint que consume. Solo este carril edita los archivos "calientes" (`page.tsx`, `Layout.tsx`, `lib/api.ts`, `lib/types.ts`, `lib/i18n.ts`, `lib/storage.ts`).
- **Carril docs/despliegue** (paralelo): solo documentación y configuración.

Dentro de una ola, las tareas de carriles distintos editan archivos disjuntos, así que los sub-agentes pueden ejecutarlas en paralelo (por ejemplo, la ola 0 ejecuta 1.1 unidades del backend, 2.1 tipos del frontend y 13.1 archivos de entorno). Cada sub-agente ejecutó una tarea a la vez y el estado se registra con las casillas de `tasks.md`.

### 3. Pruebas de propiedad derivadas del diseño

Cada una de las 20 propiedades de corrección de `design.md` corresponde a una prueba en `backend/tests/`, etiquetada con el comentario `# Feature: energiaviva-v7-competition, Property N`. Ejemplos:

- Propiedad 8 (normalización en [0, 1] y monótona) → `backend/tests/test_fusion.py`
- Propiedad 12 (cotas de ahorro del simulador, sin doble conteo) → `backend/tests/test_simulation.py`
- Propiedad 15 (factibilidad del optimizador) → `backend/tests/test_optimization.py`
- Propiedad 19 (verdad fundamental separada) → `backend/tests/test_demo_generator.py`

El spec prohíbe dependencias nuevas, por lo que las pruebas de propiedad usan `pytest.mark.parametrize` con `numpy.random.default_rng(seed)` y al menos 100 iteraciones en lugar de Hypothesis.

### 4. Checkpoints con verificación de la propietaria

El plan deja la ejecución de pruebas y compilaciones en manos de la propietaria: los agentes escriben las pruebas pero no las ejecutan. Dos tareas de checkpoint (7 "Checkpoint P0" y 16 "Checkpoint P1/P2") consolidan la verificación manual. Según la propietaria:

- Backend: `pytest` → **2 628 pruebas aprobadas**, 0 fallidas, 1 advertencia.
- Frontend: `tsc --noEmit`, ESLint y `next build` → **correctos**.
- Experimento comparativo (datos sintéticos, semillas de evaluación 100–129) → **ejecutado**. F1 de la línea base: Z-score 0,054, IQR 0,032, Isolation Forest 0,110, EHDE 0,151; el EHDE tiene muchos falsos positivos (6 721 FP frente a 770 TP). No se afirma que ningún método sea superior. Límites: datos generados, regla de verdad fundamental elegida y muestra pequeña. Tabla completa: `docs/EHDE_METHOD.md` §9.
- Reproducción de 100–129 con las reglas originales → **MATCH** en los cuatro métodos.
- Evaluación final sobre las semillas 130–159 tras las correcciones del EHDE → F1 0,154 (EHDE original, regla original), 0,158 (solo regla revisada), 0,700 (solo correcciones), 0,745 (ambas; FP 1 524). Datos sintéticos de un único generador; las correcciones se diseñaron conociéndolo; sin validación con datos industriales reales.

Pendiente: [PENDIENTE: recorrido end-to-end en navegador por la propietaria].

### 5. Lo que este documento no afirma

No describe funciones de Kiro que no dejen rastro en este repositorio. En el momento de redactarlo no hay hooks ni archivos de steering en `.kiro/`.
