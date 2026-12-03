# Requirements Document

## Introduction

ENERGIAVIVA AI **V7 — versión de competencia (Kiroween 2026, categoría Frankenstein)** es la evolución de la plataforma web de inteligencia energética existente. La categoría *Frankenstein* celebra la combinación de piezas heterogéneas en un organismo coherente: en este proyecto se unen un motor matemático de ingeniería energética, métodos estadísticos clásicos, aprendizaje automático no supervisado y razonamiento físico determinista dentro de un único "motor híbrido de descubrimiento energético" (EHDE).

El sistema ya cuenta con una base funcional: un backend FastAPI con motor de cálculo (energía, costo, carbono, factor de potencia, factor de carga, pérdidas Joule) y detección de anomalías (Z-score, IQR, Isolation Forest) respaldado por 72 pruebas que aprueban, y un frontend Next.js con gestión de instalaciones y equipos. V7 repara la integración incompleta, añade el motor híbrido explicable, un simulador de escenarios, un optimizador, un generador de recomendaciones, un modo demo reproducible, visualizaciones avanzadas, diseño premium, internacionalización completa y preparación de despliegue, sin romper la base verificada.

Este documento define QUÉ debe lograr V7. El CÓMO se detalla en `design.md`. El alcance NO incluye autenticación, aplicaciones móviles nativas, pagos, infraestructura empresarial ni integraciones IoT. No se publican sitios ni se crean cuentas externas durante la implementación; solo se preparan los artefactos de despliegue.

### Restricciones globales de implementación (contexto, no criterios de aceptación)

- No se añaden dependencias nuevas (backend ni frontend). Las pruebas de estilo "propiedad" usan `pytest` con `parametrize` y entradas aleatorias con semilla fija; no se usa Hypothesis.
- No se modifica el comportamiento de las funciones ni de los endpoints existentes del backend; las 72 pruebas actuales deben seguir aprobando.
- El backend se ejecuta con `backend\venv\Scripts\python.exe`; el frontend con `npm.cmd`. La ejecución de pruebas y servidores la realiza manualmente la persona propietaria.
- Next.js 16 introduce cambios incompatibles; antes de escribir código de frontend se consultan las guías en `node_modules/next/dist/docs/`.

## Glossary

- **Platform**: La plataforma ENERGIAVIVA AI en su conjunto (Frontend + Backend).
- **Frontend**: La aplicación Next.js 16 ubicada en `frontend/`.
- **Backend**: La aplicación FastAPI ubicada en `backend/`.
- **Calculation_Engine**: El servicio existente `backend/app/services/energy_math.py` (cálculos deterministas de energía, costo, carbono, factor de potencia, factor de carga y pérdidas Joule). Cada función retorna `{result, formula_str, units}`.
- **Anomaly_Detector**: El servicio existente `backend/app/services/anomaly.py` (métodos `detect_zscore`, `detect_iqr`, `detect_isolation_forest`).
- **Units_Module**: Nuevo módulo de normalización de unidades que convierte entre vatios (W) y kilovatios (kW) y valida valores numéricos.
- **Statistics_Module**: Nuevo módulo estadístico (mediana, desviación estándar, MAD, Z robusto, tendencia temporal, línea base de comportamiento).
- **Physics_Module**: Nuevo módulo de razonamiento físico (relación entre lectura, potencia nominal, horas, régimen, factor de potencia, factor de carga, pérdidas Joule, eficiencia).
- **Context_Module**: Nuevo módulo de contexto (tipo de equipo, horario, nivel de carga, estado de operación, actividad, mantenimiento, notas).
- **Fusion_Module**: Nuevo módulo que fusiona las señales de los módulos anteriores en un hallazgo explicable con nivel de evidencia.
- **EHDE** (*ENERGIAVIVA Hybrid Energy Discovery Engine*): El motor híbrido que orquesta Statistics_Module, Anomaly_Detector, Physics_Module, Context_Module y Fusion_Module.
- **Simulator**: Nuevo servicio de simulación de escenarios "¿qué pasa si...?".
- **Optimizer**: Nuevo servicio de optimización sobre un conjunto discreto de alternativas evaluadas.
- **Recommendation_Engine**: Nuevo servicio que deriva recomendaciones de los hallazgos del EHDE y de las simulaciones.
- **Demo_Generator**: Nuevo generador de conjuntos de datos sintéticos reproducibles con semilla fija (backend), compartido por el modo demo y el experimento de validación.
- **Report_Module**: Componentes de frontend para exportar CSV e imprimir un informe energético con el diálogo del navegador.
- **Storage_Layer**: La abstracción de `localStorage` del frontend (`frontend/src/lib/storage.ts`).
- **API_Client**: El cliente HTTP tipado del frontend (`frontend/src/lib/api.ts`).
- **Installation**: Instalación física que agrupa equipos; posee tarifa eléctrica y factor de emisión configurables.
- **Equipment**: Equipo registrado dentro de una instalación; posee potencia nominal.
- **Energy_Reading**: Lectura de consumo asociada a un equipo.
- **Finding**: Resultado del EHDE para un equipo/período, con clasificación, evidencia y explicación.
- **Classification**: Una de: `statistical_anomaly`, `physical_deviation`, `operating_regime_change`, `possible_inefficiency`, `insufficient_information`.
- **Evidence_Level**: Nivel de evidencia de un Finding: `low`, `medium`, `high`, `insufficient`.
- **Data_Quality**: Evaluación de disponibilidad y calidad de datos de entrada de un análisis.
- **Nominal_Power**: Potencia nominal del equipo en W (dato de placa).
- **Measured_Power**: Potencia medida en una lectura, en W.
- **Active_Power**: Potencia activa en W, usada para factor de potencia solo si existe potencia aparente.
- **Example_Value**: Valor precargado (tarifa o factor de emisión) etiquetado explícitamente como ejemplo editable, nunca presentado como dato real.
- **Measured_Data / Calculated_Data / Simulated_Data / Projected_Data**: Las cuatro procedencias de un dato que la interfaz debe distinguir.

