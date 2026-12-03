# Requirements Document

## Introduction

ENERGIAVIVA AI V8 recupera la calidad visual del frontend tras el rechazo del resultado de V7 en la inspección del propietario (componentes superpuestos, gráficos fuera de sus contenedores, textos y botones desplazados, espacio vacío excesivo, contraste débil y 2 errores de ESLint). V8 es exclusivamente de frontend (`frontend/`, Next.js 16.4.6, React 19.3, Tailwind 4.3.3, recharts 2.15.4). No cambia backend, contratos de API, la semántica de `lib/api.ts` y `lib/types.ts`, fórmulas ni el comportamiento de EHDE. No añade dependencias npm ni elimina funciones o datos. El wordmark «Tech Text» y el carrusel circular 3D son implementaciones originales bajo la licencia MIT del proyecto; no se copia código de React Bits.

## Glossary

- **Frontend**: aplicación Next.js en `frontend/src`.
- **Layout**: componente `frontend/src/components/Layout.tsx` (barra lateral, cabecera y área de contenido).
- **Dashboard**: página `frontend/src/components/pages/DashboardPage.tsx`.
- **Design_System**: tokens de `app/globals.css` y los componentes compartidos `Card`, `Button`, `Input` y los primitivos nuevos de formulario, tabla, diálogo, alerta y carga.
- **Chart_Card**: tarjeta que contiene un único gráfico recharts con alto fijo declarado.
- **Tech_Text**: wordmark original del título principal «ENERGIAVIVA AI» cuyas letras se convierten en trazos vectoriales discontinuos bajo el cursor.
- **Circular_Carousel**: sección original «Inteligencia energética sin límites» / «Energy intelligence without limits» con seis tarjetas en un anillo 3D.
- **Reduced_Motion**: preferencia del sistema `prefers-reduced-motion: reduce`.
- **Breakpoints_V8**: anchos de viewport 360, 390, 768, 1024, 1280, 1440 y 1920 px.
- **Owner**: propietario del proyecto; es la única persona que declara un resultado como verificado.

## Requirements

### Requirement 1: Recuperación estructural

**User Story:** Como propietario, quiero que ningún elemento se superponga, desborde o invada otra sección, para que la aplicación sea presentable.

#### Acceptance Criteria

1. THE Frontend SHALL contener cada capa con posición `absolute` o `fixed` dentro de un ancestro posicionado y acotado, salvo las capas de pantalla completa declaradas (fondo, diálogo, tour guiado).
2. THE Layout SHALL desplazar el área de contenido según el ancho real de la barra lateral en sus estados expandido y colapsado.
3. THE Frontend SHALL aplicar `min-w-0` a cada hijo flex o grid que contenga gráficos, tablas o texto largo.
4. THE Frontend SHALL renderizar cada `ResponsiveContainer` de recharts dentro de un padre con alto explícito y estable.
5. THE Frontend SHALL restringir los efectos visuales a propiedades que no alteran el flujo del documento (`transform`, `opacity`, `filter`), sin transformaciones residuales tras la animación.
6. THE Design_System SHALL definir el CSS personalizado de `globals.css` en capas que no anulen las utilidades de Tailwind 4.
7. THE Frontend SHALL pasar `npm run lint` sin errores `react-hooks/set-state-in-effect` en `Layout.tsx` y `effects/CountUp.tsx`, sin desactivar la regla y manteniendo el mismo HTML en servidor y cliente durante la hidratación.

### Requirement 2: Recomposición del Dashboard

**User Story:** Como propietario, quiero un Dashboard ordenado y legible, para presentar el producto en la competición.

#### Acceptance Criteria

1. THE Dashboard SHALL mostrar las secciones en este orden: (1) presentación ENERGIAVIVA AI, (2) estado de conexión y contexto activo, (3) KPIs principales, (4) consumo en el tiempo, (5) distribución por equipo, (6) distribución por instalación, (7) hallazgos del Centro IA, (8) ahorro potencial, (9) impacto económico y ambiental, (10) accesos directos a las funciones principales.
2. THE Dashboard SHALL colocar cada gráfico dentro de su propia Chart_Card.
3. THE Dashboard SHALL etiquetar la sección de ahorro potencial como PROYECTADO.
4. THE Dashboard SHALL mostrar únicamente valores obtenidos de la API, del modo demo existente o de cálculos ya existentes en el Frontend.
5. IF una fuente de datos de una sección no tiene datos, THEN THE Dashboard SHALL mostrar un estado vacío dentro de la misma tarjeta con el mismo alto reservado.

