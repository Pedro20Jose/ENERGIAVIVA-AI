# ENERGIAVIVA AI — Diseño del Sistema

> **Nota de estado: Superseded by `.kiro/specs/energiaviva-v7-competition/` (V7, 2026-12).** Este documento (v2.0, 2026-11-24) se conserva como registro histórico; el diseño vigente es el de V7.
>
> - **Implementado en el código:** motor matemático (`/api/calculations/*`), detección de anomalías Z-score, IQR e Isolation Forest (`/api/anomalies/detect`), simulación (`/api/simulation/scenario`, `/api/simulation/compare`), frontend Next.js 16.4.6 + React 19.3.0 con Recharts, cliente API tipado (`frontend/src/lib/api.ts`), CORS por entorno (`CORS_ORIGINS`), `.env.example` de frontend y backend.
> - **Verificado por la propietaria:** 2 603 pruebas backend, `tsc` y `next build`.
> - **Pendiente / no verificado:** despliegue en Render/Vercel, repositorio GitHub público, accesibilidad (axe) y responsividad, verificación E2E en navegador, `README.md` de la raíz.
> - **Diferencias con este diseño:** se instaló Next.js 16.4.6 (no 15.3.3), React 19.3.0 y Tailwind CSS 4.3.3; `@tanstack/react-query` no se instaló. La justificación de "Next.js 15.3.3" de la sección de decisiones refleja el plan original, no el estado real. Las vistas viven en `frontend/src/components/pages/` y se montan desde `src/app/page.tsx`, no como rutas separadas.

**Versión:** 2.0  
**Fecha:** 2026-11-24  
**Estado:** Superseded por V7 (ver nota de estado)  
**Cambios respecto a v1.0:** Versiones de stack corregidas (Next.js 15.3.3 / React 19.3.1 / Tailwind 4.3.5), fórmula de energía corregida (÷ 1000 cuando P en W), Isolation Forest añadido, caso de prueba Z-score corregido, laboratorio de simulación básico adelantado a Fase 1, licencia de React Bits documentada, publicación Vercel + Render en Fase 1, @tanstack/react-query añadida a dependencias.

---

## 1. Arquitectura General

La plataforma sigue una arquitectura de **dos capas desacopladas**, comunicadas por API REST:

```
┌─────────────────────────────────────────────────────────┐
│                     FRONTEND (Next.js)                  │
│   Dashboard · Formularios · Visualizaciones · UI        │
│   Dev: localhost:3000 · Prod: Vercel                    │
└────────────────────────┬────────────────────────────────┘
                         │ HTTP / REST (JSON)
                         ▼
┌─────────────────────────────────────────────────────────┐
│                   BACKEND (FastAPI / Python)             │
│   Motor matemático · ML · Detección anomalías           │
│   Dev: localhost:8000 · Prod: Render / Railway          │
└────────────────────────┬────────────────────────────────┘
                         │ (Fases 2+)
                         ▼
┌─────────────────────────────────────────────────────────┐
│              BASE DE DATOS (Supabase / PostgreSQL)       │
└─────────────────────────────────────────────────────────┘
```

**Por qué Python en el backend:** scikit-learn, numpy, scipy y pandas no tienen equivalentes ejecutables en el navegador. El frontend no realiza cálculos científicos; los delega al backend mediante HTTP.

**Almacenamiento en Fase 1:** Los datos persisten en `localStorage` del navegador. No hay base de datos externa en esta fase. La función `storage.ts` abstrae el acceso para facilitar la migración posterior.

---

## 2. Stack de Versiones

| Tecnología | Versión | Notas |
|------------|---------|-------|
| Node.js (host) | 26.13.1 | Versión del sistema |
| npm | 11.20.0 | Versión del sistema |
| Python (host) | 3.14.10 | Invocado como `py` |
| pip | 26.2.2 | — |
| Next.js | **16.4.6** (planificada: 15.3.3) | Instalada por `create-next-app`; requiere Node ≥ 20.9 ✓ |
| React | **19.3.0** (planificada: 19.3.1) | — |
| React DOM | **19.3.0** (planificada: 19.3.1) | — |
| TypeScript | 5.x | Incluido en create-next-app |
| Tailwind CSS | **4.3.3** (planificada: 4.3.5) | Configuración sin `tailwind.config.ts` en v4 |
| Recharts | 2.x (^2.15.4) | Compatible con React 19 |
| @tanstack/react-query | 5.x — **no instalada** | Memoización de llamadas HTTP (planificada) |
| scikit-learn | **1.9.1** | Wheel nativo cp314-win_amd64 verificado |
| numpy | 2.x | Compatible con Python 3.14 ✓ |
| pandas | 3.x | Compatible con Python 3.14 ✓ |

