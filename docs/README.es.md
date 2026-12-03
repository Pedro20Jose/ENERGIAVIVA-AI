# ENERGIAVIVA AI

ENERGIAVIVA AI es una plataforma web para analizar el consumo eléctrico de instalaciones pequeñas (viviendas, comercios, talleres, pequeñas plantas). Permite registrar instalaciones, equipos y lecturas; calcula energía, costo y emisiones; busca patrones de consumo inusuales; explica por qué se marcó una lectura, y permite simular y comparar medidas de ahorro antes de invertir en ellas.

README en inglés: [../README.md](../README.md). Método del motor híbrido: [EHDE_METHOD.md](EHDE_METHOD.md).

## El problema

La mayoría de los pequeños consumidores solo ve una factura mensual. No sabe qué equipo encarece el consumo, si un pico es un problema real o un cambio legítimo de operación (un turno nuevo, una prueba de mantenimiento), ni qué medida se amortiza antes. Los detectores de anomalías genéricos marcan valores atípicos estadísticos, pero un valor atípico no equivale a un problema energético, y una marca sin explicación es difícil de aprovechar.

## Funcionalidades

- **Registro** de instalaciones, equipos (potencia nominal, horario de operación, tipo) y lecturas, con integridad referencial entre ellos. Al eliminar un elemento padre se gestionan sus registros huérfanos.
- **Motor de cálculo** (`backend/app/services/energy_math.py`, `units.py`): energía (kWh), costo, emisiones de carbono, factor de potencia, factor de carga y pérdidas Joule, con validación de unidades que rechaza NaN, infinitos y duraciones inválidas.
- **Detectores clásicos de anomalías**: Z-score, rango intercuartílico (IQR) e Isolation Forest (scikit-learn, semilla fija).
- **EHDE (ENERGIAVIVA Hybrid Energy Discovery Engine)**: combina evidencia estadística, de aprendizaje automático, física y de contexto operativo en una clasificación por lectura, con nivel de evidencia ordinal, comparación de métodos, índice de desacuerdo y explicación determinista. Ver [EHDE_METHOD.md](EHDE_METHOD.md).
- **Simulador de escenarios** con 9 tipos de medida: `reduce_hours`, `reduce_power`, `replace_equipment`, `improve_efficiency`, `change_schedule`, `change_tariff`, `optimize_load`, `power_factor_correction`, `add_renewable`. Cada resultado enumera sus supuestos y se etiqueta como simulado.
- **Optimizador**: evalúa con el simulador todas las combinaciones no vacías de hasta 10 medidas candidatas, minimiza energía, costo o emisiones con un presupuesto (y límites opcionales de retorno, número de medidas, horas mínimas y potencia mínima) y devuelve un ranking determinista con escenarios conservador, equilibrado y de máximo ahorro.
- **Recomendaciones** derivadas de los hallazgos del EHDE y de las simulaciones. Cada una cita el hallazgo o la simulación de la que procede, se prioriza con una regla de puntuación documentada y solo muestra impacto numérico cuando procede de una simulación. Las intervenciones eléctricas, frigoríficas o en sistemas a presión llevan un aviso de personal cualificado.
- **Panel (dashboard)** con gráficos de consumo, costo y hallazgos (Recharts).
- **Informes y exportación**: exportación CSV e informe energético imprimible (diálogo de impresión del navegador, guardable como PDF) que distingue datos reales, datos sintéticos y proyecciones. Sin dependencias adicionales.
- **Modo demo** con conjuntos de datos sintéticos y recorrido guiado: explorar datos, ejecutar el análisis híbrido, comprender los hallazgos, simular una mejora, comparar alternativas y visualizar el impacto.
- **Español e inglés** en la interfaz, con moneda configurable y unidades visibles en cada magnitud.

## Arquitectura

```
Navegador (Next.js 16 / React 19, TypeScript, Tailwind CSS 4)
  │  datos guardados en el navegador (localStorage)
  │  HTTP + JSON (NEXT_PUBLIC_API_URL)
  ▼
Backend FastAPI (Python 3.14, NumPy, pandas, SciPy, scikit-learn, Pydantic 2)
  sin estado: calcula y devuelve resultados, no guarda nada
```

