# ENERGIAVIVA AI — Plan de Tareas (Fase 1 — Kiroween)

> **Nota de estado: Superseded by `.kiro/specs/energiaviva-v7-competition/` (V7, 2026-12).** Este plan (v2.0, 2026-11-24) se conserva como registro histórico; el plan vigente es el de V7.
>
> - **Implementado en el código:** motor matemático (`backend/app/services/energy_math.py`, `/api/calculations/*`); detección de anomalías Z-score, IQR e Isolation Forest (`backend/app/services/anomaly.py`, `/api/anomalies/detect`); simulación (`/api/simulation/scenario`, `/api/simulation/compare`); frontend Next.js 16.4.6 + React 19.3.0 con gráficos Recharts (`frontend/src/components/charts/`); cliente API tipado (`frontend/src/lib/api.ts`); CORS por entorno (`CORS_ORIGINS`, `backend/app/config.py`); `backend/.env.example` y `frontend/.env.example`.
> - **Verificado por la propietaria:** 2 603 pruebas backend, `tsc` y `next build`.
> - **Pendiente / no verificado:** despliegue en Render/Vercel, repositorio GitHub público, accesibilidad (axe) y responsividad, verificación E2E en navegador, `README.md` de la raíz (aún no existe; tarea V7 17.2).
>
> Los estados `[x]` de este archivo indican que el código existe; donde un criterio exige comprobación en navegador o medición no ejecutada, se indica "no verificado".

**Versión:** 2.0  
**Fecha:** 2026-11-24  
**Estado:** Superseded por V7 (ver nota de estado)  
**Metodología:** Spec Driven Development (Kiro)  
**Cambios respecto a v1.0:** Bloque 0 actualizado (Python 3.14 / `py`, execution policy), Tailwind v4, Isolation Forest añadido a Bloque 4, simulación básica añadida como Bloque 4B, publicación web añadida como Bloque 9, caso de prueba Z-score corregido, fórmula de energía corregida.

---

## Convenciones

- `[ ]` Pendiente · `[x]` Completado · `[~]` En progreso
- Cada tarea tiene ID único, dependencias y criterios de aceptación verificables.
- Las tareas de prueba no son opcionales.

---

## BLOQUE 0 — Preparación del Entorno ✅ COMPLETADO

### T-00.1 — Herramientas del sistema
**Estado:** `[x]` **COMPLETADO**

Herramientas verificadas:
- Node.js 26.13.1 ✓
- npm 11.20.0 ✓
- Python 3.14.10 ✓ (venv activo en `backend/venv/`)
- pip 26.2.2 ✓
- Git 2.56.1 ✓ (repositorio inicializado)

---

### T-00.2 — Corregir PowerShell Execution Policy
**Dependencias:** ninguna  
**Estado:** `[x]` **COMPLETADO**

Ejecutado por el usuario manualmente. Policy actualizada a `RemoteSigned -Scope CurrentUser`.

---

### T-00.3 — Inicializar repositorio Git y .gitignore
**Dependencias:** T-00.1
**Estado:** `[x]` **COMPLETADO**

- Git inicializado en raíz del proyecto
- `.gitignore` creado con reglas correctas
- Primer commit realizado: `e80b07d`
- Commits posteriores incluyen frontend y backend creados manualmente

---

## BLOQUE 1 — Scaffolding del Proyecto

### T-01.1 — Crear proyecto Next.js
**Dependencias:** T-00.2
**Estado:** `[x]` **COMPLETADO**

- Proyecto creado en `frontend/`
- **Versión real instalada: Next.js 16.4.6** (no 15.3.3 como estaba planificado)
- React 19.3.0 ✓ (React DOM 19.3.0)
- TypeScript 5.x ✓
- Tailwind CSS instalado ✓
- Servidor responde en `localhost:3000` ✓

**Nota:** La versión instalada es 16.4.6 (posterior a 15.3.3). Esto es compatible; requiere Node ≥ 20.9 (disponible: 26.13.1).

---

### T-01.2 — Configurar paleta de colores según versión de Tailwind instalada
**Dependencias:** T-01.1  
**Nota:** El procedimiento depende de la versión instalada por `create-next-app`.

