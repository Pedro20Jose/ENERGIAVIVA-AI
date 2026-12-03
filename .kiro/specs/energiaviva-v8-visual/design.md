# Design Document: ENERGIAVIVA AI V8 — recuperación visual y rediseño premium

## Overview

V8 corrige las causas estructurales de los fallos visuales, recompone el Dashboard, unifica el estilo de todas las pantallas y añade dos piezas originales (wordmark Tech Text y carrusel circular 3D). Todo el trabajo ocurre en `frontend/src`. No se tocan backend, `lib/api.ts`, la semántica de `lib/types.ts`, fórmulas ni EHDE. No se añaden dependencias: las piezas nuevas usan React 19, SVG, CSS y Tailwind 4.

## Architecture

```mermaid
graph TD
  G[app/globals.css<br/>tokens + @layer base/components] --> L[Layout.tsx]
  L --> P[app/page.tsx router]
  P --> D[DashboardPage]
  P --> O[Otras páginas]
  D --> DS[components/dashboard/*]
  D --> TT[brand/TechText.tsx]
  D --> CC[showcase/CircularCarousel.tsx]
  O --> UI[components/ui/* primitivos]
  DS --> CF[charts/ChartFrame]
```

### Causas a corregir (fase 1)

| Síntoma | Causa probable | Corrección |
|---|---|---|
| Capas que invaden secciones | `absolute`/`fixed` sin ancestro `relative` acotado; `z-index` sin contexto de apilamiento | `relative isolate overflow-hidden` en el contenedor del efecto; escala de z-index en tokens (`--z-bg`, `--z-content`, `--z-sidebar`, `--z-overlay`, `--z-dialog`) |
| Gráficos fuera de la tarjeta | `ResponsiveContainer` con padre sin alto; hijos flex/grid sin `min-w-0` | `ChartFrame` con `height` obligatorio y `min-w-0`; grids con `minmax(0,1fr)` |
| Contenido bajo la barra lateral | margen fijo distinto del ancho colapsable | variable CSS `--sidebar-w` fijada por `data-collapsed` en `Layout`; el contenido usa `lg:pl-[var(--sidebar-w)]` |
| Utilidades Tailwind sin efecto | CSS personalizado fuera de capas en `globals.css` | mover reglas a `@layer base` / `@layer components` |
| Elementos desplazados tras animar | transformaciones residuales y animación de `width/height/top` | animar solo `transform`/`opacity`/`filter`; `will-change` solo durante la animación |

### Errores ESLint `react-hooks/set-state-in-effect`

- `Layout.tsx` (~l. 360): el estado inicial leído en un efecto (p. ej. preferencia de barra colapsada o montaje) se sustituye por `useSyncExternalStore` con `getServerSnapshot` estable, o por estado derivado durante el render. El servidor y el primer render del cliente producen el mismo HTML.
- `effects/CountUp.tsx` (~l. 77): el `setState` síncrono en el efecto se elimina. El valor visible se deriva del render (`reducedMotion ? to : animado`) y la animación actualiza el estado solo dentro del callback de `requestAnimationFrame`.

## Components and Interfaces

### Primitivos del Design_System (`components/ui/`)

`Section`, `Field`, `Select`, `Table` (envoltorio `overflow-x-auto`), `Dialog`, `Alert`, `EmptyState`, `LoadingState`. `Card`, `Button` e `Input` existentes se ajustan a los mismos tokens sin cambiar sus props públicas.

```tsx
// components/charts/ChartFrame.tsx (contrato V8)
interface ChartFrameProps {
  title: string;
  height: number;            // alto fijo en px, obligatorio
  empty?: boolean;           // muestra EmptyState con el mismo alto
  children: React.ReactNode; // ResponsiveContainer
}
```

### Dashboard (`components/dashboard/`)

```tsx
export const DASHBOARD_SECTIONS = [
  "hero", "status", "kpis", "consumption", "byEquipment",
  "byInstallation", "aiFindings", "savingsProjected", "impact", "shortcuts",
] as const;
```

`DashboardPage` recorre `DASHBOARD_SECTIONS` y delega en un componente por sección. Los datos se obtienen con las mismas llamadas y cálculos actuales. La sección `savingsProjected` muestra la insignia PROYECTADO. `Circular_Carousel` se coloca entre `hero` y `status` en un `<section>` propio, fuera de la rejilla analítica.

### TechText (`components/brand/TechText.tsx`)

SVG con un `<text>` por letra (`aria-hidden`) más un `<h1>` con el texto real (visualmente oculto o el propio `<text>` dentro de `<title>`). Al entrar el puntero en una letra se cambia su clase a trazo (`fill: transparent; stroke-dasharray`); al salir se restaura. Con Reduced_Motion no hay transición. Sin canvas.

