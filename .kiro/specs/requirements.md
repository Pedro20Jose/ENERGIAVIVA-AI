# ENERGIAVIVA AI — Requisitos del Sistema

> **Nota de estado: Superseded by `.kiro/specs/energiaviva-v7-competition/` (V7, 2026-12).** Este documento (v2.0, 2026-11-24) se conserva como registro histórico; los requisitos vigentes son los de V7.
>
> - **Implementado en el código:** motor matemático (`/api/calculations/*`), detección de anomalías Z-score, IQR e Isolation Forest (`/api/anomalies/detect`), simulación (`/api/simulation/scenario`, `/api/simulation/compare`), frontend Next.js 16.4.6 + React 19.3.0 con Recharts, cliente API tipado, CORS por entorno (`CORS_ORIGINS`), `.env.example` de frontend y backend.
> - **Verificado por la propietaria:** 2 603 pruebas backend, `tsc` y `next build`.
> - **Pendiente / no verificado:** despliegue en Render/Vercel, repositorio GitHub público, accesibilidad (axe) y responsividad, verificación E2E en navegador, `README.md` de la raíz.

**Versión:** 2.0  
**Fecha:** 2026-11-24  
**Estado:** Superseded por V7 (ver nota de estado)  
**Cambios respecto a v1.0:** Fórmulas corregidas, Isolation Forest incorporado a Fase 1, laboratorio básico de simulación adelantado a Fase 1, restricción de licencia de React Bits documentada, publicación web adelantada a Fase 1, corrección del entorno Python.

---

## 1. Visión General

ENERGIAVIVA AI es una plataforma web de inteligencia energética de alcance global. Combina ingeniería energética, matemática aplicada e inteligencia artificial para transformar datos de consumo en diagnósticos, predicciones y recomendaciones accionables.

La plataforma está diseñada para competir en Kiroween y en competencias internacionales de innovación tecnológica, y para uso profesional real en instalaciones industriales, comerciales y residenciales.

---

## 2. Usuarios Objetivo

| Perfil | Descripción |
|--------|-------------|
| **Ingeniero energético** | Analiza instalaciones, valida cálculos, genera informes técnicos |
| **Administrador de instalación** | Registra equipos y consumos, consulta indicadores |
| **Tomador de decisiones** | Revisa dashboards de alto nivel, impacto económico y ambiental |
| **Investigador / competidor** | Explora modelos, simulaciones y anomalías |

---

## 3. Requisitos Funcionales

### RF-01 — Dashboard Energético Interactivo
- **RF-01.1** Mostrar indicadores clave (KPIs): consumo total, costo estimado, factor de potencia, huella de carbono estimada.
- **RF-01.2** Visualizar series temporales de consumo con gráficos interactivos (Recharts).
- **RF-01.3** Mostrar alertas activas de anomalías detectadas. Cada alerta indica el método de detección; no se presentan como fallas confirmadas sino como patrones inusuales que requieren revisión.
- **RF-01.4** Permitir filtrar por período de tiempo, instalación y tipo de equipo.
- **RF-01.5** Adaptar la vista a pantallas de escritorio, tablet y móvil (responsive).

### RF-02 — Registro Manual de Datos
- **RF-02.1** Registrar instalaciones con nombre, tipo (residencial / comercial / industrial), ubicación y tarifa eléctrica.
- **RF-02.2** Registrar equipos con potencia nominal (W), horas de uso diario y factor de operación.
- **RF-02.3** Ingresar lecturas de consumo manual (kWh) con fecha y hora.
- **RF-02.4** Validar rangos físicamente plausibles; rechazar valores negativos o fuera de rango con mensaje explicativo.

### RF-03 — Importación de Datos CSV
- **RF-03.1** Aceptar archivos CSV con columnas: fecha/hora, consumo (kWh), potencia (kW), opcionalmente voltaje (V) y corriente (A).
- **RF-03.2** Detectar y reportar errores de formato antes de procesar.
- **RF-03.3** Permitir mapear columnas del CSV a los campos del sistema (nombre → campo).
- **RF-03.4** Marcar automáticamente los datos importados como "real".

### RF-04 — Motor Matemático de Ingeniería Energética
- **RF-04.1** Calcular consumo energético con fórmula correcta según unidades de entrada:
  - Si la potencia se expresa en vatios (W): `E_kWh = (P_W × t_h) / 1000`
  - Si la potencia se expresa en kilovatios (kW): `E_kWh = P_kW × t_h`
- **RF-04.2** Calcular costo eléctrico: `Costo = E_kWh × tarifa`.
- **RF-04.3** Calcular factor de potencia: `fp = P_activa_W / P_aparente_VA` (resultado ∈ [0, 1]).
- **RF-04.4** Calcular demanda máxima y factor de carga: `FC = E_kWh / (P_máx_kW × t_h)`.
- **RF-04.5** Calcular intensidad de carbono: `CO₂_kg = E_kWh × factor_emisión_kgCO2_por_kWh`.
- **RF-04.6** Calcular pérdidas en conductores (Ley de Joule): `P_pérdida_W = I_A² × R_Ω`.
- **RF-04.7** Exponer la fórmula utilizada, las unidades de cada parámetro y el resultado intermedio junto con cada cálculo.