**Si se instaló Tailwind v4** (editar `src/styles/globals.css`):
```css
@import "tailwindcss";

@theme {
  --color-bg-primary: #050810;
  --color-bg-secondary: #0A1628;
  --color-bg-tertiary: #0F2240;
  --color-accent-teal: #0D7377;
  --color-accent-emerald: #10B981;
  --color-accent-blue: #3B82F6;
  --color-accent-cyan: #22D3EE;
  --color-text-primary: #F0F4FF;
  --color-text-secondary: #94A3B8;
  --color-warning: #F59E0B;
  --color-danger: #EF4444;
}
```

**Si se instaló Tailwind v3** (editar `tailwind.config.ts`):
```typescript
theme: {
  extend: {
    colors: {
      'bg-primary': '#050810',
      'bg-secondary': '#0A1628',
      // ... resto de colores
    }
  }
}
```

**Criterios de aceptación:**
- [ ] `className="bg-bg-primary text-accent-emerald"` aplica los colores correctos (no verificado: los tokens de esta paleta no aparecen en `frontend/src/app/globals.css`)
- [x] `npm run build` sin errores (verificado por la propietaria)

**Estado:** `[ ]` — Tailwind CSS v4 (4.3.3) instalado con `@import "tailwindcss"` y `@theme inline`; la paleta de este plan no está aplicada como tokens.

---

### T-01.3 — Crear proyecto FastAPI con entorno virtual Python
**Dependencias:** T-00.2  
**Tiempo estimado:** 5 minutos

```powershell
# Desde la raíz del repositorio
mkdir backend
cd backend
py -m venv venv
.\venv\Scripts\Activate.ps1   # Requiere T-00.2 completada
pip install fastapi uvicorn pydantic numpy scikit-learn pandas scipy pytest httpx
pip freeze > requirements.txt
```

Crear estructura de carpetas:
```powershell
mkdir app, app\routers, app\services, app\models, tests
```

Crear `app/__init__.py`, `app/routers/__init__.py`, `app/services/__init__.py`, `app/models/__init__.py` (archivos vacíos).

Crear `app/main.py` con endpoint de salud:
```python
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI(title="ENERGIAVIVA AI Backend", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/health")
def health():
    return {"status": "ok", "version": "1.0.0"}
```

**Nota (estado real):** `main.py` ya no fija `allow_origins`: los orígenes se leen de `CORS_ORIGINS` mediante `get_cors_settings()` (`backend/app/config.py`), con `http://localhost:3000` por defecto. `/health` responde además `"service": "ENERGIAVIVA AI Backend"`.

**Criterios de aceptación:**
- [ ] `uvicorn app.main:app --reload` inicia sin errores en `localhost:8000` (no verificado en esta sincronización)
- [x] `GET /health` retorna `{"status": "ok", "version": "1.0.0", ...}` (implementado en `backend/app/main.py`)
- [ ] `GET http://localhost:8000/docs` muestra la documentación OpenAPI (no verificado en esta sincronización)

**Estado:** `[x]` — implementado

---

### T-01.4 — Verificar CORS
**Dependencias:** T-01.1, T-01.3

Desde la consola del navegador (con frontend en `localhost:3000` y backend en `localhost:8000`):
```javascript
fetch("http://localhost:8000/health").then(r => r.json()).then(console.log)
```

**Criterios de aceptación:**
- [ ] No aparece error `CORS policy` en la consola del navegador
- [ ] La respuesta es `{"status": "ok", "version": "1.0.0", ...}`

**Estado:** `[ ]` — CORS por entorno implementado (`CORS_ORIGINS`); la comprobación desde el navegador no se ha ejecutado.

---

## BLOQUE 2 — Tipos y Almacenamiento

### T-02.1 — Definir tipos TypeScript globales
**Dependencias:** T-01.1  
**Archivo:** `frontend/src/lib/types.ts`

Implementar las interfaces: `Installation`, `Equipment`, `EnergyReading`, `Anomaly`, `SimulationScenario`, `SimulationResults` según `design.md` sección 5.

**Criterios de aceptación:**
- [x] `tsc --noEmit` sin errores (verificado por la propietaria)
- [ ] Cada campo tiene comentario JSDoc con unidad (no verificado campo por campo)

**Estado:** `[x]` — implementado en `frontend/src/lib/types.ts`

---