> **Tailwind CSS v4:** La versión 4 abandona `tailwind.config.ts` a favor de directivas CSS en `globals.css`. Los colores del tema se definen con `@theme` en el archivo CSS. `create-next-app` con `--tailwind` instala la versión más reciente; si instala la v4, se usa la sintaxis de v4. Esto se documenta durante la implementación.

---

## 3. Estructura de Carpetas del Proyecto

```
ENERGIAVIVA-AI/
├── .kiro/
│   └── specs/                      # Documentos de especificación (incluidos en git)
│       ├── requirements.md
│       ├── design.md
│       └── tasks.md
│
├── frontend/                        # Aplicación Next.js 16
│   ├── src/
│   │   ├── app/                     # App Router de Next.js 16
│   │   │   ├── layout.tsx           # Layout raíz (tema, fuentes, i18n)
│   │   │   ├── page.tsx             # Landing page
│   │   │   ├── dashboard/
│   │   │   │   └── page.tsx         # Dashboard principal
│   │   │   ├── installations/
│   │   │   │   └── page.tsx         # CRUD de instalaciones
│   │   │   ├── equipment/
│   │   │   │   └── page.tsx         # CRUD de equipos
│   │   │   ├── anomalies/
│   │   │   │   └── page.tsx         # Vista de anomalías
│   │   │   └── simulation/
│   │   │       └── page.tsx         # Laboratorio de simulación básico
│   │   ├── components/
│   │   │   ├── ui/                  # Botones, Cards, Inputs, Badges
│   │   │   ├── charts/              # ConsumptionChart, EquipmentPie, AnomalyMarker
│   │   │   ├── effects/             # Componentes React Bits (ver sección 4)
│   │   │   ├── forms/               # InstallationForm, EquipmentForm, ReadingForm
│   │   │   └── layout/              # Navbar, Sidebar, Footer
│   │   ├── lib/
│   │   │   ├── api.ts               # Cliente HTTP tipado hacia el backend
│   │   │   ├── storage.ts           # Abstracción localStorage (Fase 1)
│   │   │   ├── i18n.ts              # Diccionarios ES/EN
│   │   │   └── types.ts             # Interfaces TypeScript globales
│   │   └── styles/
│   │       └── globals.css          # Variables de tema Tailwind v4 + reset
│   ├── public/
│   ├── next.config.ts
│   └── package.json
│
├── backend/                         # API Python / FastAPI
│   ├── app/
│   │   ├── main.py                  # Punto de entrada + CORS
│   │   ├── routers/
│   │   │   ├── calculations.py      # Endpoints motor matemático
│   │   │   ├── anomalies.py         # Endpoints detección
│   │   │   └── simulation.py        # Endpoints simulación de escenarios
│   │   ├── services/
│   │   │   ├── energy_math.py       # Funciones puras de cálculo
│   │   │   ├── anomaly.py           # Z-score, IQR, Isolation Forest
│   │   │   └── simulation.py        # Lógica de simulación de escenarios
│   │   └── models/
│   │       └── schemas.py           # Modelos Pydantic
│   ├── tests/
│   │   ├── test_energy_math.py
│   │   ├── test_anomaly.py
│   │   └── test_simulation.py
│   ├── venv/                        # Entorno virtual (excluido de git)
│   ├── requirements.txt
│   └── .env.example
│
├── INFORME_TECNICO.md
├── README.md                        # (por crear)
└── .gitignore
```

---

## 4. Diseño Visual

### 4.1 Paleta de Colores