## Requirements

### Requirement 1: Reparación de la integración y navegación

**User Story:** Como persona usuaria, quiero que todas las páginas implementadas estén conectadas y navegables, para usar la aplicación completa sin pantallas vacías ni marcadores de posición.

#### Acceptance Criteria

1. WHEN la persona usuaria selecciona `/equipment`, `/readings` o `/discovery` en la navegación, THE Frontend SHALL renderizar la página funcional correspondiente en lugar de un marcador de posición.
2. THE Frontend SHALL exponer rutas navegables para dashboard, instalaciones, equipos, lecturas, descubrimiento (EHDE), simulación y reportes.
3. WHEN la persona usuaria registra una instalación, un equipo o una lectura, THE Storage_Layer SHALL persistir el registro en `localStorage` y THE Frontend SHALL reflejar el cambio sin recargar la página.
4. WHERE un elemento de navegación corresponde a una función aún no implementada, THE Frontend SHALL marcarlo como no disponible sin permitir su activación.
5. WHILE el archivo `frontend/src/components/pages/ReadingsPage.tsx` contenga literales de plantilla vacíos o identificadores corruptos, THE Frontend SHALL ser corregido para mostrar etiquetas de equipo, identificadores y mensajes de error completos.

### Requirement 2: Contratos Frontend–Backend coherentes

**User Story:** Como desarrollador, quiero que el frontend consuma exactamente los campos que el backend devuelve, para que los cálculos mostrados sean correctos.

#### Acceptance Criteria

1. WHEN THE API_Client recibe la respuesta de `POST /api/calculations/energy`, THE API_Client SHALL leer el valor de energía desde el campo `result`.
2. THE API_Client SHALL tipar las respuestas de cálculo como `{result: number, formula_str: string, units: Record<string,string>}`.
3. THE Frontend SHALL alinear el tipo de la respuesta de `POST /api/anomalies/detect` con los campos realmente devueltos por el Backend (`anomalies`, `statistics`, `warning`, `method`), sin depender de campos ausentes.
4. IF una respuesta del Backend no incluye un campo opcional, THEN THE Frontend SHALL tratar su valor como ausente sin arrojar una excepción.
5. THE Backend SHALL conservar sin cambios la firma y el comportamiento de los endpoints `POST /api/calculations/*` y `POST /api/anomalies/detect` existentes.