### RF-05 — Detección de Anomalías
- **RF-05.1** Detectar valores atípicos mediante Z-score estadístico; marcar lecturas con |z| > 3.
- **RF-05.2** Detectar anomalías contextuales mediante IQR (rango intercuartílico), con límites Q1 − 1.5×IQR y Q3 + 1.5×IQR.
- **RF-05.3** Detectar anomalías multivariadas mediante Isolation Forest (scikit-learn); reportar la puntuación de anomalía (`anomaly_score`).
- **RF-05.4** Registrar cada anomalía con: fecha, valor, método de detección, umbral o hiperparámetro usado, puntuación y nivel de severidad.
- **RF-05.5** Presentar las anomalías como "patrones inusuales que requieren revisión técnica", no como fallas confirmadas.
- **RF-05.6** No etiquetar una anomalía sin indicar el método y el umbral utilizados.

### RF-06 — Modelos Predictivos de Consumo
- **RF-06.1** Generar pronóstico de consumo a 7 y 30 días con regresión lineal (scikit-learn).
- **RF-06.2** Mostrar intervalo de confianza del pronóstico.
- **RF-06.3** Indicar claramente cuando los datos son insuficientes para predecir (mínimo 14 lecturas; este umbral es un supuesto de diseño).
- **RF-06.4** Permitir comparar pronóstico vs. consumo real una vez disponible.
- **RF-06.5** Reportar métricas de error del modelo: MAE y RMSE.

### RF-07 — Laboratorio de Simulación (Fase 1 — alcance básico)
- **RF-07.1** Simular escenarios "¿qué pasa si...?" modificando potencia (W), horas de uso diario o tarifa eléctrica de un equipo registrado.
- **RF-07.2** Comparar escenario actual vs. escenario simulado: consumo estimado, costo y CO₂ para un período seleccionado.
- **RF-07.3** Marcar visualmente todos los resultados simulados con la etiqueta "SIMULADO".
- **RF-07.4** No mezclar datos reales y simulados en el mismo conjunto de análisis sin advertencia explícita.

### RF-08 — Asistente de IA Explicable
- **RF-08.1** Responder preguntas en lenguaje natural sobre los datos registrados.
- **RF-08.2** Cada recomendación debe incluir: fundamento matemático o físico, fuente de datos utilizada, nivel de certeza.
- **RF-08.3** Reconocer explícitamente cuando los datos son insuficientes.
- **RF-08.4** No ejecutar acciones sobre instalaciones reales.

### RF-09 — Generación de Informes
- **RF-09.1** Generar informe PDF/HTML con: resumen ejecutivo, gráficos, cálculos, anomalías y recomendaciones.
- **RF-09.2** El informe debe indicar el período analizado, la fuente de datos, el método de detección y la fecha de generación.
- **RF-09.3** Soportar idiomas español e inglés.

### RF-10 — Indicadores de Impacto
- **RF-10.1** Calcular ahorro económico estimado de cada recomendación.
- **RF-10.2** Calcular reducción de CO₂ equivalente.
- **RF-10.3** Calcular equivalencia social (ej. "equivale a X hogares durante Y días").
- **RF-10.4** Mostrar índice de continuidad de suministro (disponibilidad estimada).

---

## 4. Requisitos No Funcionales

### RNF-01 — Rendimiento
- El dashboard debe cargar en menos de 3 segundos con hasta 10.000 lecturas.
- Las operaciones de cálculo del motor matemático deben completarse en menos de 1 segundo.

### RNF-02 — Usabilidad
- Interfaz bilingüe español / inglés con selector de idioma visible.
- Cumplimiento de criterios WCAG 2.1 nivel AA (accesibilidad).
- Responsive: funcional en resoluciones desde 375px (móvil) hasta 2560px (escritorio 4K).

### RNF-03 — Confiabilidad Científica
- Todos los cálculos deben estar acompañados de fórmula, unidades y fuente.
- Los datos simulados y estimados deben estar claramente diferenciados de los reales.
- Los modelos predictivos deben reportar métricas de error (MAE, RMSE).
- Las anomalías se presentan como indicadores estadísticos, no como diagnósticos definitivos.

### RNF-04 — Seguridad
- Validación de entrada en frontend y backend.
- Sin almacenamiento de credenciales en código fuente.
- Variables de entorno documentadas en `.env.example`.
- `.gitignore` excluye: `Kiro/` (binarios del IDE), entornos virtuales (`venv/`, `.venv/`), `node_modules/`, archivos `.env` con credenciales.
- La carpeta `.kiro/specs/` se incluye en el repositorio (documentación de competencia).