```css
/* globals.css — @theme (Tailwind CSS v4) o variables CSS (v3) */
--color-bg-primary:     #050810;   /* Negro profundo — fondo principal */
--color-bg-secondary:   #0A1628;   /* Azul marino oscuro — tarjetas */
--color-bg-tertiary:    #0F2240;   /* Azul petróleo — elementos elevados */
--color-accent-teal:    #0D7377;   /* Verde azulado — acento principal */
--color-accent-emerald: #10B981;   /* Verde esmeralda — éxito, positivo */
--color-accent-blue:    #3B82F6;   /* Azul eléctrico — interactivo */
--color-accent-cyan:    #22D3EE;   /* Cyan luminoso — bordes activos */
--color-text-primary:   #F0F4FF;   /* Blanco azulado — texto principal */
--color-text-secondary: #94A3B8;   /* Gris azulado — texto secundario */
--color-warning:        #F59E0B;   /* Ámbar — advertencias */
--color-danger:         #EF4444;   /* Rojo — errores, anomalías críticas */
```

### 4.2 Tipografía

- **Encabezados:** Inter (Google Fonts) — peso 600 y 700
- **Cuerpo:** Inter — peso 400
- **Valores numéricos y código:** JetBrains Mono — peso 400

### 4.3 Componentes React Bits

**Licencia:** MIT + Commons Clause. El uso como componentes integrados en una plataforma propia es compatible. Los componentes se integran manualmente (copy-paste desde reactbits.dev). Se debe conservar el aviso de copyright en cada archivo copiado.

**Método de integración:** shadcn CLI (`npx shadcn@latest add @react-bits/<Componente>-TS-TW`) o copy-paste manual desde la pestaña "Code" de reactbits.dev, seleccionando la variante TypeScript + Tailwind.

| Componente | Ubicación en el proyecto | Uso |
|------------|--------------------------|-----|
| **Aurora** | `components/effects/Aurora.tsx` | Fondo animado de la landing page |
| **Spotlight Card** | `components/effects/SpotlightCard.tsx` | Tarjetas KPI del dashboard |
| **Electric Border** | `components/effects/ElectricBorder.tsx` | Alertas de anomalías críticas |
| **Count Up** | `components/effects/CountUp.tsx` | Animación de valores numéricos en KPIs |
| **Animated List** | `components/effects/AnimatedList.tsx` | Lista de anomalías y eventos |
| **Blur Text** | `components/effects/BlurText.tsx` | Título principal de la landing |

**Reglas de rendimiento:**
- Los componentes de efecto se cargan con `React.lazy` + `Suspense`.
- Se respeta `prefers-reduced-motion: reduce` desactivando las animaciones CSS.
- No hay animaciones en bucle continuo en el dashboard.

### 4.4 Layout del Dashboard

```
┌──────────────────────────────────────────────────────────┐
│  NAVBAR: Logo · Navegación · Selector idioma ES/EN       │
├──────────────┬───────────────────────────────────────────┤
│              │  ┌──────────┐ ┌──────────┐ ┌──────────┐  │
│   SIDEBAR    │  │  kWh     │ │  USD     │ │  CO₂     │  │  ← Spotlight Card
│              │  │ CountUp  │ │ CountUp  │ │ CountUp  │  │    + Count Up
│  · Dashboard │  └──────────┘ └──────────┘ └──────────┘  │
│  · Instala-  │                                           │
│    ciones    │  ┌──────────────────────────────────────┐ │
│  · Equipos   │  │   CONSUMO (Recharts LineChart)        │ │
│  · Anomalías │  │   Serie temporal · Zoom · Tooltip     │ │
│  · Simula-   │  └──────────────────────────────────────┘ │
│    ción      │                                           │
│              │  ┌──────────────────┐ ┌────────────────┐  │
│              │  │ ANOMALÍAS         │ │ DESGLOSE       │  │
│              │  │ Animated List     │ │ por equipo     │  │
│              │  │ ⚡ Electric Border│ │ Recharts Pie   │  │
│              │  └──────────────────┘ └────────────────┘  │
└──────────────┴───────────────────────────────────────────┘
```

---

## 5. Modelos de Datos (Fase 1 — localStorage)

### 5.1 Instalación

```typescript
interface Installation {
  id: string;                            // UUID (crypto.randomUUID())
  name: string;                          // "Planta Industrial Norte"
  type: 'residential' | 'commercial' | 'industrial';
  location: string;                      // Ciudad o descripción
  tariff: number;                        // Tarifa eléctrica en USD/kWh (> 0)
  carbonFactor: number;                  // Factor de emisión en kg CO₂/kWh (≥ 0)
  createdAt: string;                     // ISO 8601
}
```

### 5.2 Equipo