- El frontend guarda instalaciones, equipos, lecturas y ajustes en `localStorage` (`frontend/src/lib/storage.ts`). No se envía nada a una base de datos.
- El backend no guarda estado. Valida cada solicitud con Pydantic, limita las series a 10 000 lecturas y el cuerpo de las solicitudes a 6 MB, y lee los orígenes CORS permitidos de `CORS_ORIGINS`.

### Endpoints de la API

Registrados en `backend/app/main.py`; manejadores en `backend/app/routers/`. La documentación interactiva está en `/docs` y `/redoc`.

| Método | Ruta | Función |
|---|---|---|
| GET | `/` | Información de la API |
| GET | `/health` | Estado del servicio |
| POST | `/api/calculations/energy` | Energía (kWh) |
| POST | `/api/calculations/cost` | Costo |
| POST | `/api/calculations/carbon` | Emisiones de carbono |
| POST | `/api/calculations/power-factor` | Factor de potencia |
| POST | `/api/calculations/load-factor` | Factor de carga |
| POST | `/api/calculations/joule-losses` | Pérdidas Joule |
| POST | `/api/anomalies/detect` | Detección Z-score / IQR / Isolation Forest |
| POST | `/api/ehde/analyze` | Análisis híbrido (EHDE) |
| POST | `/api/simulation/scenario` | Simular un escenario |
| POST | `/api/simulation/compare` | Comparar un escenario con la base |
| POST | `/api/optimization/optimize` | Ordenar combinaciones de medidas |
| POST | `/api/recommendations/generate` | Generar recomendaciones |
| GET | `/api/demo/dataset` | Conjunto de datos sintético de demostración |

## Estructura del repositorio

```
.
├── backend/
│   ├── app/
│   │   ├── main.py          aplicación FastAPI, middleware, registro de routers
│   │   ├── config.py        CORS y límites de tamaño
│   │   ├── models/          esquemas Pydantic
│   │   ├── routers/         endpoints HTTP
│   │   └── services/        motor de cálculo, detectores, módulos del EHDE,
│   │                        simulación, optimización, recomendaciones, datos demo
│   ├── experiments/
│   │   └── compare_detectors.py   experimento comparativo
│   ├── tests/               pruebas pytest
│   ├── requirements.txt
│   ├── .python-version
│   └── .env.example
├── frontend/
│   ├── src/app/             entrada de la app Next.js (layout, page)
│   ├── src/components/      páginas, gráficos, recorrido demo, componentes de UI
│   ├── src/lib/             cliente de la API, almacenamiento, i18n, informes, tipos
│   ├── package.json
│   └── .env.example
├── docs/                    despliegue, notas de seguridad, método EHDE, este README
├── .kiro/specs/             specs de Kiro (requisitos, diseño, tareas)
├── render.yaml              Blueprint de Render para el backend
└── LICENSE
```

## Instalación

Requisitos: Python 3.14 (el proyecto usa 3.14.10, ver `backend/.python-version`) y Node.js 26.x (Next.js 16 exige Node ≥ 20.9).

### Windows (PowerShell)

Backend, desde `backend/`:

```powershell
py -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements.txt
.\venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

La API queda en `http://localhost:8000`.

Frontend, desde `frontend/` en otra terminal:

```powershell
npm.cmd install
npm.cmd run dev
```

La aplicación queda en `http://localhost:3000`. `npm.cmd` evita el bloqueo de la directiva de ejecución de PowerShell sobre `npm.ps1`.

### macOS / Linux

Backend, desde `backend/`:

```bash
python3 -m venv venv
./venv/bin/python -m pip install -r requirements.txt
./venv/bin/python -m uvicorn app.main:app --reload
```

Frontend, desde `frontend/`:

```bash
npm install
npm run dev
```

## Variables de entorno

Plantillas sin secretos: `backend/.env.example` y `frontend/.env.example`.