### Requirement 3: Sistema de diseño compartido en todas las pantallas

**User Story:** Como usuario, quiero que todas las pantallas compartan un mismo estilo, para usar la aplicación sin confusión.

#### Acceptance Criteria

1. THE Design_System SHALL proporcionar estilos comunes para formularios, tablas, gráficos, botones, selects, diálogos, alertas y estados de carga.
2. THE Frontend SHALL aplicar el Design_System a Instalaciones, Equipos, Lecturas, Centro IA, Simulación, Optimizador, Recomendaciones, Informes, Ajustes, modo demo y tour guiado.
3. THE Design_System SHALL usar pares de color de texto y fondo con contraste mínimo de 4.5:1 para texto normal y 3:1 para texto grande.
4. WHEN una tabla supera el ancho de su tarjeta, THE Frontend SHALL desplazar la tabla horizontalmente dentro de su propio contenedor.

### Requirement 4: Wordmark Tech Text y carrusel circular

**User Story:** Como propietario, quiero un título y una sección visual memorables y originales, para diferenciar la presentación.

#### Acceptance Criteria

1. THE Tech_Text SHALL aplicarse solo al título principal «ENERGIAVIVA AI».
2. WHILE no hay interacción del puntero o Reduced_Motion está activo, THE Tech_Text SHALL mostrar el texto completo y legible, expuesto como texto accesible.
3. WHEN el puntero pasa sobre una letra del Tech_Text, THE Tech_Text SHALL dibujar esa letra como trazo vectorial discontinuo y restaurarla al salir el puntero.
4. THE Circular_Carousel SHALL mostrar seis tarjetas: motores eléctricos industriales, sistemas de bombeo, compresores industriales, energía renovable, eficiencia energética residencial e IA aplicada a la energía, cada una con ilustración SVG original, título en español e inglés y enlace a una función relacionada.
5. WHEN el usuario arrastra el Circular_Carousel, THE Circular_Carousel SHALL girar con inercia y ajustarse a la tarjeta más cercana al soltar.
6. WHEN el usuario hace clic en una tarjeta, pulsa Enter sobre ella o usa las flechas del teclado, THE Circular_Carousel SHALL enfocar la tarjeta correspondiente.
7. WHERE Reduced_Motion está activo o el viewport mide menos de 768 px, THE Circular_Carousel SHALL mostrar las seis tarjetas como lista desplazable sin rotación 3D.
8. THE Circular_Carousel SHALL renderizarse en su propio contenedor acotado, separado de las secciones analíticas del Dashboard.

### Requirement 5: Animaciones y responsividad

**User Story:** Como usuario, quiero animaciones discretas y una interfaz que funcione en cualquier pantalla, para usarla en móvil y escritorio.

#### Acceptance Criteria

1. THE Frontend SHALL conservar Aurora, Spotlight Card, Electric Border, Count Up, Blur Text, Animated List, Glass, Shimmer Skeleton y Scanline Loader donde aporten valor, sin que alteren la posición ni el tamaño de otros elementos.
2. WHILE Reduced_Motion está activo, THE Frontend SHALL mostrar el estado final de cada animación sin movimiento.
3. WHEN el viewport tiene cualquiera de los Breakpoints_V8, THE Frontend SHALL renderizar cada pantalla sin desplazamiento horizontal de la página.
4. WHEN el viewport mide menos de 1024 px, THE Layout SHALL mostrar la barra lateral como panel superpuesto que se abre y cierra con un botón accesible.

### Requirement 6: Verificación final

**User Story:** Como propietario, quiero verificar V8 yo mismo, para aprobarlo con evidencia real.

#### Acceptance Criteria

1. THE Frontend SHALL quedar listo para que el Owner ejecute `npm.cmd exec tsc -- --noEmit`, `npm.cmd run lint` y `npm.cmd run build` en `frontend/`, y `.\venv\Scripts\python.exe -m pytest -q` en `backend/`.
2. THE informe `INFORME_TECNICO_V8.md` SHALL describir los cambios de V8 y la lista de comprobaciones del Owner, sin declarar resultados no ejecutados por el Owner.
