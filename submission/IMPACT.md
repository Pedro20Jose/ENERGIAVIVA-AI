# Potential impact / Impacto potencial

This is a qualitative description of who could benefit and how. It contains no measured savings, user counts or pilot results, because none exist yet.

Descripción cualitativa de quién podría beneficiarse y cómo. No contiene ahorros medidos, cifras de usuarios ni resultados de pilotos, porque todavía no existen.

## English

### Who it is for
- **Homes** that only have a bill and a few appliance ratings. They can enter readings by hand, see energy, cost and CO₂ with the formula behind each number, and simulate simple measures such as fewer operating hours.
- **Shops and small businesses** with refrigeration, air conditioning or lighting. Comparing readings against nameplate power and the declared schedule can point at equipment running out of hours or above its rating.
- **Small and medium industries without sensor networks** that run motors, pumps or compressors. A few readings per equipment, plus nameplate data and declared shifts, are enough to start. The demo's compressor case shows this situation with synthetic data.

### How it could help
- **Fewer false positives in the synthetic experiment.** In the synthetic experiment, the corrected version reduced false positives by 77.4 % compared with the original version (6 731 → 1 524, seeds 130–159). This has not been measured on real installations.
- **Findings a technician can check.** Each finding lists the methods that agree, the physical evidence, the context and possible causes, plus what information would confirm them.
- **Investment decisions on honest numbers.** Combined measures are not double counted, payback is shown with its assumptions, and every projection is labeled as such.
- **Low barrier to entry.** No sensors, accounts or paid AI services are required. The interface works in Spanish and English and the code is planned to be released under an open-source license ([PENDIENTE: aprobación de la licencia MIT por la propietaria]).

### What is needed to demonstrate impact
- Trials with real installations and real readings: [PENDIENTE: no hay pilotos reales].
- Calibration of the fusion weights on separate calibration data.
- A comparative experiment that does not depend on a single synthetic baseline. The owner ran the baseline on synthetic seeds 100–129 (F1: Z-score 0.054, IQR 0.032, Isolation Forest 0.110, EHDE 0.151); the original EHDE had many false positives (6 721 FP vs. 770 TP, including all refrigeration readings, legitimate variations and declared regime changes), and no method is claimed to be superior. After three corrections to the EHDE and a revised evaluation rule, the final evaluation on synthetic seeds 130–159 gave the corrected EHDE F1 0.745 (original: 0.154), with 1 524 false positives left. Limits: one synthetic generator of this project, corrections designed knowing it, a chosen ground-truth rule and a small sample; no validation with real industrial data.

## Español

### Para quién
- **Hogares** que solo tienen la factura y los datos de placa de algunos aparatos. Pueden cargar lecturas a mano, ver energía, costo y CO₂ con la fórmula detrás de cada número y simular medidas sencillas como reducir horas de uso.
- **Comercios y pequeñas empresas** con refrigeración, climatización o iluminación. Comparar las lecturas con la potencia nominal y el horario declarado puede señalar equipos que funcionan fuera de horario o por encima de su placa.
- **Pequeñas y medianas industrias sin redes de sensores** con motores, bombas o compresores. Bastan algunas lecturas por equipo, los datos de placa y los turnos declarados para empezar. El caso del compresor de la demo muestra esta situación con datos sintéticos.

### Cómo podría ayudar
- **Menos falsos positivos en el experimento sintético.** En el experimento sintético, la versión corregida redujo los falsos positivos un 77,4 % frente a la versión original (6 731 → 1 524, semillas 130–159). No se ha medido en instalaciones reales.
- **Hallazgos que un técnico puede comprobar.** Cada hallazgo indica los métodos que coinciden, la evidencia física, el contexto, las causas posibles y qué información las confirmaría.
- **Decisiones de inversión con números honestos.** Las medidas combinadas no se cuentan dos veces, el retorno se muestra con sus supuestos y toda proyección se rotula como tal.
- **Barrera de entrada baja.** No requiere sensores, cuentas ni servicios de IA de pago. La interfaz funciona en español e inglés y está previsto publicar el código con licencia de código abierto ([PENDIENTE: aprobación de la licencia MIT por la propietaria]).

### Qué falta para demostrar impacto
- Pruebas con instalaciones y lecturas reales: [PENDIENTE: no hay pilotos reales].
- Calibración de los pesos de fusión con datos de calibración separados.
- Un experimento comparativo que no dependa de una única línea base sintética. La propietaria ejecutó la línea base en las semillas sintéticas 100–129 (F1: Z-score 0,054, IQR 0,032, Isolation Forest 0,110, EHDE 0,151); el EHDE original tenía muchos falsos positivos (6 721 FP frente a 770 TP, entre ellos todas las lecturas de refrigeración, las variaciones legítimas y los cambios de régimen declarados), y no se afirma que ningún método sea superior. Tras tres correcciones del EHDE y una regla de evaluación revisada, la evaluación final en las semillas sintéticas 130–159 dio al EHDE corregido un F1 de 0,745 (original: 0,154), con 1 524 falsos positivos restantes. Límites: un único generador sintético del proyecto, correcciones diseñadas conociéndolo, regla de verdad fundamental elegida y muestra pequeña; sin validación con datos industriales reales.