| Variable | Dónde | Valor por defecto / ejemplo | Significado |
|---|---|---|---|
| `CORS_ORIGINS` | backend | `http://localhost:3000` | Orígenes permitidos separados por comas. Nunca se combina `*` con credenciales. |
| `PYTHON_VERSION` | backend (Render) | `3.14.10` | Versión de Python en Render. Sin efecto en local. |
| `NEXT_PUBLIC_API_URL` | frontend | `http://localhost:8000` | URL base del backend, sin barra final. Se incrusta al compilar, así que es pública. |

El backend no carga archivos `.env`: lee el entorno del proceso. En el frontend, copia `frontend/.env.example` como `frontend/.env.local`.

## Pruebas

Desde `backend/`:

```powershell
.\venv\Scripts\python.exe -m pytest -q
```

En macOS/Linux: `./venv/bin/python -m pytest -q`. La propietaria del proyecto ejecutó la suite en diciembre de 2026 y verificó 2 628 pruebas aprobadas, 0 fallidas y 1 advertencia.

Comprobaciones del frontend, desde `frontend/`: `npm.cmd exec tsc -- --noEmit`, `npm.cmd run lint` y `npm.cmd run build`. La propietaria ejecutó las tres (TypeScript, ESLint y `next build`) sin errores. Ver [frontend/README.md](../frontend/README.md).

## Experimento comparativo

`backend/experiments/compare_detectors.py` compara Z-score, IQR, Isolation Forest y el EHDE sobre conjuntos sintéticos con etiquetas conocidas, con semillas de calibración (0–9) y de evaluación (100–129) separadas. Informa TP, FP, TN, FN, precisión, exhaustividad (recall) y F1. Desde `backend/`:

```powershell
.\venv\Scripts\python.exe experiments\compare_detectors.py
```

**Resultados de la línea base.** La propietaria ejecutó el script sobre las semillas de evaluación 100–129 (30 semillas, 25 200 lecturas evaluadas), con los valores por defecto de cada método:

| Método | Precisión | Exhaustividad (recall) | F1 |
|---|---|---|---|
| Z-score | 0,225 | 0,030 | 0,054 |
| IQR | 0,054 | 0,022 | 0,032 |
| Isolation Forest | 0,165 | 0,083 | 0,110 |
| EHDE | 0,103 | 0,286 | 0,151 |

Matriz de confusión del EHDE: TP 770, FP 6 721, TN 15 784, FN 1 925.

- **El EHDE original tenía muchos falsos positivos** (6 721 frente a 770 verdaderos positivos en 100–129). Marcaba todas las lecturas de refrigeración, las variaciones legítimas y los cambios de régimen declarados.
- **Reproducción.** Al repetir las semillas 100–129 con las reglas originales se reprodujo exactamente la línea base (MATCH en los cuatro métodos, `backend/resultados_reproduccion_100_129.json`).

**Correcciones.**

- *Factor de potencia persistente:* si más de la mitad de la serie tiene factor de potencia bajo, se informa una vez como condición del equipo en lugar de marcar cada lectura.
- *Línea base de eficiencia:* una eficiencia por debajo de la línea base robusta de la propia eficiencia del equipo pasa a ser indicador de ineficiencia.
- *Régimen declarado fuera de horario:* operar fuera del horario declarado con un régimen declarado distinto del de referencia es `operating_regime_change`, no posible ineficiencia.
- *Regla de evaluación revisada:* `operating_regime_change` es informativa y cuenta como negativa; la regla original la contaba como positiva.

**Evaluación final sobre las semillas 130–159** (no ejecutadas antes de las correcciones; 25 290 lecturas generadas, 25 200 evaluadas, cobertura 99,6 %; `backend/resultados_corregido.json`):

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