### T-02.2 — Implementar capa de almacenamiento localStorage
**Dependencias:** T-02.1  
**Archivo:** `frontend/src/lib/storage.ts`

Funciones genéricas tipadas: `save<T>(key, data)`, `load<T>(key)`, `remove(key)`, `clear()`.

**Criterios de aceptación:**
- [ ] Guardar y recuperar una `Installation` produce el mismo objeto
- [x] Si `localStorage` no está disponible (SSR), no lanza excepción (guard con `typeof window` en `getLocalStorage()`)

**Estado:** `[x]` — implementado en `frontend/src/lib/storage.ts` (API propia, no las funciones genéricas `save/load/remove/clear` literales)

---

## BLOQUE 3 — Motor Matemático (Backend)

### T-03.1 — Implementar funciones de cálculo energético
**Dependencias:** T-01.3  
**Archivo:** `backend/app/services/energy_math.py`

Implementar las 6 funciones puras con la fórmula de energía corregida:

```python
def calc_energy(power_w: float, time_hours: float) -> dict:
    """E_kWh = (P_W × t_h) / 1000"""
    if power_w < 0:
        raise ValueError("La potencia no puede ser negativa")
    if time_hours < 0:
        raise ValueError("El tiempo no puede ser negativo")
    energy_kwh = (power_w * time_hours) / 1000
    return {
        "result": energy_kwh,
        "formula_str": f"E = (P × t) / 1000 = ({power_w} W × {time_hours} h) / 1000 = {energy_kwh} kWh",
        "units": {"power_w": "W", "time_hours": "h", "energy_kwh": "kWh"}
    }
```

**Criterios de aceptación:**
- [ ] `calc_energy(1500, 8)` → `12.0` kWh (no 12000)
- [ ] `calc_energy(0, 8)` → `0.0` kWh (válido)
- [ ] `calc_energy(-100, 8)` → `ValueError`
- [ ] `calc_power_factor(1200, 1000)` → `ValueError` (fp > 1)
- [ ] Cada función retorna dict con `result`, `formula_str`, `units`

**Estado:** `[x]` — las 6 funciones están en `backend/app/services/energy_math.py`; casos cubiertos por `backend/tests/test_energy_math.py` dentro de las 2 603 pruebas verificadas por la propietaria.

---

### T-03.2 — Pruebas unitarias del motor matemático
**Dependencias:** T-03.1  
**Archivo:** `backend/tests/test_energy_math.py`

Mínimo 20 casos de prueba con los valores de referencia de `design.md` sección 7.

**Casos obligatorios verificados:**

```python
# calc_energy — fórmula corregida
assert calc_energy(1500, 8)["result"] == 12.0    # (1500×8)/1000 ✓
assert calc_energy(1000, 1)["result"] == 1.0
assert calc_energy(500, 24)["result"] == 12.0
assert calc_energy(0, 8)["result"] == 0.0
# calc_cost
assert calc_cost(12.0, 0.15)["result"] == pytest.approx(1.80)
assert calc_cost(10.0, 0.15)["result"] == pytest.approx(1.50)
# calc_carbon
assert calc_carbon(12.0, 0.233)["result"] == pytest.approx(2.796)
# calc_power_factor
assert calc_power_factor(800, 1000)["result"] == pytest.approx(0.8)
# calc_joule_losses
assert calc_joule_losses(10.0, 0.5)["result"] == pytest.approx(50.0)
```

**Criterios de aceptación:**
- [x] `pytest tests/test_energy_math.py -v` → 0 fallos (incluido en las 2 603 pruebas verificadas por la propietaria)
- [ ] Cobertura ≥ 80% (`pytest --cov=app/services/energy_math`) (no medida)

**Estado:** `[x]`

---

### T-03.3 — Exponer motor matemático como API REST
**Dependencias:** T-03.1  
**Archivos:** `backend/app/routers/calculations.py`, `backend/app/models/schemas.py`

6 endpoints POST con validación Pydantic. Registrar el router en `main.py`.

**Criterios de aceptación:**
- [ ] `POST /api/calculations/energy` con `{"power_w": 1500, "time_hours": 8}` → HTTP 200, `energy_kwh: 12.0`
- [ ] Body inválido → HTTP 422 con mensaje descriptivo
- [ ] `/docs` muestra los 6 endpoints (no verificado en navegador)