### Requirement 3: Gestión de datos energéticos

**User Story:** Como administrador de instalación, quiero registrar instalaciones, equipos y lecturas con sus parámetros operativos, para analizar mi consumo con datos propios.

#### Acceptance Criteria

1. THE Frontend SHALL permitir crear, editar y eliminar instalaciones con nombre, tipo, ubicación, tarifa eléctrica y factor de emisión.
2. THE Frontend SHALL permitir crear, editar y eliminar equipos con nombre, instalación asociada, tipo, potencia nominal y número de serie.
3. THE Frontend SHALL permitir registrar lecturas de consumo asociadas a un equipo, con marca temporal, potencia, duración y procedencia de dato.
4. WHEN la persona usuaria introduce una potencia, THE Units_Module SHALL aceptar vatios (W) o kilovatios (kW) y normalizar el valor internamente a vatios antes de cualquier cálculo.
5. THE Frontend SHALL distinguir explícitamente potencia nominal, potencia medida, potencia activa y energía en formularios y visualizaciones.
6. WHERE una tarifa o un factor de emisión se precarga sin ser dato real, THE Frontend SHALL etiquetarlo como valor de ejemplo editable por la persona usuaria.
7. IF la persona usuaria introduce un valor numérico negativo, no finito o fuera del rango físico admitido, THEN THE Frontend SHALL rechazar el registro y mostrar un mensaje explicativo en el idioma seleccionado.
8. WHEN se calcula energía, costo o emisiones de una lectura, THE API_Client SHALL obtener el resultado del Calculation_Engine del Backend en lugar de calcularlo en el navegador.

### Requirement 4: EHDE capa estadística

**User Story:** Como ingeniero energético, quiero un análisis estadístico robusto de las lecturas, para detectar desviaciones sin que un único valor extremo distorsione el resultado.

#### Acceptance Criteria

1. THE Statistics_Module SHALL calcular mediana, desviación estándar, MAD (desviación absoluta mediana) y Z robusto basado en MAD para una serie de lecturas.
2. THE Statistics_Module SHALL calcular la tendencia temporal de una serie mediante una pendiente de regresión lineal simple.
3. THE Statistics_Module SHALL calcular una línea base de comportamiento por equipo a partir de sus lecturas históricas.
4. THE Statistics_Module SHALL reutilizar `detect_zscore` e `detect_iqr` del Anomaly_Detector existente para la detección Z-score e IQR.
5. IF una serie tiene menos lecturas que el mínimo configurado para un estimador, THEN THE Statistics_Module SHALL devolver un indicador de datos insuficientes para ese estimador sin arrojar una excepción.
6. WHEN una serie contiene valores no finitos, THE Statistics_Module SHALL señalar la condición de valores inválidos sin calcular estimadores sobre datos corruptos.

### Requirement 5: EHDE capa de aprendizaje automático

**User Story:** Como investigador, quiero detección de patrones no supervisada y la comparación entre algoritmos, para descubrir comportamientos que las reglas fijas no capturan.

#### Acceptance Criteria

1. THE EHDE SHALL ejecutar la detección de patrones no supervisada mediante el `detect_isolation_forest` existente (scikit-learn), sin introducir aprendizaje profundo.
2. THE EHDE SHALL ejecutar Z-score, IQR e Isolation Forest sobre la misma serie y producir una comparación de los índices detectados por cada método.
3. WHEN dos o más métodos difieren en los índices que marcan como anómalos, THE EHDE SHALL registrar el desacuerdo entre métodos.
4. THE EHDE SHALL preservar `random_state=42` en Isolation Forest para que un mismo conjunto de entrada produzca el mismo resultado.
5. THE EHDE SHALL representar el número de métodos que coinciden como un recuento de evidencia, y NO como una probabilidad de falla.

### Requirement 6: EHDE capa física

**User Story:** Como ingeniero energético, quiero que el análisis relacione las lecturas con la física del equipo, para distinguir una desviación estadística de un problema físico real.

#### Acceptance Criteria