### CircularCarousel (`components/showcase/CircularCarousel.tsx`, `showcaseItems.tsx`)

```tsx
interface ShowcaseItem {
  id: string;
  title: { es: string; en: string };
  href: PageId;              // página relacionada existente
  Illustration: () => JSX.Element; // SVG original inline
}
const STEP = 360 / 6;
function snapIndex(angle: number, velocity: number): number; // pura
function nextIndex(i: number, delta: number): number;        // (i + delta) mod 6, pura
```

- Escritorio: contenedor `relative overflow-hidden` con `perspective`; cada tarjeta `rotateY(i*STEP) translateZ(r)` y una ligera curvatura con `rotateY` parcial por mitad.
- Arrastre con Pointer Events y `setPointerCapture`; inercia con `requestAnimationFrame` y fricción; al soltar se ajusta a `snapIndex`.
- Teclado: el anillo es un `role="group"` con `aria-roledescription="carrusel"`; flechas cambian índice; Enter/clic enfoca y abre el enlace.
- `< 768 px` o Reduced_Motion: lista con `overflow-x-auto snap-x`, sin 3D.

### i18n

Las claves nuevas van en `lib/i18n/v8.ts`, importado desde `lib/i18n.ts` siguiendo el patrón de `optimizer.ts`, `recommendations.ts` y `reports.ts`.

## Data Models

No hay modelos de datos nuevos. `ShowcaseItem` es contenido estático. Los tipos de `lib/types.ts` no cambian.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

El frontend no tiene ejecutor de pruebas y V8 no puede añadir dependencias, así que estas propiedades se comprueban por revisión estática y en la verificación del Owner. `snapIndex` y `nextIndex` se escriben como funciones puras para facilitar pruebas futuras.

### Property 1: Orden canónico del Dashboard

For any estado de datos (con o sin datos, demo o API), las secciones renderizadas del Dashboard siguen exactamente el orden de `DASHBOARD_SECTIONS`.

**Validates: Requirements 2.1**

### Property 2: Alto estable de los gráficos

For any Chart_Card, el alto renderizado es igual a su `height` declarado tanto con datos como en estado vacío.

**Validates: Requirements 1.4, 2.2, 2.5**

### Property 3: Sin cifras inventadas

For any valor numérico mostrado en el Dashboard, su origen es la API, los datos demo existentes o un cálculo ya presente en el Frontend.

**Validates: Requirements 2.4**

### Property 4: Contraste de tokens

For any par de tokens de texto y fondo del Design_System, la relación de contraste es al menos 4.5:1 (texto normal) o 3:1 (texto grande).

**Validates: Requirements 3.3**

### Property 5: Texto accesible del wordmark

For any estado del puntero y de Reduced_Motion, el nombre accesible del Tech_Text es «ENERGIAVIVA AI», y pasar el puntero sobre una letra y retirarlo deja esa letra en su estado original.

**Validates: Requirements 4.2, 4.3**

### Property 6: Ajuste y navegación del carrusel

For any ángulo y velocidad al soltar, `snapIndex` devuelve un índice entre 0 y 5 cuyo ángulo es múltiplo de 60°; for any índice inicial y secuencia de flechas, el índice enfocado es `(inicio + desplazamiento neto) mod 6`.

**Validates: Requirements 4.5, 4.6**

### Property 7: Animaciones sin efecto en el layout

For any efecto animado, solo cambian `transform`, `opacity` o `filter`, y con Reduced_Motion se muestra directamente el estado final.

**Validates: Requirements 1.5, 5.1, 5.2**

## Error Handling

- Sin datos o error de API: `EmptyState`/`Alert` dentro de la tarjeta, con el mismo alto.
- Ilustración SVG que falla: la tarjeta muestra título y enlace.
- Puntero no disponible: el carrusel funciona con teclado y la lista de reserva.

## Testing Strategy

- Revisión estática por cada tarea: posicionamiento, `min-w-0`, alturas de `ChartFrame`, capas CSS, propiedades animadas y Reduced_Motion.
- Verificación del Owner: `npm.cmd exec tsc -- --noEmit`, `npm.cmd run lint`, `npm.cmd run build` en `frontend/`; `.\venv\Scripts\python.exe -m pytest -q` en `backend/`; inspección visual en 360, 390, 768, 1024, 1280, 1440 y 1920 px.
- No se añaden pruebas de propiedades porque no hay ejecutor de pruebas en el frontend ni se permiten dependencias nuevas.