**Estado:** `[x]` — 6 endpoints en `backend/app/routers/calculations.py` (`/energy`, `/cost`, `/carbon`, `/power-factor`, `/load-factor`, `/joule-losses`), registrados en `main.py`.

---

## BLOQUE 4 — Detección de Anomalías (Backend)

### T-04.1 — Implementar Z-score e IQR
**Dependencias:** T-01.3  
**Archivo:** `backend/app/services/anomaly.py`

```python
def detect_zscore(readings: list[float], threshold: float = 3.0) -> dict
def detect_iqr(readings: list[float], multiplier: float = 1.5) -> dict
```

**Criterios de aceptación:**
- [ ] Lista vacía no lanza excepción; retorna `{"anomalies": [], "warning": null}`
- [ ] < 10 lecturas retorna `{"anomalies": [], "warning": "Datos insuficientes para Z-score confiable (mínimo 10)"}`
- [ ] Ninguna anomalía se describe como "falla": se usa "patrón inusual"
- [ ] Series uniformes `[10, 10, 10, 10, 10]` → 0 anomalías (sin falsos positivos)

**Nota sobre el caso de prueba Z-score:** La serie `[12, 11, 12, 46, 12, 11]` con umbral 3.0 **no** produce una anomalía detectada porque z ≈ 2.03 < 3.0 (el outlier contamina la media). Los casos de prueba verificados están en `test_anomaly.py`.

**Estado:** `[x]` — `detect_zscore` y `detect_iqr` en `backend/app/services/anomaly.py`

---

### T-04.2 — Implementar Isolation Forest
**Dependencias:** T-04.1  
**Archivo:** `backend/app/services/anomaly.py`

```python
def detect_isolation_forest(readings: list[float], contamination: float = 0.05) -> dict
```

Usa `sklearn.ensemble.IsolationForest`. Con < 20 lecturas, usa `contamination='auto'`.

**Criterios de aceptación:**
- [ ] Retorna `anomaly_score` para cada lectura
- [ ] Anomalías marcadas como predicción = -1
- [ ] < 20 lecturas retorna advertencia de datos insuficientes (pero no falla)

**Estado:** `[x]` — `detect_isolation_forest` en `backend/app/services/anomaly.py`

---

### T-04.3 — Pruebas de detección de anomalías
**Dependencias:** T-04.1, T-04.2  
**Archivo:** `backend/tests/test_anomaly.py`

Mínimo 15 casos. Incluir casos de series con anomalías reales (valores > 4σ), series uniformes y series cortas.

**Criterios de aceptación:**
- [x] `pytest tests/test_anomaly.py -v` → 0 fallos (incluido en las 2 603 pruebas verificadas por la propietaria)
- [ ] Series uniformes no producen falsos positivos en ninguno de los 3 métodos

**Estado:** `[x]` — `backend/tests/test_anomaly.py`

---

### T-04.4 — Endpoint de detección de anomalías
**Dependencias:** T-04.1, T-04.2  
**Archivo:** `backend/app/routers/anomalies.py`

`POST /api/anomalies/detect` según `design.md` sección 6.2. Registrar en `main.py`.

**Criterios de aceptación:**
- [ ] Respuesta incluye lista de anomalías, estadísticas y método utilizado
- [ ] Anomalías descritas como patrones inusuales, no como fallas

**Estado:** `[x]` — `POST /api/anomalies/detect` en `backend/app/routers/anomalies.py`

---

## BLOQUE 4B — Laboratorio de Simulación Básico (Backend)

### T-04B.1 — Implementar lógica de simulación de escenarios
**Dependencias:** T-03.1  
**Archivo:** `backend/app/services/simulation.py`

Función que compara un equipo base vs. un escenario modificado para un período de N días:

```python
def compare_scenarios(
    base_power_w: float,
    modified_power_w: float,
    daily_hours: float,
    tariff_usd_kwh: float,
    emission_factor: float,
    period_days: int
) -> dict
```

**Criterios de aceptación:**
- [ ] `compare_scenarios(1500, 1200, 8, 0.15, 0.233, 30)` retorna ahorros positivos
- [ ] Si `modified_power_w == base_power_w`, ahorros = 0
- [ ] `data_source` siempre es `"simulated"` en la respuesta

**Estado:** `[x]` — implementado en `backend/app/services/simulation.py` (la firma real evolucionó en V7; ver ese archivo)