1. THE Physics_Module SHALL relacionar cada lectura con la potencia nominal, las horas de operación, el régimen y el nivel de carga del equipo.
2. WHERE una lectura incluye potencia activa y potencia aparente, THE Physics_Module SHALL calcular el factor de potencia mediante el Calculation_Engine.
3. WHERE una lectura incluye corriente y resistencia, THE Physics_Module SHALL calcular las pérdidas Joule mediante el Calculation_Engine.
4. WHERE una lectura incluye datos de salida útil, THE Physics_Module SHALL calcular la eficiencia.
5. IF una variable requerida para una magnitud física está ausente, THEN THE Physics_Module SHALL omitir esa magnitud y marcarla como no calculable, sin inventar un valor.
6. WHEN la potencia medida supera la potencia nominal dentro del límite configurable, THE Physics_Module SHALL registrar una advertencia fundamentada y NO clasificar el hecho automáticamente como falla.

### Requirement 7: EHDE capa de contexto

**User Story:** Como analista, quiero que el motor considere el contexto operativo, para no confundir un cambio legítimo de operación con una anomalía.

#### Acceptance Criteria

1. THE Context_Module SHALL incorporar, cuando estén disponibles, tipo de equipo, horario, nivel de carga, estado de operación, condiciones ambientales, actividad productiva, eventos de mantenimiento y notas de la persona usuaria.
2. THE Context_Module SHALL comparar lecturas del mismo equipo entre sí según magnitud y régimen de operación.
3. WHEN una desviación coincide con un cambio declarado de condiciones de operación, THE Context_Module SHALL clasificarla como cambio de régimen y NO como anomalía estadística.
4. WHERE no existe contexto suficiente para distinguir una desviación de un cambio legítimo, THE Context_Module SHALL reportar la ambigüedad en la evaluación de calidad de datos.

### Requirement 8: EHDE fusión explicable

**User Story:** Como persona tomadora de decisiones, quiero un resultado único y explicable que combine todas las señales, para entender qué ocurre sin interpretar cada algoritmo por separado.

#### Acceptance Criteria

1. THE Fusion_Module SHALL normalizar las puntuaciones de cada método a una escala común antes de combinarlas, y NUNCA combinar puntuaciones crudas de escalas incompatibles.
2. THE Fusion_Module SHALL aplicar pesos configurables documentados como hipótesis, no como parámetros validados.
3. THE Fusion_Module SHALL producir una evaluación de disponibilidad y calidad de datos para cada análisis.
4. THE Fusion_Module SHALL clasificar cada Finding en exactamente una Classification del glosario.
5. THE Fusion_Module SHALL asignar a cada Finding un Evidence_Level derivado de la evidencia disponible.
6. WHERE la calidad o disponibilidad de datos es insuficiente, THE Fusion_Module SHALL emitir el estado `insufficient_information` con Evidence_Level `insufficient`.
7. THE Fusion_Module SHALL NO declarar una falla confirmada en ausencia de evidencia independiente.
8. THE Fusion_Module SHALL incluir en cada Finding la trazabilidad de los factores que contribuyeron al resultado.

### Requirement 9: EHDE servicios, esquemas, router y endpoint

**User Story:** Como desarrollador, quiero que el EHDE siga la arquitectura existente y se exponga como un endpoint consumible, para integrarlo en el frontend.

#### Acceptance Criteria

1. THE Backend SHALL exponer el análisis híbrido mediante `POST /api/ehde/analyze`.
2. THE Backend SHALL validar la entrada y la salida del EHDE con esquemas Pydantic definidos en un módulo de esquemas nuevo y separado de `schemas.py`.
3. THE Backend SHALL registrar el router del EHDE en `app/main.py` sin alterar los routers existentes.
4. WHEN THE Frontend ejecuta el análisis de un equipo, THE Frontend SHALL ofrecer tanto la ejecución de métodos individuales como la ejecución del análisis híbrido completo del EHDE.
5. THE Backend SHALL incluir pruebas automatizadas del servicio EHDE y de su endpoint.

### Requirement 10: Explicabilidad de los hallazgos

**User Story:** Como persona usuaria, quiero entender por qué se produjo cada hallazgo, para confiar en el análisis y decidir qué hacer.

#### Acceptance Criteria

