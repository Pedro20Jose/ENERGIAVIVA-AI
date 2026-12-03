# Implementation Plan: ENERGIAVIVA AI V8 — recuperación visual y rediseño premium

## Overview

Plan corto en TypeScript/React (Next.js 16.4.6, Tailwind 4.3.3). Reglas para todas las tareas: solo frontend; no modificar backend, contratos de API, la semántica de `lib/api.ts`/`lib/types.ts`, fórmulas ni EHDE; no eliminar funciones ni datos; no añadir dependencias; no copiar código de React Bits; usar solo herramientas nativas de archivos (sin terminal, ni siquiera `echo`); releer cada archivo editado; consultar `frontend/node_modules/next/dist/docs/` antes de usar APIs de Next.js; nada se declara verificado sin el Owner. Cada tarea edita solo los archivos listados. Archivos calientes (`globals.css`, `Layout.tsx`, `page.tsx`, `lib/i18n.ts`) tienen un único dueño por ola.

## Tasks

- [x] 1. Diagnóstico y recuperación estructural
  - [x] 1.1 Corregir la base global: CSS, Layout y enrutado
    - Archivos: `frontend/src/app/globals.css`, `frontend/src/app/layout.tsx`, `frontend/src/components/Layout.tsx`, `frontend/src/app/page.tsx`
    - Auditar y corregir: CSS personalizado fuera de `@layer`, escala de z-index en tokens, `--sidebar-w` según `data-collapsed`, capas `fixed`/`absolute` sin ancestro acotado, `min-w-0` en el área de contenido, transformaciones residuales
    - Corregir `react-hooks/set-state-in-effect` en `Layout.tsx` (~l. 360) con `useSyncExternalStore` o estado derivado, sin desactivar la regla y con HTML idéntico en servidor y primer render de cliente
    - Barra lateral superpuesta con botón accesible por debajo de 1024 px
    - _Requirements: 1.1, 1.2, 1.3, 1.5, 1.6, 1.7, 5.4_

  - [x] 1.2 Corregir componentes compartidos, efectos y contenedores de gráficos
    - Archivos: `frontend/src/components/Card.tsx`, `Button.tsx`, `Input.tsx`, `frontend/src/components/ui/*` (nuevos: `Section`, `Field`, `Select`, `Table`, `Dialog`, `Alert`, `EmptyState`, `LoadingState`), `frontend/src/components/effects/*`, `frontend/src/components/charts/*`
    - `ChartFrame` con `height` obligatorio, `min-w-0` y `EmptyState` del mismo alto; efectos acotados con `relative isolate overflow-hidden` y animando solo `transform`/`opacity`/`filter`
    - Corregir `react-hooks/set-state-in-effect` en `effects/CountUp.tsx` (~l. 77) derivando el valor en render y actualizando estado solo en el callback de `requestAnimationFrame`
    - Mantener las props públicas de `Card`, `Button`, `Input` y de los gráficos existentes
    - _Requirements: 1.1, 1.3, 1.4, 1.5, 1.7, 3.1, 3.3, 3.4_

- [x] 2. Recomposición del Dashboard
  - [x] 2.1 Recomponer el Dashboard en diez secciones ordenadas
    - Archivos: `frontend/src/components/pages/DashboardPage.tsx`, `frontend/src/components/dashboard/*` (nuevos), `frontend/src/lib/i18n/v8.ts` (nuevo), `frontend/src/lib/i18n.ts` (solo importar `v8.ts`)
    - Constante `DASHBOARD_SECTIONS` con el orden de Requirement 2.1 y un componente por sección; cada gráfico en su propia `ChartFrame`; insignia PROYECTADO en ahorro potencial
    - Reservar un `<section>` acotado entre `hero` y `status` para el carrusel (se rellena en 5.2)
    - Solo composición: mismas llamadas a la API, mismos datos demo y mismos cálculos; ninguna cifra nueva
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_

- [x] 3. Checkpoint - Verificación del Dashboard por el Owner
  - Ensure all tests pass, ask the user if questions arise.
  - El Owner revisa Layout y Dashboard en el navegador y ejecuta `npm.cmd run lint` antes de continuar.

- [x] 4. Rediseño de las demás pantallas con el sistema de diseño
  - [x] 4.1 Instalaciones, Equipos y Lecturas
    - Archivos: `frontend/src/components/pages/InstallationsPage.tsx`, `EquipmentPage.tsx`, `ReadingsPage.tsx`
    - Usar `components/ui/*`, `Card`, `Button`, `Input` y `ChartFrame`; tablas con desplazamiento propio; estados vacíos y de carga
    - Reutilizar claves i18n existentes; las claves nuevas imprescindibles se anotan en un comentario `// V8-I18N` para integrarlas en 5.2
    - _Requirements: 3.1, 3.2, 3.3, 3.4_

  - [x] 4.2 Centro IA, Simulación, Optimizador y Recomendaciones
    - Archivos: `frontend/src/components/pages/DiscoveryPage.tsx`, `SimulationPage.tsx`, `OptimizerPage.tsx`, `RecommendationsPage.tsx`
    - Mismas reglas que 4.1; sin cambiar llamadas, parámetros ni resultados de algoritmos
    - _Requirements: 3.1, 3.2, 3.3, 3.4_

  - [x] 4.3 Informes, Ajustes, modo demo y tour guiado
    - Archivos: `frontend/src/components/pages/ReportsPage.tsx`, `reports.module.css`, `SettingsPage.tsx`, `frontend/src/components/demo/*`
    - Mismas reglas que 4.1; `DemoBanner` sin tapar contenido; `GuidedTour` como capa de pantalla completa declarada con foco gestionado
    - _Requirements: 1.1, 3.1, 3.2, 3.3_