---

### T-04B.2 — Pruebas de simulación
**Dependencias:** T-04B.1  
**Archivo:** `backend/tests/test_simulation.py`

Mínimo 8 casos: escenario con ahorro, sin ahorro, con aumento de potencia, período de 1 día.

**Criterios de aceptación:**
- [x] `pytest tests/test_simulation.py -v` → 0 fallos (incluido en las 2 603 pruebas verificadas por la propietaria)

**Estado:** `[x]` — `backend/tests/test_simulation.py` y `backend/tests/test_simulation_api.py`

---

### T-04B.3 — Endpoint de simulación
**Dependencias:** T-04B.1  
**Archivo:** `backend/app/routers/simulation.py`

`POST /api/simulation/compare` según `design.md` sección 6.3. Registrar en `main.py`.

**Criterios de aceptación:**
- [ ] Respuesta siempre incluye `data_source: "simulated"`
- [ ] Resultado visible en `/docs` (no verificado en navegador)

**Estado:** `[x]` — `POST /api/simulation/compare` y `POST /api/simulation/scenario` en `backend/app/routers/simulation.py`

---

## BLOQUE 5 — Interfaz de Usuario (Frontend)

### T-05.1 — Layout base y navegación
**Dependencias:** T-01.1, T-01.2  
**Archivos:** `src/app/layout.tsx`, `src/components/layout/`

Navbar con logo + selector de idioma ES/EN. Sidebar con links: Dashboard, Instalaciones, Equipos, Anomalías, Simulación.

**Criterios de aceptación:**
- [ ] Navegación funciona entre las 5 rutas
- [ ] Selector de idioma cambia los textos de la interfaz
- [ ] Sidebar se colapsa en móvil (< 768px)

**Estado:** `[x]` — implementado en código (`frontend/src/app/layout.tsx`, `frontend/src/components/Layout.tsx`; las vistas son componentes de `frontend/src/components/pages/` dentro de `src/app/page.tsx`, no rutas separadas). Comportamiento en navegador no verificado.

---

### T-05.2 — Integrar componentes React Bits
**Dependencias:** T-01.1, T-01.2  
**Archivos:** `src/components/effects/`

Instalar vía shadcn CLI o copy-paste manual (variante TypeScript + Tailwind de cada componente). Preservar aviso de copyright MIT + Commons Clause en cada archivo.

```powershell
cmd /c "npx shadcn@latest add @react-bits/Aurora-TS-TW"
cmd /c "npx shadcn@latest add @react-bits/SpotlightCard-TS-TW"
# etc. para los 6 componentes
```

**Criterios de aceptación:**
- [ ] Los 6 componentes renderizan sin errores
- [ ] Aurora aparece en la landing page
- [ ] `npm run build` sin errores de tipos
- [ ] Animaciones se desactivan con `prefers-reduced-motion: reduce`

**Estado:** `[x]` — efectos en `frontend/src/components/effects/` (Aurora, SpotlightCard, ElectricBorder, BlurText, CountUp, AnimatedList, entre otros, con `useReducedMotion.ts`). `next build` verificado por la propietaria; renderizado en navegador no verificado.

---

### T-05.3 — Formularios de registro
**Dependencias:** T-02.1, T-02.2, T-05.1

Formularios para: instalaciones, equipos y lecturas manuales.

**Criterios de aceptación:**
- [ ] Validación de rangos físicos en cliente (antes de guardar)
- [ ] Mensajes de error en el idioma seleccionado
- [ ] Al guardar, la lista se actualiza sin recargar la página

**Estado:** `[x]` — `InstallationsPage.tsx`, `EquipmentPage.tsx`, `ReadingsPage.tsx` en `frontend/src/components/pages/`. Comportamiento en navegador no verificado.

---

### T-05.4 — Componentes de gráficos (Recharts)
**Dependencias:** T-01.1  
**Archivos:** `src/components/charts/`

- `ConsumptionChart`: LineChart con área sombreada
- `EquipmentBreakdown`: PieChart por equipo
- `AnomalyMarker`: marcadores en la serie temporal

**Criterios de aceptación:**
- [ ] Tooltips con valores y unidades
- [ ] Datos simulados con línea discontinua
- [ ] Legibles en fondo negro