1. THE EHDE SHALL incluir en cada Finding: equipo, período, magnitud afectada, valor observado, comportamiento esperado cuando sea estimable, magnitud de la desviación, algoritmos contribuyentes, evidencia física, contexto, calidad de datos, causas posibles, acciones sugeridas y limitaciones.
2. THE EHDE SHALL distinguir explícitamente entre causas posibles y causas demostradas.
3. THE EHDE SHALL generar las explicaciones de forma determinista, sin usar servicios de IA generativa ni APIs de pago.
4. THE Frontend SHALL presentar una visualización que muestre por qué se produjo cada Finding, incluyendo los factores contribuyentes.
5. THE Frontend SHALL etiquetar todos los hallazgos como patrones que requieren revisión técnica y NUNCA como fallas confirmadas sin evidencia independiente.

### Requirement 11: Simulador de escenarios

**User Story:** Como persona tomadora de decisiones, quiero simular mejoras sobre un escenario base, para estimar ahorro económico, energético y ambiental antes de invertir.

#### Acceptance Criteria

1. THE Simulator SHALL comparar un escenario base contra un escenario alternativo que reduzca horas de operación, reduzca potencia de operación, sustituya el equipo, mejore la eficiencia, cambie el horario, cambie la tarifa, optimice la carga, mejore el factor de potencia o incorpore energía renovable con un modelo simplificado.
2. WHEN se aplican medidas compatibles de forma combinada, THE Simulator SHALL evitar el doble conteo del ahorro.
3. THE Simulator SHALL aplicar que la corrección del factor de potencia NO reduce la energía activa de forma proporcional.
4. WHEN una magnitud de salida es aplicable, THE Simulator SHALL reportar energía base y proyectada, diferencia, porcentaje de ahorro, costo base y proyectado, ahorro económico, emisiones evitadas, inversión, retorno simple y sensibilidad a tarifa, horas y eficiencia.
5. WHERE el escenario incorpora supuestos, THE Simulator SHALL enumerar todos los supuestos aplicados.
6. THE Simulator SHALL marcar sus resultados como Projected_Data y mantenerlos separados de los datos observados.
7. WHEN el escenario alternativo es idéntico al base, THE Simulator SHALL reportar un ahorro igual a cero.
8. THE Backend SHALL exponer el simulador como endpoint bajo `POST /api/simulation/*`, registrarlo en `app/main.py` e incluir pruebas automatizadas.

### Requirement 12: Optimizador

**User Story:** Como ingeniero energético, quiero que el sistema proponga la mejor combinación de medidas dentro de mis límites, para priorizar inversiones.

#### Acceptance Criteria

1. THE Optimizer SHALL optimizar, según el objetivo elegido, la minimización de energía, de costo o de emisiones, usando NumPy o SciPy cuando sea apropiado.
2. THE Optimizer SHALL respetar los límites de operación y el presupuesto de inversión indicados.
3. THE Optimizer SHALL evaluar un conjunto discreto de alternativas técnicamente compatibles.
4. THE Optimizer SHALL ofrecer escenarios conservador, equilibrado y de máximo ahorro construidos únicamente a partir de datos evaluados.
5. IF ninguna alternativa evaluada satisface las restricciones, THEN THE Optimizer SHALL devolver el estado `no_feasible_solution`.
6. THE Optimizer SHALL producir un ranking explicable con el criterio de ordenación utilizado.
7. THE Optimizer SHALL NO afirmar un óptimo global cuando solo se ha evaluado un conjunto limitado de alternativas.
8. THE Backend SHALL exponer el optimizador como endpoint, registrarlo en `app/main.py` e incluir pruebas automatizadas.

### Requirement 13: Recomendaciones

**User Story:** Como persona usuaria, quiero recomendaciones accionables derivadas del análisis, para saber qué mejorar y con qué prioridad.

#### Acceptance Criteria

