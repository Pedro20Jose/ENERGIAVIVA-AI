# ENERGIAVIVA AI — Descripción del proyecto (ES)

## Elevator pitch

ENERGIAVIVA AI convierte lecturas de energía simples en hallazgos explicados. Su motor híbrido, EHDE, cose estadística robusta, un detector de aprendizaje automático no supervisado, reglas de ingeniería eléctrica y el contexto operativo declarado. Dice qué parece inusual y por qué, con qué nivel de evidencia y qué conviene simular después. Nunca afirma una falla confirmada.

## Problema

Muchos hogares, comercios e industrias pequeñas no tienen más medición que la factura o algunas lecturas manuales. Cuando el consumo sube, las opciones habituales se quedan cortas:

- **Las alarmas estadísticas** (Z-score, IQR) marcan cualquier valor inusual, incluido un turno extra legítimo o una prueba de mantenimiento declarada.
- **El aprendizaje automático de caja negra** marca puntos como anómalos sin decir por qué ni dar una razón física que un técnico pueda comprobar.
- **Las reglas de ingeniería** (relación de carga, factor de potencia, pérdidas Joule) necesitan las variables adecuadas y rara vez se conectan con los datos.

El resultado son falsas alarmas que se terminan ignorando o puntuaciones opacas en las que nadie confía. Además, el ahorro de varias medidas suele sumarse medida por medida, lo que produce doble conteo.

## Solución

Una plataforma web (frontend Next.js + backend FastAPI) en la que la persona usuaria registra instalaciones, equipos y lecturas, o carga una demo sintética reproducible, y después:

1. **Calcula** energía, costo y CO₂ en el backend con fórmulas y unidades explícitas.
2. **Descubre** patrones con el EHDE (página Centro IA): cada lectura recibe una clasificación (`statistical_anomaly`, `physical_deviation`, `operating_regime_change`, `possible_inefficiency`, `insufficient_information` o sin hallazgo), un nivel de evidencia ordinal, los métodos que coinciden (un recuento, no una probabilidad), la calidad de datos, causas posibles y limitaciones.
3. **Simula** medidas de mejora (nueve tipos) frente a un escenario base sin doble conteo del ahorro.
4. **Optimiza** sobre un conjunto discreto de medidas candidatas dentro del presupuesto y los límites de operación, y declara que el resultado es el mejor *dentro del conjunto evaluado*, no un óptimo global.
5. **Recomienda** acciones trazables a un hallazgo o simulación, con aviso de personal cualificado para intervenciones eléctricas peligrosas.
6. **Informa** con exportación CSV y un informe imprimible (diálogo de impresión del navegador) que separa datos reales, sintéticos y proyectados.

La interfaz está disponible en español e inglés.

## Innovación

- **Motor híbrido explicable (EHDE).** Cuatro familias de evidencia (estadística, aprendizaje automático, física y contexto) se normalizan primero a una escala común [0, 1] anclada al umbral de decisión de cada método (0,5 exactamente en el umbral) y luego se fusionan con pesos documentados como hipótesis. Nunca se mezclan puntuaciones crudas de escalas incompatibles. Cada hallazgo incluye la contribución de cada familia.
- **El contexto cambia la conclusión.** Una desviación que coincide con un cambio de régimen declarado se clasifica como `operating_regime_change`, no como anomalía. Superar el límite físico sigue teniendo precedencia sobre el contexto.
- **Incertidumbre honesta.** Con datos insuficientes el motor responde `insufficient_information`. `confirmed_fault` siempre es falso y `demonstrated_causes` siempre está vacío porque el sistema no recibe evidencia independiente.
- **Simulador sin doble conteo.** Las medidas de energía se aplican en un orden canónico fijo sobre el consumo remanente: la contribución de cada medida es incremental y la suma de contribuciones es el ahorro total. La corrección del factor de potencia no reduce la energía activa.
- **Optimizador discreto con alcance declarado.** Enumeración exhaustiva de hasta 2¹⁰ − 1 combinaciones, cada una evaluada con el simulador real, con ranking determinista y desempates explícitos.
- **Recomendaciones trazables.** Cada recomendación referencia el hallazgo o la simulación de la que proviene e indica qué información adicional la confirmaría.
- **Explicaciones deterministas.** No se usa IA generativa ni APIs de pago para redactar explicaciones.

## Arquitectura