**Estado:** `[x]` — Recharts 2.15 en `frontend/src/components/charts/` (`ConsumptionChart`, `EquipmentBreakdown`, `AnomalyMarker`, además de `ScenarioComparison`, `AlgorithmComparison`, `BaselineRange`); los datos proyectados usan `strokeDasharray`. Aspecto visual no verificado en navegador.

---

### T-05.5 — Dashboard principal
**Dependencias:** T-05.1, T-05.4, T-03.3, T-04.4  
**Archivo:** `src/app/dashboard/page.tsx`

KPIs: consumo total (kWh), costo estimado (USD), CO₂ (kg), anomalías activas.

**Criterios de aceptación:**
- [ ] KPIs calculados vía API backend (no en el frontend)
- [ ] Estado vacío con instrucción cuando no hay datos
- [ ] KPIs se actualizan al cambiar el filtro de período

**Estado:** `[x]` — `frontend/src/components/pages/DashboardPage.tsx` (no `src/app/dashboard/page.tsx`). Comportamiento en navegador no verificado.

---

### T-05.6 — Vista de anomalías
**Dependencias:** T-05.5, T-04.4  
**Archivo:** `src/app/anomalies/page.tsx`

**Criterios de aceptación:**
- [ ] Lista con: fecha, valor, método, severidad, explicación
- [ ] Anomalías críticas con Electric Border
- [ ] Ninguna anomalía etiquetada como "falla" o "error"

**Estado:** `[x]` — vista integrada en `frontend/src/components/pages/DiscoveryPage.tsx` (usa `AnomalyMarker` y `ElectricBorder`), no en `src/app/anomalies/page.tsx`. Comportamiento en navegador no verificado.

---

### T-05.7 — Laboratorio de simulación (UI)
**Dependencias:** T-05.1, T-04B.3  
**Archivo:** `src/app/simulation/page.tsx`

Formulario para seleccionar equipo, modificar parámetros y ver comparación base vs. simulado.

**Criterios de aceptación:**
- [ ] Resultados siempre etiquetados como "SIMULADO"
- [ ] Gráfico comparativo lado a lado (base vs. simulado)
- [ ] Advertencia visible si se intenta comparar con datos reales

**Estado:** `[x]` — `frontend/src/components/pages/SimulationPage.tsx` (no `src/app/simulation/page.tsx`). Comportamiento en navegador no verificado.

---

## BLOQUE 6 — Cliente HTTP

### T-06.1 — Implementar cliente API tipado
**Dependencias:** T-02.1, T-03.3  
**Archivo:** `src/lib/api.ts`

Funciones tipadas para todos los endpoints. Manejo de errores con tipo `ApiError`.

**Criterios de aceptación:**
- [ ] `calculateEnergy({power_w: 1500, time_hours: 8})` retorna `12.0` con tipo correcto
- [ ] Errores HTTP → `ApiError` con código y mensaje (la clase real se llama `APIError`, con `status` y `detail`)

**Estado:** `[x]` — `frontend/src/lib/api.ts`; URL base desde `NEXT_PUBLIC_API_URL` (por defecto `http://localhost:8000`).

---

## BLOQUE 7 — Pruebas de Integración y Calidad

### T-07.1 — Prueba de integración: flujo completo
**Dependencias:** T-05.5, T-06.1

Flujo: registrar instalación → equipo → 3 lecturas → ver dashboard con KPIs → ver anomalía.

**Criterios de aceptación:**
- [ ] Flujo sin errores en la consola del navegador
- [ ] KPIs del dashboard coinciden con cálculos del backend

**Estado:** `[ ]` — verificación E2E en navegador pendiente.

---

### T-07.2 — Verificación de accesibilidad y responsividad
**Dependencias:** T-05.5

- Accesibilidad: sin violaciones críticas WCAG 2.1 AA (axe DevTools)
- Responsividad: 375px, 768px, 1280px, 1920px sin scroll horizontal

**Estado:** `[ ]` — no ejecutadas (ni axe ni pruebas de anchos de pantalla).

---

## BLOQUE 8 — Documentación

### T-08.1 — README principal y archivos .env.example
**Dependencias:** T-01.1, T-01.3

README con: descripción, arquitectura, instrucciones paso a paso, variables de entorno. Archivos `.env.example` para frontend y backend.