```typescript
interface Equipment {
  id: string;
  installationId: string;
  name: string;                          // "Motor bomba #1"
  nominalPowerW: number;                 // Potencia nominal en Vatios (> 0, ≤ 1 000 000)
  dailyUsageHours: number;               // Horas de operación diaria (0 a 24)
  operationFactor: number;               // Factor de carga: 0.0 a 1.0
  category: 'motor' | 'lighting' | 'hvac' | 'other';
}
```

### 5.3 Lectura de Consumo

```typescript
interface EnergyReading {
  id: string;
  installationId: string;
  timestamp: string;                     // ISO 8601, no puede ser futura
  energyKwh: number;                     // Consumo en kWh (≥ 0)
  powerKw?: number;                      // Potencia activa en kW (opcional)
  voltageV?: number;                     // Voltaje en V (opcional)
  currentA?: number;                     // Corriente en A (opcional)
  dataSource: 'manual' | 'csv' | 'simulated' | 'estimated';
}
```

### 5.4 Anomalía Detectada

```typescript
interface Anomaly {
  id: string;
  readingId: string;
  installationId: string;
  detectedAt: string;                    // ISO 8601
  method: 'zscore' | 'iqr' | 'isolation_forest';
  threshold: number;                     // Umbral o contaminación usados
  score: number;                         // Valor del estadístico
  severity: 'low' | 'medium' | 'high';
  description: string;                   // Texto explicativo con método y umbral
}
```

### 5.5 Escenario de Simulación

```typescript
interface SimulationScenario {
  id: string;
  installationId: string;
  name: string;                          // "Reducción 20% potencia motores"
  createdAt: string;
  baseEquipmentId: string;
  modifiedPowerW?: number;               // Nuevo valor de potencia (opcional)
  modifiedDailyHours?: number;           // Nuevas horas de uso (opcional)
  modifiedTariff?: number;               // Nueva tarifa (opcional)
  periodDays: number;                    // Días del período de análisis
  results: SimulationResults;
}

interface SimulationResults {
  baseEnergyKwh: number;
  simulatedEnergyKwh: number;
  baseCostUsd: number;
  simulatedCostUsd: number;
  baseCo2Kg: number;
  simulatedCo2Kg: number;
  savingsKwh: number;
  savingsUsd: number;
  savingsCo2Kg: number;
  dataSource: 'simulated';               // Siempre 'simulated'
}
```

---

## 6. API del Backend (FastAPI)

### 6.1 Motor Matemático — `POST /api/calculations/`

| Ruta | Body (entrada) | Respuesta |
|------|---------------|-----------|
| `/energy` | `{power_w, time_hours}` | `{energy_kwh, formula_str, units}` |
| `/cost` | `{energy_kwh, tariff_usd_kwh}` | `{cost_usd, formula_str, units}` |
| `/carbon` | `{energy_kwh, emission_factor_kg_kwh}` | `{co2_kg, formula_str, units}` |
| `/power-factor` | `{active_power_w, apparent_power_va}` | `{power_factor, formula_str, units}` |
| `/load-factor` | `{energy_kwh, peak_power_kw, hours}` | `{load_factor, formula_str, units}` |
| `/joule-losses` | `{current_a, resistance_ohm}` | `{losses_w, formula_str, units}` |

**Ejemplo `POST /api/calculations/energy`:**

```json
// Request
{ "power_w": 1500, "time_hours": 8 }

// Response
{
  "energy_kwh": 12.0,
  "formula_str": "E = (P × t) / 1000 = (1500 W × 8 h) / 1000 = 12.0 kWh",
  "units": { "power_w": "W", "time_hours": "h", "energy_kwh": "kWh" }
}
```

### 6.2 Detección de Anomalías — `POST /api/anomalies/detect`

```json
// Request
{
  "readings": [12.0, 11.5, 12.3, 45.8, 11.9, 12.1],
  "method": "zscore",
  "threshold": 3.0
}

// Response
{
  "anomalies": [
    {
      "index": 3,
      "value": 45.8,
      "score": 4.21,
      "severity": "high",
      "description": "Patrón inusual: valor 45.8 kWh supera en 4.21 desviaciones estándar la media de 11.96 kWh. Requiere revisión técnica."
    }
  ],
  "statistics": { "mean": 11.96, "std": 7.97, "threshold_applied": 3.0, "method": "zscore" },
  "warning": null
}
```