### RNF-05 — Mantenibilidad
- Arquitectura modular: cada funcionalidad en su propio módulo.
- Cobertura de pruebas mínima del 70% en el motor matemático.
- Documentación de cada función pública con tipo de parámetros y unidades.

### RNF-06 — Despliegue
- **Fase 1:** El prototipo de Kiroween se publica en Vercel (frontend) y en Render o Railway (backend Python).
- Variables de entorno documentadas en `.env.example`.
- No se configura Supabase ni ningún servicio de pago en Fase 1.

---

## 5. Restricciones y Supuestos

| # | Restricción / Supuesto |
|---|------------------------|
| C-01 | No se controlarán dispositivos físicos reales desde la plataforma |
| C-02 | El factor de emisión de CO₂ del grid eléctrico es configurable por instalación |
| C-03 | La primera fase no incluye autenticación multi-usuario (un solo usuario local) |
| C-04 | Los datos se almacenan en `localStorage` durante Fase 1; sin Supabase ni servicios de pago |
| C-05 | Los modelos ML se entrenan sobre los datos del usuario, no sobre datos externos |
| C-06 | El sistema reconoce explícitamente la incertidumbre cuando los datos son escasos |
| C-07 | El umbral de 14 lecturas para predicción es un supuesto de diseño, no un estándar citado |

---

## 6. Dependencias Externas

### Frontend

| Dependencia | Versión planificada | Uso | Licencia |
|-------------|---------------------|-----|----------|
| Next.js | 15.3.3 (instalada: 16.4.6) | Framework web | MIT |
| React | 19.3.1 (instalada: 19.3.0) | Biblioteca UI | MIT |
| React DOM | 19.3.1 (instalada: 19.3.0) | Renderizado | MIT |
| TypeScript | 5.x | Lenguaje | Apache 2.0 |
| Tailwind CSS | 4.3.5 (instalada: 4.3.3) | Estilos | MIT |
| Recharts | 2.x (instalada: ^2.15.4) | Gráficos interactivos | MIT |
| @tanstack/react-query | 5.x (no instalada) | Memoización de llamadas HTTP | MIT |
| React Bits (selectivo) | Manual (copy-paste) | Componentes visuales | MIT + Commons Clause (*) |

> **(*) Nota sobre React Bits:** La licencia es MIT + Commons Clause. La cláusula Commons Clause restringe la **reventa** del software como producto o servicio independiente, pero **no restringe el uso personal, comercial ni el uso como componente interno de una aplicación**. El uso en ENERGIAVIVA AI — como componentes integrados en una plataforma propia — es compatible con esta licencia. Los componentes se integran manualmente (copy-paste del código fuente desde reactbits.dev), no como paquete npm publicado. Se debe conservar el aviso de copyright en el código copiado.

### Backend

| Dependencia | Versión planificada | Uso | Licencia |
|-------------|---------------------|-----|----------|
| FastAPI | última estable | Framework HTTP | MIT |
| Pydantic | v2 (última estable) | Validación de datos | MIT |
| uvicorn | última estable | Servidor ASGI | BSD-3 |
| numpy | última estable (≥ 2.x) | Cálculo numérico | BSD-3 |
| scikit-learn | 1.9.1 (cp314, nativo) | ML: regresión, Isolation Forest | BSD-3 |
| pandas | última estable | Series temporales | BSD-3 |
| scipy | última estable | Dependencia de scikit-learn | BSD-3 |
| pytest | última estable | Pruebas unitarias | MIT |
| httpx | última estable | Cliente HTTP en pruebas | BSD-3 |

> **Compatibilidad Python 3.14:** Verificada mediante `pip install --dry-run`. Scikit-learn 1.9.1 tiene wheel nativo para cp314-win_amd64. Numpy, pandas, FastAPI, Pydantic y el resto de dependencias resuelven sin errores.

### Base de datos (Fases 2+)

| Dependencia | Uso planificado | Licencia |
|-------------|-----------------|----------|
| PostgreSQL | Almacenamiento persistente | PostgreSQL License |
| Supabase | Plataforma BaaS (Auth + DB) | Apache 2.0 |

---

## 7. Fases de Desarrollo

| Fase | Alcance | Estado |
|------|---------|--------|
| **Fase 1 — Kiroween** | Dashboard, registro manual, motor matemático, detección de anomalías (Z-score + IQR + Isolation Forest), laboratorio básico de simulación, publicación en Vercel + Render | **En implementación** |
| Fase 2 | Importación CSV, modelos predictivos completos, laboratorio de simulación avanzado | Pendiente |
| Fase 3 | Asistente IA explicable, informes PDF, indicadores de impacto | Pendiente |
| Fase 4 | Autenticación multi-usuario, Supabase, CI/CD | Pendiente |

---

*Versión 2.0 — Actualizada el 2026-11-24. Aprobada para implementación.*