**Estado:** `[x]` — `README.md` (raíz), `docs/README.es.md`, `backend/.env.example`, `frontend/.env.example`, `docs/DEPLOYMENT.md` y `docs/SECURITY_NOTES.md` existen (README raíz creado en la tarea V7 17.2).

---

## BLOQUE 9 — Publicación Web (Fase 1)

### T-09.1 — Crear repositorio GitHub
**Dependencias:** T-00.3  
**Acción requerida:** Autorización del usuario (crea cuenta o repositorio externo)

**Estado:** `[ ]` — Pendiente de autorización (repositorio local con Git; ningún repositorio público en GitHub)

---

### T-09.2 — Desplegar backend en Render
**Dependencias:** T-03.3, T-04.4, T-04B.3, T-09.1

- Crear cuenta en render.com (gratuito)
- Crear Web Service apuntando al repositorio
- Build: `pip install -r requirements.txt`
- Start: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- Configurar `CORS_ORIGINS` con la URL de Vercel

**Estado:** `[ ]` — no desplegado. Existe `render.yaml` en la raíz (configuración preparada, sin despliegue realizado).

---

### T-09.3 — Desplegar frontend en Vercel
**Dependencias:** T-05.5, T-09.1, T-09.2

- Conectar repositorio a Vercel
- Variable de entorno: `NEXT_PUBLIC_API_URL=<URL de Render>`
- Verificar que el dashboard carga datos en producción

**Estado:** `[ ]` — no desplegado.

---

## Resumen de Dependencias (orden de ejecución)

```
T-00.1 (hecho) → T-00.2 → T-00.3
T-00.2 → T-01.1 → T-01.2
T-00.2 → T-01.3 → T-01.4
T-01.1 → T-02.1 → T-02.2
T-01.3 → T-03.1 → T-03.2 → T-03.3
T-01.3 → T-04.1 → T-04.2 → T-04.3 → T-04.4
T-03.1 → T-04B.1 → T-04B.2 → T-04B.3
T-01.2 → T-05.1 → T-05.2
T-05.1 + T-02.2 → T-05.3
T-01.1 → T-05.4
T-05.1 + T-05.4 + T-03.3 + T-04.4 → T-05.5 → T-05.6
T-05.1 + T-04B.3 → T-05.7
T-02.1 + T-03.3 → T-06.1
T-05.5 + T-06.1 → T-07.1 → T-07.2
T-01.1 + T-01.3 → T-08.1
T-00.3 → T-09.1 → T-09.2 → T-09.3
```

---

## Conteo de Tareas (Actualizado)

| Bloque | Tareas | Completadas | Pendientes |
|--------|--------|-------------|------------|
| Bloque 0 — Preparación | 3 | 3 (T-00.1, T-00.2, T-00.3) | 0 |
| Bloque 1 — Scaffolding | 4 | 2 (T-01.1, T-01.3) | 2 (T-01.2 paleta, T-01.4 verificación CORS en navegador) |
| Bloque 2 — Tipos y almacenamiento | 2 | 2 (T-02.1, T-02.2) | 0 |
| Bloque 3 — Motor matemático | 3 | 3 (T-03.1, T-03.2, T-03.3) | 0 |
| Bloque 4 — Detección de anomalías | 4 | 4 (T-04.1 a T-04.4) | 0 |
| Bloque 4B — Simulación básica | 3 | 3 (T-04B.1 a T-04B.3) | 0 |
| Bloque 5 — Interfaz de usuario | 7 | 7 (T-05.1 a T-05.7; código, sin verificación en navegador) | 0 |
| Bloque 6 — Cliente HTTP | 1 | 1 (T-06.1) | 0 |
| Bloque 7 — Pruebas e integración | 2 | 0 | 2 (T-07.1 E2E, T-07.2 axe/responsividad) |
| Bloque 8 — Documentación | 1 | 1 (T-08.1) | 0 |
| Bloque 9 — Publicación web | 3 | 0 | 3 (T-09.1 GitHub, T-09.2 Render, T-09.3 Vercel) |
| **TOTAL** | **33** | **26** | **7** |

---

*Versión 2.0 — 2026-11-24. Estados sincronizados con el código en 2026-12 (tarea V7 17.4); superseded por `.kiro/specs/energiaviva-v7-competition/`.*
