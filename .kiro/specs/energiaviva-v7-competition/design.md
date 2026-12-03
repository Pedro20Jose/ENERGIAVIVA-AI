# Design Document

## Overview

Este diseño describe cómo implementar ENERGIAVIVA AI **V7** sobre la base existente sin romperla. La pieza central es el **EHDE** (*ENERGIAVIVA Hybrid Energy Discovery Engine*): un motor híbrido que, fiel a la categoría *Frankenstein*, cose cinco órganos distintos (estadística robusta, aprendizaje no supervisado, razonamiento físico, contexto operativo y una capa de fusión explicable) en un único organismo que produce hallazgos trazables.

El diseño respeta tres invariantes:

1. **No romper lo verificado.** Las funciones y endpoints existentes (`Calculation_Engine`, `Anomaly_Detector`, `POST /api/calculations/*`, `POST /api/anomalies/detect`) no cambian de comportamiento; las 72 pruebas siguen aprobando. Todo lo nuevo se añade en módulos y archivos nuevos.
2. **Sin dependencias nuevas.** Backend: solo numpy, scipy, scikit-learn, pandas, FastAPI, Pydantic (ya presentes). Frontend: solo las ya instaladas (Next 16, React 19, Recharts, date-fns, uuid). Las pruebas de propiedad se escriben con `pytest.mark.parametrize` y generación aleatoria con semilla fija (no Hypothesis).
3. **Trabajo en carriles (lanes) concurrentes seguros.** Un carril de backend secuencial, un carril de frontend secuencial (cada tarea de frontend depende del endpoint de backend que consume) y un carril de documentación/despliegue que solo toca archivos de documentación y configuración. Dos tareas que puedan correr a la vez nunca editan el mismo archivo.

### Hallazgos de investigación que informan el diseño