1. THE Recommendation_Engine SHALL derivar cada recomendación de un Finding del EHDE o de un resultado del Simulator.
2. THE Recommendation_Engine SHALL clasificar cada recomendación por impacto energético, impacto económico, impacto ambiental, inversión, complejidad de implementación, evidencia disponible y prioridad.
3. THE Recommendation_Engine SHALL cubrir hogares, comercios, motores eléctricos, bombas, compresores, refrigeración, climatización (HVAC) y equipo industrial general.
4. THE Recommendation_Engine SHALL indicar en cada recomendación por qué se propone y qué información adicional la confirmaría.
5. WHERE una recomendación implica una intervención eléctrica peligrosa, THE Frontend SHALL mostrar un aviso de que debe realizarla personal cualificado.
6. THE Recommendation_Engine SHALL NO ejecutar cambios físicos automáticos sobre ninguna instalación.
7. THE Backend SHALL exponer las recomendaciones como endpoint, registrarlo en `app/main.py` e incluir pruebas automatizadas.

### Requirement 14: Dashboard y visualizaciones

**User Story:** Como persona tomadora de decisiones, quiero un panel visual con indicadores y gráficos, para comprender el estado energético de un vistazo.

#### Acceptance Criteria

1. THE Dashboard SHALL mostrar consumo total en kWh, potencia media, potencia máxima, costo, emisiones, consumo por equipo, consumo por instalación, tendencias, anomalías, oportunidades de mejora, ahorro potencial de las simulaciones, resultados del EHDE y estado del Backend.
2. THE Dashboard SHALL representar series temporales con gráficos de líneas, barras, distribución, comparación de escenarios, vista de anomalías, comparación de algoritmos y rangos esperados (línea base), mediante Recharts.
3. WHEN no existen datos para una sección, THE Dashboard SHALL mostrar un estado vacío y NUNCA rellenarlo con valores inventados.
4. THE Dashboard SHALL distinguir visualmente Measured_Data, Calculated_Data, Simulated_Data y Projected_Data.
5. THE Frontend SHALL mostrar un indicador del estado de conexión con el Backend, consultando `GET /health`.

### Requirement 15: Diseño premium y accesibilidad

**User Story:** Como visitante, quiero una interfaz científica, futurista y legible, para percibir una plataforma profesional, no una plantilla genérica.

#### Acceptance Criteria

1. THE Frontend SHALL aplicar un tema oscuro profundo con acentos verde esmeralda y azul petróleo, con contraste suficiente y tipografía legible.
2. THE Frontend SHALL reemplazar los iconos de emoji por iconos SVG propios, sin añadir librerías de iconos.
3. THE Frontend SHALL implementar los efectos Aurora, Spotlight Cards, Electric Borders, Animated Lists, Count Up, Blur Text y glassmorphism con CSS/TSX propios, sin copiar código de React Bits.
4. WHILE el sistema operativo solicita movimiento reducido (`prefers-reduced-motion: reduce`), THE Frontend SHALL desactivar las animaciones no esenciales.
5. THE Frontend SHALL mantener estados de carga, error y vacío coherentes en todas las páginas, y una presentación funcional en pantallas desde 375px hasta 2560px de ancho.

### Requirement 16: Modo demo reproducible

**User Story:** Como jurado, quiero un modo demo guiado con datos realistas, para evaluar la plataforma sin cargar datos manualmente.

#### Acceptance Criteria

1. THE Demo_Generator SHALL producir conjuntos de datos sintéticos reproducibles con semilla fija que incluyan equipos normales, variaciones legítimas de operación, consumo intencionalmente excesivo, valores atípicos, cambios de régimen, un caso de datos insuficientes y distintos escenarios de eficiencia.
2. THE Demo_Generator SHALL incluir al menos un caso industrial detallado de un compresor o un motor con suficientes muestras para los algoritmos.
3. THE Demo_Generator SHALL mantener las etiquetas de verdad fundamental (ground-truth) separadas y NUNCA entregarlas a los detectores no supervisados.
4. WHEN se carga el modo demo, THE Frontend SHALL etiquetar claramente todos los datos como sintéticos y NO precargar resultados de detección, de modo que la persona usuaria ejecute los algoritmos.
5. WHEN la persona usuaria restablece el modo demo, THE Storage_Layer SHALL conservar intactos los datos reales de la persona usuaria.
6. THE Frontend SHALL ofrecer un recorrido guiado: explorar datos, ejecutar el análisis híbrido, comprender hallazgos, simular una mejora, comparar alternativas y visualizar el impacto.