> **Nota sobre el caso de prueba Z-score:** Con la serie `[12.0, 11.5, 12.3, 45.8, 11.9, 12.1]`, la media es ≈ 17.6 kWh y la desviación estándar ≈ 13.9 kWh. El valor 45.8 produce z ≈ 2.03, lo que está por debajo del umbral 3.0. Con este conjunto pequeño, el outlier "contamina" la media y la detección falla para umbral = 3.0. El caso de prueba correcto usa series con más observaciones o valores más extremos. Ver `test_anomaly.py` para los casos de prueba verificados independientemente.

### 6.3 Simulación — `POST /api/simulation/compare`

```json
// Request
{
  "installation_id": "...",
  "base_power_w": 1500,
  "modified_power_w": 1200,
  "daily_hours": 8,
  "tariff_usd_kwh": 0.15,
  "emission_factor": 0.233,
  "period_days": 30
}

// Response
{
  "base": { "energy_kwh": 360.0, "cost_usd": 54.0, "co2_kg": 83.9 },
  "simulated": { "energy_kwh": 288.0, "cost_usd": 43.2, "co2_kg": 67.1 },
  "savings": { "energy_kwh": 72.0, "cost_usd": 10.8, "co2_kg": 16.8 },
  "data_source": "simulated"
}
```

---

## 7. Motor Matemático — Fórmulas Corregidas

Todas las funciones del servicio `energy_math.py` operan con las siguientes fórmulas verificadas:

| Función | Fórmula | Restricciones |
|---------|---------|---------------|
| `calc_energy` | `E_kWh = (P_W × t_h) / 1000` | P_W ≥ 0, t_h ≥ 0 |
| `calc_cost` | `C_USD = E_kWh × tariff` | E_kWh ≥ 0, tariff > 0 |
| `calc_carbon` | `CO₂_kg = E_kWh × ef` | E_kWh ≥ 0, ef ≥ 0 |
| `calc_power_factor` | `fp = P_activa_W / P_aparente_VA` | Resultado ∈ [0, 1] |
| `calc_load_factor` | `FC = E_kWh / (P_max_kW × t_h)` | Resultado ∈ [0, 1] |
| `calc_joule_losses` | `P_pérd_W = I_A² × R_Ω` | I_A ≥ 0, R_Ω ≥ 0 |

**Casos de prueba matemáticos de referencia:**

```python
# Energía (fórmula corregida: ÷ 1000)
calc_energy(1500, 8) → 12.0 kWh    # (1500 × 8) / 1000 = 12.0 ✓
calc_energy(1000, 1) → 1.0 kWh     # (1000 × 1) / 1000 = 1.0 ✓
calc_energy(500, 24) → 12.0 kWh    # (500 × 24) / 1000 = 12.0 ✓
calc_energy(0, 8)    → 0.0 kWh     # Válido: equipo apagado ✓
calc_energy(-100, 8) → ValueError  # Potencia negativa ✗

# Costo
calc_cost(12.0, 0.15) → 1.80 USD   # 12.0 × 0.15 = 1.80 ✓
calc_cost(10.0, 0.15) → 1.50 USD   # 10.0 × 0.15 = 1.50 ✓

# Factor de potencia
calc_power_factor(800, 1000)  → 0.8    # ✓
calc_power_factor(1200, 1000) → ValueError  # fp > 1 imposible ✗
calc_power_factor(0, 1000)    → 0.0    # Válido ✓

# CO₂
calc_carbon(12.0, 0.233) → 2.796 kg CO₂  # 12 × 0.233 = 2.796 ✓

# Pérdidas Joule
calc_joule_losses(10.0, 0.5) → 50.0 W  # 10² × 0.5 = 50.0 ✓
```

---

## 8. Detección de Anomalías — Tres Métodos

### 8.1 Z-score

- **Fórmula:** `z = (x − μ) / σ`
- **Umbral por defecto:** `|z| > 3.0`
- **Severidad:** `|z| ∈ [2,3)` → low, `[3,4)` → medium, `≥ 4` → high
- **Requisito de datos:** ≥ 10 lecturas (con menos, retorna advertencia)
- **Limitación conocida:** Con series cortas, los outliers contaminan la media y reducen la sensibilidad del método. Se documenta en la respuesta.

### 8.2 IQR (Rango Intercuartílico)