```
Frontend — Next.js 16 + React 19 + Recharts (frontend/)
  Páginas: Dashboard · Instalaciones · Equipos · Consumos · Centro IA (EHDE)
           · Simulación · Optimizador · Recomendaciones · Informes · Modo demo
  lib/api.ts (cliente tipado) · lib/storage.ts (localStorage, demo separado
  de los datos reales) · lib/i18n.ts (ES/EN) · lib/report.ts (CSV + impresión)
        │  HTTP/JSON
        ▼
Backend — FastAPI + NumPy + SciPy + scikit-learn + Pydantic (backend/)
  energy_math.py   energía, costo, CO₂, factor de potencia, factor de carga, I²R
  anomaly.py       Z-score, IQR, Isolation Forest (random_state=42)
  statistics.py    mediana, MAD, Z robusto, tendencia, línea base
  physics.py       relación de carga, FP, pérdidas Joule, eficiencia (solo si hay variables)
  context.py       horario, régimen, mantenimiento, eventos declarados
  fusion.py        normalización, calidad de datos, fusión ponderada, evidencia
  ehde.py          orquestador → hallazgos explicados
  simulation.py    escenarios, 9 medidas, sin doble conteo
  optimization.py  búsqueda discreta con restricciones
  recommendations.py  recomendaciones trazables
  demo_generator.py   datasets sintéticos con semilla y verdad fundamental separada
```

Endpoints añadidos en V7: `POST /api/ehde/analyze`, `POST /api/simulation/compare`, `POST /api/simulation/scenario`, `POST /api/optimization/optimize`, `POST /api/recommendations/generate`, `GET /api/demo/dataset`. Los endpoints originales `POST /api/calculations/*` y `POST /api/anomalies/detect` conservan su comportamiento.

## Cómo funciona (recorrido de la demo)

El recorrido guiado de la aplicación tiene seis pasos (explorar datos, ejecutar el análisis híbrido, entender los hallazgos, simular una mejora, comparar alternativas, visualizar el impacto). El recorrido siguiente lo sigue y luego continúa por Optimizador, Recomendaciones e Informes.

1. **Dashboard → Cargar demo.** Se carga un dataset sintético con semilla fija, rotulado como sintético. No se precargan resultados de detección.
2. **Centro IA con el compresor.** La persona usuaria ejecuta el análisis híbrido EHDE sobre el caso industrial del compresor.
3. **Hallazgos explicados.** Las tarjetas muestran clasificación, nivel de evidencia, valor observado frente al esperado, métodos que coinciden, contexto y causas posibles, rotulados como patrones que requieren revisión técnica.
4. **Simulación.** Se simula una medida sugerida (por ejemplo, menos horas de operación fuera del horario declarado). Todo resultado se marca como PROYECTADO.
5. **Optimizador.** Se ordenan las medidas candidatas dentro de un presupuesto.
6. **Recomendaciones.** Lista priorizada, cada elemento enlazado a su origen.
7. **Informe.** Informe imprimible que separa datos reales, sintéticos y proyectados.

## Estado de verificación

- Verificado por la propietaria mediante ejecución: suite de pruebas del backend (2 628 pruebas aprobadas, 0 fallidas, 1 advertencia), `tsc --noEmit`, ESLint y `next build` correctos.
- Implementado pero sin recorrer aún en navegador: [PENDIENTE: recorrido end-to-end en navegador por la propietaria].
- Experimento comparativo, ejecutado por la propietaria con datos sintéticos (semillas de evaluación 100–129: 30 semillas, 25 200 lecturas evaluadas). Precisión / exhaustividad / F1: Z-score 0,225 / 0,030 / 0,054; IQR 0,054 / 0,022 / 0,032; Isolation Forest 0,165 / 0,083 / 0,110; EHDE 0,103 / 0,286 / 0,151 (TP 770, FP 6 721, TN 15 784, FN 1 925). El EHDE original tenía muchos falsos positivos: marcaba todas las lecturas de refrigeración, las variaciones legítimas y los cambios de régimen declarados. La reproducción de 100–129 coincide (MATCH en los cuatro métodos). Evaluación final en las semillas 130–159 (25 200 lecturas evaluadas, cobertura 99,6 %), F1: Z-score 0,053; IQR 0,031; Isolation Forest 0,111; EHDE original 0,154 (regla original) y 0,158 (regla revisada); EHDE corregido 0,700 (regla original) y 0,745 (regla revisada; TP 2 516, FP 1 524, TN 20 966, FN 194). El cambio de regla tiene un efecto mínimo; la mejora viene de las correcciones del EHDE (factor de potencia persistente a nivel de equipo, eficiencia frente a su propia línea base, régimen declarado fuera de horario). No se afirma superioridad universal. Límites: un único generador sintético del proyecto, correcciones diseñadas conociendo sus escenarios, regla de verdad fundamental elegida, muestra pequeña y sin validación con datos industriales reales. Detalle: [`docs/EHDE_METHOD.md`](../docs/EHDE_METHOD.md) §9.

## Enlaces

- Repositorio: [PENDIENTE: URL del repositorio público]
- Video demo: [PENDIENTE: URL del video]
- Despliegue (opcional): [PENDIENTE: URL de despliegue, si se publica]
- Detalle del método: [`docs/EHDE_METHOD.md`](../docs/EHDE_METHOD.md)
- Licencia: borrador MIT en `LICENSE`, [PENDIENTE: aprobación de la licencia por la propietaria]