- **Efecto metodológico** (solo cambio de regla, EHDE original): mínimo. FP 6 731 → 6 507, F1 0,154 → 0,158.
- **Efecto algorítmico** (correcciones, misma regla): F1 0,154 → 0,700 con la regla original (FP −70,9 %) y 0,158 → 0,745 con la revisada (FP −76,6 %); TP +1 726 en ambos casos.
- **Efecto combinado** (corregido + revisada frente a original + original): FP −77,4 % (6 731 → 1 524), FN −89,9 % (1 920 → 194), TP +1 726, F1 +59,1 puntos.
- **No se afirma superioridad universal.** Las cifras describen un único generador sintético.

Limitaciones del experimento:

- Datos sintéticos de un único generador del propio proyecto (`demo_generator.py`), no mediciones. Sin validación con datos industriales reales.
- Las correcciones se diseñaron viendo los resultados de 100–129 y conociendo el generador. Las semillas 130–159 son independientes de esos resultados, pero no del conocimiento de los escenarios.
- Quedan 1 524 falsos positivos, sobre todo estadísticos en series sin contexto.
- Punto ciego de la regla revisada: un problema real que coincida con un régimen declarado no se mediría.
- La detección de eficiencia pierde sensibilidad cuando la degradación es extensa o gradual.
- El motor de recomendaciones no lee todavía `equipment_conditions`, así que el factor de potencia bajo persistente no genera la recomendación de compensación.
- La regla de verdad fundamental (solo `excess_consumption`, `outlier` y `efficiency_loss` son positivas) es una elección del protocolo; otra regla daría otras métricas.

El protocolo se describe en [EHDE_METHOD.md](EHDE_METHOD.md#9-protocolo-del-experimento-comparativo).

## Despliegue

**Aún no está desplegado.** La configuración está lista (`render.yaml` para el backend en Render, `frontend/` como Root Directory en Vercel) y los pasos manuales están en [DEPLOYMENT.md](DEPLOYMENT.md). Notas de seguridad: [SECURITY_NOTES.md](SECURITY_NOTES.md).

## Limitaciones

- **Datos sintéticos.** Los conjuntos de demostración y el experimento comparativo usan datos sintéticos generados por `backend/app/services/demo_generator.py`. La plataforma no se ha validado con instalaciones reales.
- **Falsos positivos del EHDE.** En la evaluación sintética 130–159 el EHDE corregido aún produce 1 524 falsos positivos (versión original: 6 731). Las correcciones se diseñaron conociendo el generador y no hay validación con datos industriales reales. Ver [Experimento comparativo](#experimento-comparativo).
- **Los pesos del EHDE son hipótesis.** Los pesos por defecto (estadística 0,30, aprendizaje automático 0,20, física 0,35, contexto 0,15) y las tolerancias físicas son hipótesis de trabajo iniciales, no parámetros calibrados.
- **Sin autenticación.** Cualquiera con acceso al frontend puede usarlo; no hay cuentas de usuario.
- **localStorage.** Los datos viven en un navegador de un dispositivo. Borrar los datos del navegador los elimina, y no hay sincronización ni copia de seguridad.
- **Las proyecciones no son mediciones.** Las cifras de simulación, optimización y ahorro son estimaciones basadas en los supuestos declarados.
- **No confirma fallas.** Un hallazgo describe un patrón inusual que requiere revisión técnica. La plataforma nunca confirma una falla ni una causa (`confirmed_fault` es siempre `false`).

## Uso de Kiro

El proyecto se construyó con el flujo de trabajo guiado por specs de Kiro. Cada versión tiene un spec en `.kiro/specs/` con `requirements.md` (criterios de aceptación en estilo EARS), `design.md` y `tasks.md`; el actual es `.kiro/specs/energiaviva-v7-competition/`. La implementación avanzó tarea por tarea: un orquestador asignaba cada tarea de `tasks.md` a un sub-agente, que leía los requisitos y el diseño, implementaba solo esa tarea con sus pruebas e informaba antes de pasar a la siguiente. Las tareas y los comentarios del código citan los números de requisito, de modo que cada cambio se puede rastrear hasta un criterio de aceptación.

## Licencia

MIT, ver [LICENSE](../LICENSE). **La licencia es un borrador pendiente de aprobación de la propietaria del proyecto.**