- **Next.js 16 requiere Node ≥ 20.9.** El host tiene Node 26.13.1, compatible. Vercel ofrece hoy Node 26.x (por defecto), 24.x y 22.x; cualquiera sirve, y se fija con `engines.node` en `package.json`. Fuente: [Vercel — Supported Node.js versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions), [Next.js 16 upgrade](https://nextjs.org/docs/app/guides/upgrading). *Contenido reformulado para cumplir las restricciones de licencia.*
- **Render** usa hoy Python 3.14.10 por defecto (mínimo soportado 3.7.3) y permite fijar la versión con un archivo `.python-version` o la variable `PYTHON_VERSION`; coincide con el entorno local y con el wheel nativo de scikit-learn 1.9.1 (cp314). Fuente: [Render — Setting Your Python Version](https://render.com/docs/python-version). *Contenido reformulado.*
- **Render free** suspende un servicio web tras 15 minutos sin tráfico y lo reactiva en ~1 minuto en la siguiente petición. El indicador de conexión del frontend debe tolerar ese arranque en frío. Fuente: [Render — Your First Deploy](https://render.com/docs/your-first-deploy). *Contenido reformulado.*
- **Variables `NEXT_PUBLIC_`** se incrustan en el bundle en tiempo de `next build`; por eso `NEXT_PUBLIC_API_URL` debe fijarse antes de compilar en Vercel. Fuente: guía local `node_modules/next/dist/docs/01-app/02-guides/environment-variables.md`.
- **Despliegue monorepo:** en Vercel el *Root Directory* del proyecto se fija a `frontend`; en Render se usa `rootDir: backend` en `render.yaml`. Fuentes: [Vercel — Monorepos](https://vercel.com/docs/monorepos), [Render — Blueprint spec](https://render.com/docs/blueprint-spec). *Contenido reformulado.*

## Architecture

### Vista de dos capas

```mermaid
flowchart TB
    subgraph FE["Frontend — Next.js 16 (frontend/)"]
        Pages["Pages: Dashboard · Installations · Equipment · Readings · Discovery(EHDE) · Simulation · Optimizer · Recommendations · Reports"]
        Client["API_Client (lib/api.ts) + Storage_Layer (lib/storage.ts) + i18n + Report_Module"]
    end
    subgraph BE["Backend — FastAPI (backend/)"]
        Calc["Calculation_Engine (existente)"]
        Anom["Anomaly_Detector (existente)"]
        Stats["Statistics_Module (nuevo)"]
        Phys["Physics_Module (nuevo)"]
        Ctx["Context_Module (nuevo)"]
        Fus["Fusion_Module (nuevo)"]
        EHDE["EHDE orquestador (nuevo)"]
        Sim["Simulator (nuevo)"]
        Opt["Optimizer (nuevo)"]
        Rec["Recommendation_Engine (nuevo)"]
        Demo["Demo_Generator (nuevo)"]
    end
    Pages --> Client
    Client -- "HTTP/JSON" --> BE
    EHDE --> Stats
    EHDE --> Anom
    EHDE --> Phys
    EHDE --> Ctx
    EHDE --> Fus
    Phys --> Calc
    Sim --> Calc
    Rec --> EHDE
    Rec --> Sim
    FE -. "localStorage (Fase 1)" .-> FE
```

### Pipeline del EHDE

```mermaid
flowchart LR
    IN["Readings + Equipment + Context"] --> DQ["Data_Quality assessment"]
    DQ --> S1["Statistics_Module: median, std, MAD, robust-z, trend, baseline"]
    DQ --> S2["Anomaly_Detector: z-score, IQR, Isolation Forest"]
    DQ --> S3["Physics_Module: load ratio, PF, Joule, efficiency (solo si hay variables)"]
    DQ --> S4["Context_Module: regime, declared changes"]
    S1 --> NORM["Fusion_Module: normalización a [0,1]"]
    S2 --> NORM
    S3 --> NORM
    S4 --> NORM
    NORM --> FUSE["Fusión con pesos (hipótesis) + evidencia"]
    FUSE --> CLASS{"Classification"}
    CLASS --> OUT["Finding: clasificación + evidence_level + explicación + trazabilidad"]
    DQ -- "insuficiente" --> INSUF["insufficient_information"]
```

### Carriles de ejecución (concurrencia)

```mermaid
flowchart TB
    subgraph L1["Carril Backend (secuencial)"]
        direction TB
        b1["units + statistics"] --> b2["CORS env"] --> b3["physics + context + fusion"] --> b4["EHDE + router"] --> b5["simulation"] --> b6["demo_generator"] --> b7["optimizer"] --> b8["recommendations"] --> b9["experimento comparativo"]
    end
    subgraph L2["Carril Frontend (secuencial; depende de endpoints)"]
        direction TB
        f1["lib: types/storage"] --> f2["api + i18n"] --> f3["icons + effects + globals"] --> f4["Layout + page routing"] --> f5["ReadingsPage"] --> f6["DiscoveryPage (EHDE)"] --> f7["Simulation + charts"] --> f8["Dashboard"] --> f9["Optimizer + Recommendations"] --> f10["Reports + demo UI"]
    end
    subgraph L3["Carril Docs/Deploy (solo docs y config)"]
        direction TB
        d1[".env.example + render.yaml + engines"] --> d2["QA → README/ES/EHDE/LICENSE"] --> d3["submission/"] --> d4["root spec update → INFORME_TECNICO_V7"]
    end
```

Los tres carriles avanzan en paralelo. La única sincronización fuerte es que una tarea de frontend que consume un endpoint se agenda en una *wave* posterior a la que crea ese endpoint, y que las tareas de cierre (QA, docs narrativas, submission, informe) van al final. El grafo de dependencias en `tasks.md` codifica estas *waves*.

### Archivos calientes y cómo se protegen

Los archivos que varias funciones tocarían (`backend/app/main.py`, `backend/app/models/schemas.py`, `frontend/src/app/page.tsx`, `frontend/src/components/Layout.tsx`, `frontend/src/lib/api.ts`, `frontend/src/lib/types.ts`, `frontend/src/lib/i18n.ts`, `frontend/src/lib/storage.ts`) se protegen así:

- **`schemas.py` no se modifica.** Cada función nueva define sus esquemas Pydantic en un módulo propio (`schemas_ehde.py`, `schemas_simulation.py`, etc.).
- **`main.py` solo lo edita el carril backend**, siempre en *waves* distintas (una por registro de router), nunca en paralelo consigo mismo.
- Los archivos calientes de frontend (`page.tsx`, `Layout.tsx`, `api.ts`, `types.ts`, `i18n.ts`, `storage.ts`) solo los edita el carril frontend, una tarea por *wave*.

## Components and Interfaces

### Backend — módulos de servicio nuevos

Todos son funciones puras (sin estado) salvo donde se indique, para favorecer las pruebas de propiedad.

**`backend/app/services/units.py`** (Req 3.4, 19.1)
```python
def normalize_power_to_w(value: float, unit: str) -> float
    # unit ∈ {"W","kW"}; kW→W multiplica por 1000; valida finito y >= 0
def to_kw(power_w: float) -> float
def ensure_finite(value: float, name: str) -> float  # lanza ValueError si NaN/Inf
```

**`backend/app/services/statistics.py`** (Req 4)
```python
def summarize(readings: list[float]) -> dict        # mean, median, std, mad, n
def robust_zscores(readings: list[float]) -> list[float]  # 0.6745*(x-median)/MAD
def trend_slope(readings: list[float]) -> float     # pendiente OLS sobre índice
def baseline(readings: list[float]) -> dict         # center, spread, expected_low/high
# Reutiliza detect_zscore / detect_iqr del Anomaly_Detector existente.
```
Umbrales mínimos de muestras configurables (constantes del módulo). Valores no finitos → indicador de datos inválidos, sin cálculo.

**`backend/app/services/physics.py`** (Req 6)
```python
def assess_reading(reading: dict, equipment: dict, limits: dict) -> dict
    # load_ratio = measured_power_w / nominal_power_w
    # over_nominal = measured > nominal; within_limit = measured <= nominal*(1+limit)
    # power_factor: SOLO si active_power_w y apparent_power_va presentes (usa Calculation_Engine)
    # joule_losses: SOLO si current_a y resistance_ohm presentes (usa Calculation_Engine)
    # efficiency: SOLO si useful_output_w presente
    # Devuelve magnitudes presentes + lista de "not_computable" con el motivo
```
Regla dura: si falta una variable, la magnitud se marca `not_computable` y no se inventa. Superar la nominal dentro de `limit` → `warning` fundamentada, nunca `fault`.

**`backend/app/services/context.py`** (Req 7)
```python
def build_context(equipment: dict, readings: list[dict], events: list[dict], notes: str) -> dict
def compare_regime(current: dict, history: list[dict]) -> dict
    # Clasifica desviación como 'regime_change' si coincide con evento/condición declarada;
    # si no hay contexto suficiente, marca 'ambiguous' en data_quality.
```

**`backend/app/services/fusion.py`** (Req 8)
```python
def normalize_score(raw: float, method: str) -> float   # → [0,1], monótona por método
def assess_data_quality(signals: dict) -> dict          # availability, completeness, flags
def fuse(signals: dict, weights: dict, data_quality: dict) -> dict
    # Nunca mezcla scores crudos; normaliza primero.
    # weights documentados como hipótesis (constante DEFAULT_WEIGHTS con comentario).
    # Devuelve: classification ∈ {statistical_anomaly, physical_deviation,
    #   operating_regime_change, possible_inefficiency, insufficient_information},
    #   evidence_level ∈ {low, medium, high, insufficient},
    #   fused_score, contributing_factors, agreeing_methods (recuento, NO probabilidad).
    # data_quality insuficiente ⇒ 'insufficient_information' + 'insufficient'.
    # Nunca 'confirmed fault' sin evidencia independiente.
```

**`backend/app/services/ehde.py`** (Req 5, 9, 10)
```python
def analyze(payload: dict) -> dict
    # 1) data_quality; 2) statistics; 3) z/iqr/isolation_forest + method_comparison + disagreement;
    # 4) physics; 5) context; 6) fusion → Finding(s) con explicación completa (Req 10.1),
    #    causas posibles vs demostradas (Req 10.2), determinista (Req 10.3).
```

**`backend/app/services/simulation.py`** (Req 11) — amplía el modelo `SimulationRequest/Results` que ya existe en `schemas.py` pero sin reutilizar ese archivo para los nuevos esquemas.
```python
def compare_scenarios(base: dict, alternative: dict, period_days: int, tariff: float, ef: float) -> dict
def apply_measures(base: dict, measures: list[dict], period_days: int, tariff: float, ef: float) -> dict
    # Medidas: reduce_hours, reduce_power, replace_equipment, improve_efficiency,
    #   change_schedule, change_tariff, optimize_load, power_factor_correction, add_renewable.
    # Evita doble conteo: aplica medidas sobre el estado acumulado, no suma ahorros aislados.
    # power_factor_correction NO reduce energía activa proporcionalmente (afecta aparente/pérdidas).
    # Devuelve energía/costo/CO2 base y proyectado, diferencia, %ahorro, inversión, payload simple,
    #   sensibilidad a tarifa/horas/eficiencia, supuestos[], data_source="simulated".
```

**`backend/app/services/optimization.py`** (Req 12)
```python
def optimize(candidates: list[dict], objective: str, constraints: dict) -> dict
    # objective ∈ {energy, cost, emissions}. Evalúa conjunto discreto con numpy.
    # Filtra por límites de operación y presupuesto; si nada es factible → no_feasible_solution.
    # Devuelve escenarios conservative/balanced/max_savings + ranking explicable + criterio.
    # Nunca afirma óptimo global (mensaje explícito "sobre el conjunto evaluado").
```

**`backend/app/services/recommendations.py`** (Req 13)
```python
def generate(findings: list[dict], simulations: list[dict], equipment_catalog: dict) -> list[dict]
    # Cada recomendación referencia un finding o simulación (source_ref).
    # Clasifica por energy/economic/environmental impact, investment, complexity, evidence, priority.
    # Catálogo cubre home, shop, motor, pump, compressor, refrigeration, hvac, industrial.
    # Marca intervenciones eléctricas peligrosas con 'requires_qualified_professional'.
```

**`backend/app/services/demo_generator.py`** (Req 16, 17) — compartido por demo y validación.
```python
def generate_dataset(seed: int, profile: str = "full") -> dict
    # numpy.random.default_rng(seed). Incluye: equipos normales, variaciones legítimas,
    #   consumo excesivo intencional, outliers, cambios de régimen, caso de datos insuficientes,
    #   escenarios de eficiencia, y >= 1 caso industrial (compresor/motor) con muestras suficientes.
    # Devuelve {installations, equipment, readings, ground_truth}. ground_truth va SEPARADO
    #   y NUNCA se pasa a los detectores.
```

**`backend/experiments/compare_detectors.py`** (Req 17) — script reproducible, no es parte del paquete `app`.
```python
# Separa CALIBRATION_SEEDS de EVALUATION_SEEDS. Calcula TP/FP/TN/FN, precision, recall, F1
# por método (zscore, iqr, isolation_forest, ehde). Imprime tabla. Sin ajustar en evaluación.
```

### Backend — routers y endpoints nuevos

Cada router se registra en `app/main.py` (carril backend, una *wave* por registro).

| Endpoint | Router | Esquemas | Requisitos |
|----------|--------|----------|-----------|
| `POST /api/ehde/analyze` | `routers/ehde.py` | `models/schemas_ehde.py` | 9.1–9.5, 10 |
| `POST /api/simulation/compare` | `routers/simulation.py` | `models/schemas_simulation.py` | 11.8 |
| `POST /api/simulation/scenario` | `routers/simulation.py` | `models/schemas_simulation.py` | 11.1, 11.2 |
| `POST /api/optimization/optimize` | `routers/optimization.py` | `models/schemas_optimization.py` | 12.8 |
| `POST /api/recommendations/generate` | `routers/recommendations.py` | `models/schemas_recommendations.py` | 13.7 |
| `GET /api/demo/dataset` | `routers/demo.py` | `models/schemas_demo.py` | 16.1 |

**`main.py` — cambios seguros** (Req 19.3): leer `CORS_ORIGINS` (lista separada por comas) de entorno con valor por defecto `["http://localhost:3000"]`; conservar `allow_credentials=True` solo con orígenes explícitos; nunca `"*"` con credenciales. Añadir una constante `MAX_READINGS` y validación de tamaño en los endpoints que reciben series (Req 19.4). No se alteran los routers ni endpoints existentes.

### Frontend — páginas y componentes

Nuevos y reescritos (cada tarea de frontend relee `node_modules/next/dist/docs/` por la regla de `AGENTS.md`):

- **`components/pages/ReadingsPage.tsx`** — reescritura completa (Req 1.5, 3, 2.1). Usa `result` de la respuesta de energía; tarifa y factor de emisión vienen de la instalación o de ajustes como `Example_Value` editable; normaliza W/kW; valida numéricos; sin valores ficticios ocultos.
- **`components/pages/DiscoveryPage.tsx`** — nueva (Req 5, 9.4, 10.4). Selección de equipo; ejecuta métodos individuales y EHDE completo; visualización de explicabilidad (factores contribuyentes, evidencia, calidad de datos, causas posibles vs demostradas).
- **`components/pages/SimulationPage.tsx`** — nueva (Req 11). Formulario de escenario base vs alternativo + medidas combinables; gráficos y tablas comparativas; todo rotulado `SIMULADO`.
- **`components/pages/OptimizerPage.tsx`** — nueva (Req 12). Objetivo, límites, presupuesto; muestra escenarios conservador/equilibrado/máximo y ranking; estado `no_feasible_solution`.
- **`components/pages/RecommendationsPage.tsx`** — nueva (Req 13). Lista priorizada con impacto, inversión, evidencia y aviso de personal cualificado.
- **`components/pages/ReportsPage.tsx`** — nueva (Req 18). Exportar CSV e imprimir informe (diálogo del navegador).
- **`components/pages/DashboardPage.tsx`** — ampliación (Req 14). KPIs + gráficos Recharts + distinción de procedencias + indicador de conexión.
- **`components/charts/`** — `ConsumptionChart`, `EquipmentBreakdown`, `AnomalyMarker`, `ScenarioComparison`, `AlgorithmComparison`, `BaselineRange` (Recharts).
- **`components/icons/Icon.tsx`** — set de iconos SVG propios que reemplaza los emojis (Req 15.2).
- **`components/effects/`** — `Aurora`, `SpotlightCard`, `ElectricBorder`, `AnimatedList`, `CountUp`, `BlurText`, `Glass` con CSS/TSX propios (Req 15.3), respetando `prefers-reduced-motion` (Req 15.4).

### Frontend — bibliotecas (archivos calientes, carril frontend)

- **`lib/types.ts`** — corregir `EnergyCalculationResponse` a `{result, formula_str, units}`; alinear `AnomalyDetectionResponse` a los campos reales (sin `warning_code`); añadir tipos `EhdeRequest/Finding/EhdeResult`, `ScenarioRequest/Result`, `OptimizeRequest/Result`, `Recommendation`, `DemoDataset`; extender `Installation` con `type`, `tariff`, `carbonFactor` (opcionales para compatibilidad), `Equipment` con alias semántico de potencia nominal, `EnergyReading` con `installationId`, `dataSource`, y campos físicos opcionales (`activePowerW`, `apparentPowerVA`, `currentA`, `resistanceOhm`, `usefulOutputW`).
- **`lib/api.ts`** — corregir el cliente de energía para leer `result`; añadir `EhdeAPI`, `SimulationAPI`, `OptimizationAPI`, `RecommendationAPI`, `DemoAPI`; `HealthAPI.check` ya existe y alimenta el indicador de conexión (Req 14.5, 19.2).
- **`lib/i18n.ts`** — añadir todas las claves ES/EN de las funciones nuevas (Req 18.1).
- **`lib/storage.ts`** — separar almacenamiento demo del real para que restablecer la demo no borre datos reales (Req 16.5); añadir ajustes de moneda y valores de ejemplo de tarifa/factor (Req 18.2, 3.6).
- **`lib/report.ts`** — nuevo; utilidades de CSV y de impresión sin dependencias (Req 18.3, 18.4).

## Data Models

### Modelos de frontend (TypeScript, `lib/types.ts`)

Los campos nuevos son opcionales para no invalidar datos ya guardados en `localStorage` ni las páginas existentes.

```typescript
type DataSource = 'manual' | 'csv' | 'simulated' | 'estimated' | 'demo';

interface Installation {
  id: string;
  name: string;
  location: string;
  type?: 'residential' | 'commercial' | 'industrial';
  tariff?: number;            // USD/kWh — Example_Value editable si no es real
  carbonFactor?: number;      // kg CO2/kWh — Example_Value editable si no es real
  createdAt: string;
  updatedAt: string;
  active: boolean;
}

interface Equipment {
  id: string;
  installationId: string;
  name: string;
  type: string;               // motor | pump | compressor | refrigeration | hvac | lighting | other
  powerRating: number;        // Nominal_Power en W (nombre existente conservado)
  serialNumber: string;
  operationFactor?: number;   // 0..1
  createdAt: string;
  updatedAt: string;
  active: boolean;
}

interface EnergyReading {
  id: string;
  equipmentId: string;
  installationId?: string;
  timestamp: string;
  powerW: number;             // Measured_Power
  durationH: number;
  energyKwh: number;          // Calculated_Data (viene del backend)
  costUsd: number;
  carbonKgCo2: number;
  activePowerW?: number;
  apparentPowerVA?: number;
  currentA?: number;
  resistanceOhm?: number;
  usefulOutputW?: number;
  dataSource: DataSource;
  createdAt: string;
}

type Classification =
  | 'statistical_anomaly' | 'physical_deviation'
  | 'operating_regime_change' | 'possible_inefficiency'
  | 'insufficient_information';
type EvidenceLevel = 'low' | 'medium' | 'high' | 'insufficient';

interface Finding {
  equipmentId: string;
  period: { start: string; end: string };
  magnitude: string;
  observedValue: number;
  expectedBehavior: number | null;
  deviationMagnitude: number | null;
  classification: Classification;
  evidenceLevel: EvidenceLevel;
  agreeingMethods: number;           // recuento, NO probabilidad
  contributingAlgorithms: string[];
  physicalEvidence: Record<string, unknown>;
  context: Record<string, unknown>;
  dataQuality: Record<string, unknown>;
  possibleCauses: string[];
  demonstratedCauses: string[];
  suggestedActions: string[];
  limitations: string[];
}
```

### Esquemas de backend (Pydantic v2, módulos nuevos)

Un módulo por función, separado de `schemas.py`. Patrón común de respuesta de hallazgo:

```python
# models/schemas_ehde.py
class EhdeAnalyzeRequest(BaseModel):
    readings: list[float] = Field(..., min_items=1, max_items=MAX_READINGS)
    equipment: EquipmentContext         # nominal_power_w, type, operation_factor, ...
    context: AnalysisContext | None = None
    weights: FusionWeights | None = None
    config: AnalysisConfig | None = None  # over_nominal_limit, min_samples, ...

class EhdeFinding(BaseModel):
    classification: Literal['statistical_anomaly','physical_deviation',
        'operating_regime_change','possible_inefficiency','insufficient_information']
    evidence_level: Literal['low','medium','high','insufficient']
    fused_score: float
    agreeing_methods: int
    method_comparison: dict
    disagreement: dict
    physical_evidence: dict
    context: dict
    data_quality: dict
    possible_causes: list[str]
    demonstrated_causes: list[str]
    suggested_actions: list[str]
    limitations: list[str]
    contributing_factors: list[dict]

class EhdeAnalyzeResponse(BaseModel):
    findings: list[EhdeFinding]
    statistics: dict
    data_quality: dict
    method: str = "ehde"
```

Los esquemas `schemas_simulation.py`, `schemas_optimization.py`, `schemas_recommendations.py` y `schemas_demo.py` siguen el mismo patrón: request con validación de rangos (`gt`/`ge`/`le`), respuesta con campos explícitos y `data_source`/`assumptions` donde aplica.

### Modelo de datos del Demo_Generator

```python
{
  "installations": [...], "equipment": [...], "readings": [...],   # para los detectores
  "ground_truth": { "<equipmentId>": [índices de anomalía reales] } # SEPARADO, nunca al detector
}
```

### Evaluación de PBT para esta función

El **backend** de V7 es un conjunto de funciones puras con entradas/salidas claras (conversión de unidades, estadística, reglas físicas, normalización de puntuaciones, matemática de simulación, optimización discreta, métricas de evaluación). Son candidatos idóneos a pruebas de propiedad, implementadas con `pytest.mark.parametrize` y `numpy.random.default_rng(seed)` (sin Hypothesis, por la restricción de dependencias). Por tanto, este diseño **incluye** una sección de *Correctness Properties* para la lógica de backend.

El **frontend** es renderizado de UI e integración; no admite propiedades universales significativas. Su verificación es revisión estática y pasos manuales de la persona propietaria (sin runner de pruebas, sin dependencias nuevas). Las propiedades siguientes se refieren exclusivamente a la lógica pura del backend.

## Correctness Properties

*Una propiedad es una característica o comportamiento que debe cumplirse en todas las ejecuciones válidas del sistema: una afirmación formal sobre lo que el sistema debe hacer. Las propiedades son el puente entre la especificación legible por humanos y las garantías de corrección verificables por máquina.*

Tras el análisis previo (prework) se consolidaron las propiedades para eliminar redundancia: la invariante de identidad del simulador (ahorro cero) se integró en la propiedad de cotas de ahorro; la pertenencia de `priority` a su enum se integró en la propiedad de integridad de recomendaciones; los casos de datos insuficientes, valores no finitos y límite de tamaño se tratan como pruebas de caso límite en la estrategia de pruebas, no como propiedades universales. Todas las propiedades se refieren a la lógica pura del backend.

### Property 1: Normalización de potencia coherente y reversible

*Para toda* potencia `p ≥ 0` y unidad en {W, kW}, `normalize_power_to_w(p, "kW") == normalize_power_to_w(p*1000, "W")` y `to_kw(normalize_power_to_w(x, "W")) == x` dentro de una tolerancia numérica.

**Validates: Requirements 3.4**

### Property 2: Estadísticos finitos y bien formados

*Para toda* serie finita no vacía, `summarize` produce valores finitos, `MAD ≥ 0`, y todo índice marcado por `robust_zscores` pertenece al rango `[0, n)`.

**Validates: Requirements 4.1**

### Property 3: Comparación de métodos y desacuerdo correctos

*Para toda* serie válida, el EHDE produce para cada método (z-score, IQR, Isolation Forest) un conjunto de índices contenido en `[0, n)`, y el desacuerdo reportado es exactamente la diferencia simétrica de esos conjuntos.

**Validates: Requirements 5.2, 5.3**

### Property 4: Determinismo del análisis híbrido

*Para toda* entrada idéntica, dos ejecuciones de `ehde.analyze` producen hallazgos idénticos (Isolation Forest con `random_state=42`).

**Validates: Requirements 5.4**

### Property 5: El acuerdo entre métodos es un recuento, no una probabilidad

*Para todo* Finding, `agreeing_methods` es un entero con `0 ≤ agreeing_methods ≤ número_de_métodos`.

**Validates: Requirements 5.5**

### Property 6: La física se calcula si y solo si están sus variables

*Para toda* lectura, cada magnitud física (factor de potencia, pérdidas Joule, eficiencia) aparece calculada exactamente cuando están presentes todas sus variables requeridas, y en caso contrario se marca `not_computable` sin valor inventado.

**Validates: Requirements 6.2, 6.3, 6.4, 6.5**

### Property 7: Superar la nominal dentro del límite no es falla

*Para toda* lectura con `measured_power_w ≤ nominal_power_w × (1 + over_nominal_limit)`, la clasificación resultante nunca es una falla; a lo sumo es una advertencia fundamentada.

**Validates: Requirements 6.6**

### Property 8: Normalización de puntuaciones a escala común

*Para toda* puntuación cruda de un método, `normalize_score` devuelve un valor en `[0, 1]` y es monótona no decreciente respecto a la puntuación cruda dentro de ese método.

**Validates: Requirements 8.1**

### Property 9: Clasificación única y válida

*Para todo* Finding, `classification` pertenece al conjunto fijo de categorías y toma exactamente un valor.

**Validates: Requirements 8.4**

### Property 10: Calidad insuficiente implica estado insuficiente

*Para toda* entrada cuya evaluación de disponibilidad o calidad de datos sea insuficiente, el Finding tiene `classification == insufficient_information` y `evidence_level == insufficient`.

**Validates: Requirements 8.6**

### Property 11: Sin causa demostrada sin evidencia independiente

*Para todo* Finding cuya evidencia proviene de una sola fuente, la lista `demonstrated_causes` está vacía.

**Validates: Requirements 8.7**

### Property 12: Cotas de ahorro del simulador

*Para todo* escenario, el ahorro de energía cumple `0 ≤ savings ≤ base_energy`; cuando el escenario alternativo es idéntico al base, `savings == 0`; y al combinar medidas compatibles no se descuenta dos veces la misma reducción.

**Validates: Requirements 11.2, 11.7**

### Property 13: La corrección del factor de potencia no reduce la energía activa

*Para todo* escenario cuya única medida es `power_factor_correction`, la energía activa proyectada es igual a la energía activa base.

**Validates: Requirements 11.3**

### Property 14: Linealidad del período de simulación

*Para todo* escenario y factor `k > 0`, escalar `period_days` por `k` escala la energía, el costo y las emisiones proyectadas por `k`.

**Validates: Requirements 11.4**

### Property 15: Factibilidad del optimizador

*Para toda* lista de candidatos y restricciones, toda solución devuelta respeta el presupuesto y los límites de operación; si ningún candidato es factible, el resultado es el estado `no_feasible_solution`.

**Validates: Requirements 12.2, 12.5**

### Property 16: Ranking monótono respecto al objetivo

*Para todo* resultado del optimizador, el ranking está ordenado de forma monótona según la métrica del objetivo elegido (energía, costo o emisiones).

**Validates: Requirements 12.6**

### Property 17: Integridad y prioridad de las recomendaciones

*Para toda* recomendación generada, su `source_ref` referencia un Finding o una simulación presente en la entrada, y su `priority` pertenece al conjunto permitido.

**Validates: Requirements 13.1, 13.2**

### Property 18: Generador demo determinista y completo

*Para toda* semilla, dos generaciones con la misma semilla producen datasets idénticos, y el dataset contiene las categorías requeridas (normal, variación legítima, consumo excesivo, outliers, cambio de régimen, datos insuficientes, eficiencia) y al menos un caso industrial con muestras suficientes.

**Validates: Requirements 16.1, 16.2**

### Property 19: Separación de la verdad fundamental

*Para todo* dataset demo, las lecturas entregadas a los detectores no contienen etiquetas de anomalía y `ground_truth` reside en una clave separada.

**Validates: Requirements 16.3**

### Property 20: Métricas de evaluación bien definidas

*Para toda* matriz de confusión, `TP + FP + TN + FN == N`, y cuando están definidas, `precision`, `recall` y `F1` pertenecen a `[0, 1]`.

**Validates: Requirements 17.3**

## Error Handling

### Backend

- **Entradas inválidas de cálculo:** las funciones del `Calculation_Engine` ya lanzan `ValueError`; los routers lo traducen a `HTTP 422` con mensaje. Los módulos nuevos siguen el mismo patrón.
- **Datos insuficientes o no finitos (estadística/EHDE):** NO se lanza excepción; se devuelve un resultado con indicador estructurado (`warning`/`warning_code` interno del servicio) y sin cálculos sobre datos corruptos, igual que el `Anomaly_Detector` existente.
- **Límite de tamaño (Req 19.4):** los endpoints que reciben series validan `len(readings) ≤ MAX_READINGS` vía `Field(..., max_items=MAX_READINGS)`; exceso → `HTTP 422`.
- **CORS (Req 19.3):** orígenes desde `CORS_ORIGINS`; `allow_credentials=True` solo con orígenes explícitos; nunca `"*"` con credenciales.
- **Optimizador sin solución:** estado `no_feasible_solution` en el cuerpo de respuesta (HTTP 200), no una excepción.
- **Física no calculable:** magnitudes ausentes se marcan `not_computable`; nunca se sustituyen por ceros o valores inventados.

### Frontend

- **`APIError` (ya existe en `api.ts`):** toda llamada se envuelve; los componentes muestran `AlertCard` de error con el mensaje traducido.
- **Backend dormido o caído (Render free, Req 19.2):** el indicador de conexión consulta `GET /health`; ante fallo o latencia alta muestra estado "reconectando/desconectado" y la UI permanece utilizable con datos locales.
- **Validación de entrada (Req 19.1):** se rechazan NaN, infinitos, negativos y duraciones inválidas antes de enviar; mensajes en el idioma activo.
- **Hidratación/SSR:** todo acceso a `localStorage` se protege con `typeof window !== "undefined"` (patrón ya presente en `storage.ts`).
- **Integridad referencial (Req 19.5):** al eliminar una instalación o un equipo, el `Storage_Layer` ofrece limpiar o reasignar los registros hijos; las vistas ignoran lecturas huérfanas sin romperse.

## Testing Strategy

### Enfoque dual

- **Pruebas unitarias / de ejemplo / de borde:** casos concretos, condiciones límite y errores (datos insuficientes, NaN/Inf, límite de tamaño, identidad de escenario).
- **Pruebas de propiedad:** las 20 propiedades anteriores, cada una con cuantificación universal.

### Pruebas de propiedad sin Hypothesis

Por la restricción de dependencias, cada propiedad se implementa con **un único test** que recorre **≥ 100 iteraciones** de entradas generadas con `numpy.random.default_rng(seed)` dentro del test (o `pytest.mark.parametrize` sobre ≥ 100 semillas). No se usa Hypothesis ni ningún paquete nuevo.

- Cada test de propiedad se etiqueta con un comentario con el formato: **Feature: energiaviva-v7-competition, Property {N}: {property_text}**.
- Cada propiedad se mapea a un único test en su archivo de pruebas (`test_units.py`, `test_statistics.py`, `test_physics.py`, `test_fusion.py`, `test_ehde.py`, `test_simulation.py`, `test_optimization.py`, `test_recommendations.py`, `test_demo_generator.py`, `test_experiment.py`).

### No regresión

- Las 72 pruebas existentes (`test_energy_math.py`, `test_anomaly.py`) deben seguir aprobando; no se modifican las funciones ni los endpoints que cubren.

### Experimento comparativo (Req 17)

- `backend/experiments/compare_detectors.py` es un script reproducible (semillas de calibración separadas de las de evaluación) que la persona propietaria ejecuta manualmente; una prueba automatizada (`test_experiment.py`) verifica las fórmulas de las métricas (Property 20), no afirma superioridad.

### Frontend

- Sin runner de pruebas y sin dependencias nuevas: la verificación es **revisión estática** (contratos con el backend, imports, claves i18n, diagnósticos del IDE) y **pasos manuales** de la persona propietaria.
- Comandos manuales de referencia (los ejecuta la persona propietaria):
  - Tipos: `cd frontend; npm.cmd exec tsc -- --noEmit`
  - Lint: `npm.cmd run lint` (en `frontend/`)
  - Build: `npm.cmd run build` (en `frontend/`)
- Comandos manuales de backend (los ejecuta la persona propietaria):
  - Pruebas: `backend\venv\Scripts\python.exe -m pytest -q` (en `backend/`)
  - Experimento: `backend\venv\Scripts\python.exe experiments\compare_detectors.py`

### Configuración de las pruebas de propiedad

- Mínimo 100 iteraciones por prueba de propiedad (generación aleatoria con semilla fija para reproducibilidad).
- Cada prueba de propiedad referencia su propiedad del documento de diseño mediante el comentario de etiqueta indicado arriba.