- [x] 5. Wordmark Tech Text y carrusel circular originales
  - [x] 5.1 Crear TechText y CircularCarousel
    - Archivos (nuevos): `frontend/src/components/brand/TechText.tsx`, `frontend/src/components/showcase/CircularCarousel.tsx`, `frontend/src/components/showcase/showcaseItems.tsx`
    - TechText en SVG, legible sin interacción y con Reduced_Motion, nombre accesible «ENERGIAVIVA AI», trazo discontinuo por letra bajo el cursor
    - Carrusel con seis tarjetas, ilustraciones SVG originales inline, títulos ES/EN en `showcaseItems.tsx`, enlaces a páginas existentes; funciones puras `snapIndex` y `nextIndex`; arrastre con inercia y ajuste; teclado, clic y táctil; lista desplazable por debajo de 768 px o con Reduced_Motion
    - Implementación original; no copiar código de React Bits
    - _Requirements: 4.2, 4.3, 4.4, 4.5, 4.6, 4.7_

  - [x] 5.2 Integrar en el Dashboard y cerrar i18n
    - Archivos: `frontend/src/components/dashboard/*` (sección hero y contenedor del carrusel), `frontend/src/lib/i18n/v8.ts`, `frontend/src/lib/i18n.ts`, y solo los comentarios `// V8-I18N` de las páginas de 4.x
    - Aplicar TechText solo al título principal; colocar el carrusel en su `<section>` acotado sin solaparse con la rejilla analítica; añadir el título de sección ES/EN
    - _Requirements: 4.1, 4.8, 2.1_

- [x] 6. Pulido de animaciones, responsividad y revisión estática
  - [x] 6.1 Ajustar animaciones y breakpoints y revisar todo el frontend
    - Archivos: `frontend/src/app/globals.css`, `frontend/src/components/Layout.tsx`, `frontend/src/app/page.tsx`, `frontend/src/components/effects/*`; correcciones puntuales en otros archivos de `frontend/src/components/` solo si la revisión detecta un fallo
    - Conservar Aurora, Spotlight Card, Electric Border, Count Up, Blur Text, Animated List, Glass, Shimmer Skeleton y Scanline Loader donde aporten valor; Reduced_Motion muestra el estado final
    - Revisar 360, 390, 768, 1024, 1280, 1440 y 1920 px: sin desplazamiento horizontal, barra lateral operativa, carrusel adaptado
    - Revisión estática de Correctness Properties 1–7 del diseño y de las restricciones globales (sin cambios en backend, API, tipos ni dependencias)
    - _Requirements: 1.5, 5.1, 5.2, 5.3, 5.4_

- [ ] 7. Final checkpoint - Verificación técnica y visual del Owner
  - Ensure all tests pass, ask the user if questions arise.
  - El Owner ejecuta en `frontend/`: `npm.cmd exec tsc -- --noEmit`, `npm.cmd run lint`, `npm.cmd run build`; en `backend/`: `.\venv\Scripts\python.exe -m pytest -q`; y aprueba el resultado visual.
  - _Requirements: 6.1_

- [~] 8. Escribir `INFORME_TECNICO_V8.md`
  - Archivo (nuevo): `INFORME_TECNICO_V8.md` en la raíz del repositorio
  - Informe breve: causas encontradas y corregidas, cambios por pantalla, piezas originales nuevas y lista de comprobaciones del Owner; solo resultados que el Owner haya comunicado, sin inventar ninguno
  - _Requirements: 6.2_

## Notes

- No hay sub-tareas de pruebas de propiedades: el frontend no tiene ejecutor de pruebas y V8 no permite dependencias nuevas. Las propiedades del diseño se comprueban en 6.1 por revisión estática y en las tareas 3 y 7 por el Owner.
- 4.1, 4.2, 4.3 y 5.1 editan conjuntos de archivos disjuntos y pueden ejecutarse en paralelo.
- `lib/i18n.ts` solo se edita en 2.1 y 5.2; `globals.css`, `Layout.tsx` y `page.tsx` solo en 1.1 y 6.1.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["3"] },
    { "id": 3, "tasks": ["4.1", "4.2", "4.3", "5.1"] },
    { "id": 4, "tasks": ["5.2"] },
    { "id": 5, "tasks": ["6.1"] },
    { "id": 6, "tasks": ["7"] },
    { "id": 7, "tasks": ["8"] }
  ]
}
```