- **Límites:** `[Q1 − 1.5×IQR, Q3 + 1.5×IQR]`
- **Severidad:** basada en cuántos IQR está el valor fuera del límite
- **Ventaja sobre Z-score:** Más robusto ante outliers en series cortas (usa medianas, no medias)

### 8.3 Isolation Forest

- **Librería:** `sklearn.ensemble.IsolationForest`
- **Parámetro clave:** `contamination` (proporción esperada de anomalías, default 0.05)
- **Salida:** `anomaly_score` (entre -1 y 0; más negativo = más anómalo)
- **Umbral de decisión:** predicción = -1 (anomalía) o +1 (normal)
- **Ventaja:** Detecta anomalías multivariadas y patrones complejos
- **Requisito de datos:** ≥ 20 lecturas recomendado; con menos, se usa `contamination='auto'`

### 8.4 Presentación al usuario

Todas las anomalías se etiquetan como **"patrón inusual — requiere revisión técnica"**. No se utilizan términos como "falla", "error" o "avería" sin validación técnica humana.

---

## 9. Configuración del Entorno Python

```powershell
# Crear entorno virtual usando py (Python 3.14)
py -m venv venv

# Activar (Windows PowerShell)
.\venv\Scripts\Activate.ps1

# Instalar dependencias
pip install fastapi uvicorn pydantic numpy scikit-learn pandas scipy pytest httpx

# Guardar versiones exactas
pip freeze > requirements.txt
```

> **PowerShell Execution Policy:** El sistema tiene `LocalMachine: Restricted`. Para activar el entorno virtual, ejecutar primero:
> `Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser`
> Este comando modifica la política solo para el usuario actual y es reversible. Se solicitará autorización antes de ejecutarlo.

---

## 10. Decisiones Técnicas Clave

| Decisión | Alternativas consideradas | Razón elegida |
|----------|--------------------------|---------------|
| **Next.js 15.3.3** | 14.x, 16.x | 15.3.3 es última estable no deprecada; 15.3.3 tiene CVE abierto; 16.x requiere Node ≥ 20.9 y aún no es LTS |
| **React 19.3.1** | 18.x | Peer dep oficial de Next.js 15; stable desde dic-2024 |
| **Tailwind CSS 4.3.5** | 3.x | Última estable; v4 elimina el archivo de configuración JS, usa directivas CSS |
| **Z-score + IQR + Isolation Forest** | Solo Z-score + IQR | Isolation Forest añade detección multivariada sin labels; solicitado por el supervisor |
| **Fase 1 incluye simulación básica** | Solo en Fase 2 | Requerido para Kiroween; alcance acotado a comparación de un equipo |
| **Fase 1 incluye publicación** | Solo local | Requerido para Kiroween; Vercel (frontend) + Render (backend) son gratuitos |
| **py como invocador de Python** | python, python3 | Única forma disponible en este sistema Windows |
| **React Bits copy-paste** | Paquete npm | React Bits no publica paquete npm centralizado; el método oficial es shadcn CLI o copy-paste |
| **localStorage Fase 1** | Supabase desde inicio | Sin servicios de pago; cero configuración de base de datos para el prototipo |

---

## 11. Configuración de Despliegue (Fase 1)

### Frontend — Vercel

- Conectar repositorio GitHub a Vercel.
- Variable de entorno: `NEXT_PUBLIC_API_URL=https://<tu-backend>.onrender.com`
- Build command: `npm run build` (detectado automáticamente).

### Backend — Render

- Crear Web Service en render.com.
- Build command: `pip install -r requirements.txt`
- Start command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- Variable de entorno: `CORS_ORIGINS=https://<tu-frontend>.vercel.app`

---

## 12. Internacionalización (i18n)

Diccionarios TypeScript en Fase 1, sin dependencias externas:

```typescript
// lib/i18n.ts
export const translations = {
  es: {
    "dashboard.title": "Panel Energético",
    "kpi.total_consumption": "Consumo Total",
    "anomaly.warning": "Patrón inusual — requiere revisión técnica",
    "simulation.label": "SIMULADO",
    // ...
  },
  en: {
    "dashboard.title": "Energy Dashboard",
    "kpi.total_consumption": "Total Consumption",
    "anomaly.warning": "Unusual pattern — requires technical review",
    "simulation.label": "SIMULATED",
    // ...
  }
}
```

---

*Versión 2.0 — Actualizada el 2026-11-24. Aprobada para implementación.*