### Requirement 17: Validación y experimento comparativo

**User Story:** Como investigador, quiero evidencia reproducible del comportamiento del EHDE frente a los métodos individuales, para describir sus resultados con honestidad.

#### Acceptance Criteria

1. THE Backend SHALL conservar las 72 pruebas existentes en estado de aprobación.
2. THE Backend SHALL añadir pruebas automatizadas para el motor híbrido, la normalización de puntuaciones, las reglas físicas, el contexto, las simulaciones, la optimización, las recomendaciones, los datos incompletos, los valores extremos, la conversión de unidades y los casos límite.
3. THE Backend SHALL incluir un experimento comparativo que mida Z-score, IQR, Isolation Forest y EHDE sobre conjuntos sintéticos con anomalías conocidas y semillas reproducibles, reportando TP, FP, TN, FN, precisión, exhaustividad (recall) y F1.
4. THE Backend SHALL separar las semillas de calibración de las semillas de evaluación y NO ajustar parámetros sobre el conjunto de evaluación.
5. THE Backend SHALL incluir en los conjuntos de prueba anomalías estadísticas que no constituyen problemas físicos.
6. THE Backend SHALL proporcionar un script de evaluación reproducible que la persona propietaria ejecuta manualmente.
7. THE Backend SHALL NO afirmar superioridad de ningún método sin resultados, ni incluir citas ni DOIs inventados.

### Requirement 18: Internacionalización, reportes y exportación

**User Story:** Como persona usuaria internacional, quiero usar la plataforma en español e inglés y exportar mis resultados, para compartir informes con otras personas.

#### Acceptance Criteria

1. THE Frontend SHALL ofrecer español e inglés para todas las funciones nuevas mediante el módulo i18n existente.
2. THE Frontend SHALL mostrar las unidades de cada magnitud y permitir configurar la moneda.
3. THE Report_Module SHALL exportar datos a CSV sin añadir dependencias.
4. THE Report_Module SHALL generar un informe energético imprimible mediante el diálogo de impresión del navegador (guardable como PDF) con resumen ejecutivo, resultados de simulación, recomendaciones, supuestos y limitaciones, sin añadir dependencias.
5. THE Report_Module SHALL distinguir en el informe los resultados reales, los datos sintéticos y las proyecciones.

### Requirement 19: Seguridad y estabilidad

**User Story:** Como responsable del proyecto, quiero que la plataforma valide entradas y maneje errores de forma segura, para que no falle ni exponga datos sensibles.

#### Acceptance Criteria

1. THE Frontend AND THE Backend SHALL validar las entradas numéricas y rechazar NaN, infinitos, duraciones inválidas y datos faltantes con un mensaje claro.
2. WHEN una llamada al Backend falla o el Backend no responde, THE Frontend SHALL manejar el error y mostrar un estado degradado sin romper la interfaz.
3. THE Backend SHALL leer los orígenes CORS permitidos desde una variable de entorno para producción y NUNCA combinar todos los orígenes (`*`) con credenciales habilitadas.
4. THE Backend SHALL aplicar un límite de tamaño razonable a los conjuntos de datos procesados.
5. THE Platform SHALL mantener la integridad referencial entre instalación, equipo y lectura, y manejar los registros huérfanos al eliminar un elemento padre.
6. THE Platform SHALL NO incluir credenciales en el código fuente ni exponer diagnósticos sensibles.
7. WHERE existe una vulnerabilidad de severidad moderada reportada por la auditoría de dependencias, THE Platform SHALL preparar una corrección compatible o un comando seguro para la persona propietaria, sin ejecutar `npm audit fix --force`.

### Requirement 20: Preparación de despliegue

**User Story:** Como responsable del proyecto, quiero los artefactos de despliegue listos para GitHub, Vercel y Render, para publicar cuando lo decida.

#### Acceptance Criteria

1. THE Platform SHALL incluir `README.md` en inglés, documentación complementaria en español, `.gitignore`, `.env.example` para frontend y backend, `requirements.txt` y una configuración de despliegue reproducible (por ejemplo `render.yaml`).
2. THE Platform SHALL fijar versiones de ejecución soportadas por Render y Vercel, verificadas mediante búsqueda web, para Python, Node y Next.js.
3. THE `.gitignore` SHALL excluir `node_modules`, entornos virtuales, cachés, archivos `.env` privados, credenciales, `Kiro/` y los informes privados con rutas personales (`INFORME_TECNICO*.md`), y THE documentación SHALL indicar que los archivos ya versionados requieren un paso manual de git por parte de la persona propietaria.
4. THE Platform SHALL conservar `.kiro/` en el repositorio.
5. THE Platform SHALL incluir un borrador de licencia de código abierto MIT pendiente de aprobación de la persona propietaria.
6. THE Platform SHALL NO publicar el sitio, NO crear cuentas externas y NO inventar URLs de despliegue.

### Requirement 21: Carpeta de presentación (submission)

**User Story:** Como participante de Kiroween, quiero una carpeta de presentación completa y verificable, para enviar el proyecto a Devpost.

#### Acceptance Criteria

1. THE Platform SHALL incluir una carpeta `submission/` con descripción en inglés y en español, problema, solución, innovación tecnológica, arquitectura y explicación de la categoría Frankenstein.
2. THE Platform SHALL describir el uso de Kiro únicamente con elementos que existen realmente en el repositorio: especificaciones y ejecución de tareas asistida por sub-agentes.
3. THE Platform SHALL incluir fundamento matemático, limitaciones, impacto potencial, un guion de video demo de menos de 3 minutos, una guía de capturas de pantalla y una lista de verificación para Devpost.
4. THE Platform SHALL NO inventar clientes, personas usuarias, resultados experimentales, premios, ahorros reales ni métricas de impacto.

### Requirement 22: Cierre de calidad, documentación y sincronización del spec raíz

**User Story:** Como responsable del proyecto, quiero un cierre que verifique el repositorio y sincronice la documentación con el estado real, para entregar un proyecto coherente.

#### Acceptance Criteria

1. THE Platform SHALL pasar una revisión estática de todo el repositorio que verifique contratos frontend–backend, imports, claves i18n y diagnósticos del IDE, corrigiendo los problemas encontrados.
2. THE Platform SHALL actualizar los documentos de especificación de nivel raíz (`.kiro/specs/requirements.md`, `design.md`, `tasks.md`) para reflejar el estado real tras V7.
3. WHEN se haya completado el resto del plan, THE Platform SHALL escribir `INFORME_TECNICO_V7.md` en la raíz del repositorio como última tarea.
4. THE `INFORME_TECNICO_V7.md` SHALL contener únicamente: funciones realmente implementadas, archivos creados y modificados, estado de cada criterio de completitud, resultados verificados, pruebas aún no ejecutadas, limitaciones, bloqueos reales, dependencias pendientes, comandos exactos de validación, pasos de publicación pendientes y una lista de verificación final de Kiroween, con un único bloque consolidado de verificación manual.
5. THE `INFORME_TECNICO_V7.md` SHALL NO incluir un porcentaje de avance sin los criterios que lo justifican, y SHALL distinguir implementación, revisión estática y verificación por ejecución.

### Requirement 23: Criterios de completitud end-to-end

**User Story:** Como jurado, quiero poder recorrer la plataforma de principio a fin, para comprobar que cada función está conectada de verdad y no es solo una pantalla de muestra.

#### Acceptance Criteria

1. THE Platform SHALL permitir a una persona: abrir la aplicación, registrar una instalación, registrar un equipo e introducir lecturas de energía.
2. THE Platform SHALL permitir calcular energía, costo y emisiones mediante el Backend.
3. THE Platform SHALL permitir ejecutar los algoritmos individuales y el método híbrido del EHDE sobre los datos de un equipo.
4. THE Platform SHALL permitir comprender la evidencia y las causas posibles de un Finding, simular una mejora y comparar escenarios.
5. THE Platform SHALL permitir obtener recomendaciones y visualizar el impacto proyectado.
6. THE Platform SHALL permitir exportar o imprimir resultados y probar el modo demo.
7. THE Platform SHALL operar en español e inglés, con cada función conectada de extremo a extremo.
