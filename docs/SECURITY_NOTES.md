# Notas de seguridad y plan de remediación

Tarea 13.3 del spec V7 (Requisitos 19.7 y 20.1). Este documento solo documenta: al redactarlo no se ejecutó ningún comando. Los comandos los ejecuta la propietaria en PowerShell, desde la carpeta que se indica en cada caso.

## Resumen

- La vulnerabilidad moderada que `npm audit` mostró en `frontend/` no quedó registrada. El candidato más probable es el aviso **GHSA-w5hq-g745-h8pq** de `uuid` 9.0.1, de severidad moderada. Solo `npm.cmd audit` puede confirmarlo (sección 1).
- `uuid` no tiene versión corregida dentro del rango `^9.0.1`, así que `npm audit fix` no lo arregla y el informe propondrá `npm audit fix --force`. **No usar `npm audit fix --force`.** Como `frontend/src/` no importa `uuid`, la opción recomendada es retirarlo (sección 1.4).
- En el resto de paquetes revisados no se encontraron avisos que afecten a las versiones instaladas (sección 2).
- Las secciones 3 a 7 son listas de comprobación de validación de entradas, CORS, límites de tamaño, secretos y datos personales. La sección 8 reúne las decisiones pendientes.

## 1. Plan para la vulnerabilidad moderada de `frontend/`

### 1.1 Lo que se sabe

| Dato | Valor |
|---|---|
| Paquete | `uuid`, dependencia directa: `^9.0.1` en `frontend/package.json` y 9.0.1 en `frontend/package-lock.json`. El lockfile ya lo marca como obsoleto (`deprecated`). |
| Aviso | [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq), alias CVE-2026-41907 y CVE-2026-41988, publicado el 22 de abril de 2026 |
| Severidad | Moderada (revisada por GitHub) |
| Problema | `v3()`, `v5()` y `v6()` no comprueban los límites del buffer de salida cuando reciben `buf`, y pueden escribirlo a medias sin dar error. `v1()`, `v4()` y `v7()` sí lanzan `RangeError`. |
| Versiones afectadas | Todas las anteriores a 11.1.1, más 12.0.0 y 13.0.0 |
| Versiones corregidas | 11.1.1, 12.0.1, 13.0.1 y 14.0.0 |
| Uso en el proyecto | Ningún archivo de `frontend/src/` importa `uuid` (búsqueda sin coincidencias). En el lockfile solo lo pide el propio proyecto. |

Consecuencias:

- El rango `^9.0.1` solo admite versiones 9.x y no existe una 9.x corregida. Según la documentación de npm, cuando la corrección exige cambiar el rango declarado, `npm audit fix` necesita `--force`; por eso el informe lo sugerirá.
- El riesgo práctico hoy es bajo, porque el código no llama a `uuid`. Aun así, la auditoría lo seguirá señalando hasta que se retire o se actualice.
- Es un candidato, no una certeza: la auditoría anterior pudo hacerse con otro `package-lock.json`.

### 1.2 Comandos seguros (PowerShell)

Se usa `npm.cmd`, como en el resto del proyecto, para no depender de la política de ejecución de scripts `.ps1`. Desde la raíz del repositorio:

```powershell
cd frontend

# Informe completo: dependencias de producción y de desarrollo. No cambia nada.
npm.cmd audit

# Solo dependencias de producción (omite devDependencies). No cambia nada.
npm.cmd audit --omit=dev

# Qué paquete requiere a otro.
npm.cmd explain uuid

# Qué haría la corrección automática, sin aplicarla.
npm.cmd audit fix --dry-run

# Guardar el informe fuera del repositorio para no volver a perderlo.
npm.cmd audit --json > "$env:USERPROFILE\npm-audit-frontend.json"
```

- `npm audit` termina con un código distinto de 0 cuando encuentra vulnerabilidades. Es lo esperado, no un fallo del comando.
- Si un aviso aparece con `npm.cmd audit` pero desaparece con `--omit=dev`, está solo en herramientas de desarrollo (ESLint, TypeScript, Tailwind). No llega al navegador, pero se ejecuta en local y durante el build de Vercel: prioridad menor, no nula.

Actualización dentro del rango semver, cuando el informe indica ``fix available via `npm audit fix` ``:

```powershell
# Aplica solo actualizaciones compatibles con los rangos de package.json.
npm.cmd audit fix

# Alternativa para un paquete concreto: respeta el rango declarado.
npm.cmd update <paquete>
```

Los dos comandos modifican `package-lock.json` y `node_modules`. Después hay que validar con la sección 1.5.

> **No ejecutar `npm audit fix --force`.** Esa opción permite a npm instalar versiones fuera del rango declarado, incluidas versiones mayores con cambios incompatibles, en todos los paquetes afectados a la vez. La propia documentación de npm desaconseja usarla sin tener claro qué hará. El informe suele terminar sugiriendo `npm audit fix --force` para resolverlo todo: esa línea se ignora.

### 1.3 Cómo leer el informe

Plantilla ilustrativa (los valores entre `< >` se sustituyen por los reales; no es una salida capturada):

```text
# npm audit report

<paquete>  <rango vulnerable>
Severity: moderate
<título del aviso> - https://github.com/advisories/GHSA-xxxx-xxxx-xxxx
fix available via `npm audit fix --force`
Will install <paquete>@<versión>, which is a breaking change
node_modules/<paquete>

1 moderate severity vulnerability
```

| Línea del informe | Significado | Qué hacer |
|---|---|---|
| `<paquete>  <rango>` | Paquete afectado y versiones vulnerables | Compararlo con la versión del lockfile |
| `Severity:` | `low`, `moderate`, `high` o `critical` | Atender antes `critical` y `high` |
| Enlace `github.com/advisories/GHSA-…` | Ficha del aviso: descripción, versiones corregidas y condiciones para explotarlo | Comprobar si el proyecto usa la función afectada |
| ``fix available via `npm audit fix` `` | Hay corrección dentro del rango declarado | `npm.cmd audit fix --dry-run`, luego `npm.cmd audit fix`, y validar (1.5) |
| ``fix available via `npm audit fix --force` `` con `which is a breaking change` | La corrección exige una versión mayor | No usar `--force`; decidir caso por caso (1.4 y 1.6) |
| ``fix available via `npm audit fix --force` `` con `which is outside the stated dependency range` | La versión corregida no cabe en el rango declarado. Ocurre con los paquetes fijados a versión exacta: `next`, `react`, `react-dom`, `eslint-config-next`, `tailwindcss` y `@tailwindcss/turbopack` | Instalar esa versión concreta con `npm.cmd install <paquete>@<versión>` y validar |
| `No fix available` | No hay versión corregida | Valorar la exposición, buscar alternativa o dejar la aceptación del riesgo por escrito |
| `node_modules/<a>/node_modules/<b>` | Dependencia transitiva anidada | `npm.cmd explain <b>` para ver quién la trae |
| `Depends on vulnerable versions of <x>` | El paquete no es vulnerable; depende de uno que sí lo es | Corregir `<x>` |

En la salida `--json`, cada entrada de `vulnerabilities` incluye `severity`, `isDirect` (`true` si está declarada en `package.json`), `via` (avisos con `url` y `range`) y `fixAvailable`. Un `fixAvailable` igual a `true` indica una corrección compatible; un objeto con `"isSemVerMajor": true`, una versión mayor; `false`, que no hay corrección.

### 1.4 Decisión para `uuid` (si `npm.cmd audit` lo confirma)

| Opción | Comando en `frontend/` | Efecto | Cuándo elegirla |
|---|---|---|---|
| **A. Retirar** `uuid` y `@types/uuid` (recomendada) | `npm.cmd uninstall uuid @types/uuid` | Elimina el aviso sin añadir dependencias. Cambia `package.json` y `package-lock.json`. | Si justo antes una búsqueda de `from "uuid"` en `frontend/src/` sigue sin resultados |
| **B. Actualizar** a una versión mayor corregida | `npm.cmd install uuid@latest` | Cambio de versión mayor de un solo paquete, elegido a mano. El aviso de obsolescencia del lockfile recomienda `uuid@latest` para código ESM, que es el caso del frontend. | Si se quiere conservar la librería. Antes, leer las notas de versión ([11.1.1](https://github.com/uuidjs/uuid/releases/tag/v11.1.1), [14.0.0](https://github.com/uuidjs/uuid/releases/tag/v14.0.0)) y comprobar si `@types/uuid` sigue haciendo falta |
| **C. Aceptar** temporalmente | Ninguno | La auditoría seguirá mostrando una vulnerabilidad moderada | Solo mientras se decide; anotarlo en `INFORME_TECNICO_V7.md` |

- Ninguna opción añade dependencias nuevas. `design.md` cita `uuid` entre las librerías instaladas: si se elige A, anotarlo en `INFORME_TECNICO_V7.md`.
- Si más adelante hace falta generar identificadores, `crypto.randomUUID()` viene en el navegador: genera un UUID v4 con un generador aleatorio criptográficamente seguro y solo está disponible en contextos seguros (HTTPS o `localhost`) ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Crypto/randomUUID)).

### 1.5 Validación después de cualquier cambio de dependencias

```powershell
# En frontend/
npm.cmd exec tsc -- --noEmit
npm.cmd run lint
npm.cmd run build
npm.cmd audit
```

- Antes del commit, revisar `git diff -- package.json package-lock.json`: solo deben cambiar los paquetes previstos. La primera instalación puede añadir `engines` a la entrada raíz del lockfile; es un cambio esperado (`docs/DEPLOYMENT.md`).
- Para deshacer: `git restore package.json package-lock.json` y después `npm.cmd ci`, que reinstala `node_modules` exactamente desde el lockfile.

### 1.6 Si el informe muestra otro paquete

1. Leer la línea de corrección (tabla de 1.3).
2. Si hay corrección dentro del rango: `npm.cmd audit fix --dry-run`, `npm.cmd audit fix` y validación (1.5).
3. Si es una dependencia transitiva que exige versión mayor: con `npm.cmd explain <paquete>` y `npm.cmd outdated`, ver si el paquete padre tiene una versión que la corrija y actualizarlo con `npm.cmd update <padre>`. Si no la hay, el campo `overrides` de `package.json` fuerza la versión de una dependencia transitiva; es un cambio manual que exige la validación completa.
4. Si afecta a `next`: instalar el último parche de 16.4.x, con la misma versión exacta para `next` y `eslint-config-next` (por ejemplo, `npm.cmd install next@<versión> eslint-config-next@<versión>`).
5. Registrar en `INFORME_TECNICO_V7.md` el paquete, el aviso, la decisión y el resultado de la validación.

## 2. Avisos revisados para las versiones instaladas

Versiones tomadas de `frontend/package-lock.json` y `backend/requirements.txt`. Los rangos se consultaron en la GitHub Advisory Database a través de OSV (`https://api.osv.dev/v1/vulns/<ID>`). Los avisos más recientes encontrados son de Next.js y se publicaron el 19 de noviembre de 2026. La lista cambia con el tiempo: repetir `npm.cmd audit` antes de publicar.

### Frontend (npm)

| Paquete instalado | Avisos revisados | Corregido en | ¿Afecta? |
|---|---|---|---|
| `uuid` 9.0.1 | [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq) (moderada) | 11.1.1, 12.0.1, 13.0.1 y 14.0.0 | **Sí** (sección 1) |
| `next` 16.4.6 | [GHSA-673q-mjm6-r5xr](https://github.com/advisories/GHSA-673q-mjm6-r5xr) (crítica, `use cache` con typed arrays), [GHSA-2464-fhr4-w9xw](https://github.com/advisories/GHSA-2464-fhr4-w9xw) (crítica, Image Optimization con SVG) y [GHSA-p3m5-59mp-jv5r](https://github.com/vercel/next.js/security/advisories/GHSA-p3m5-59mp-jv5r) (alta, DoS con Server Actions) | 16.4.1 | No |
| `next` 16.4.6 | Publicación de seguridad de [noviembre de 2026](https://nextjs.org/blog/november-2026-security-release), entre otros [GHSA-f3mh-rxg3-f5g2](https://github.com/vercel/next.js/security/advisories/GHSA-f3mh-rxg3-f5g2), [GHSA-7qx7-33qx-rqx2](https://github.com/vercel/next.js/security/advisories/GHSA-7qx7-33qx-rqx2), [GHSA-pc58-hwjq-p385](https://github.com/vercel/next.js/security/advisories/GHSA-pc58-hwjq-p385), [GHSA-rhh4-g77r-r9qj](https://github.com/vercel/next.js/security/advisories/GHSA-rhh4-g77r-r9qj), [GHSA-vc7v-qv4w-wrv8](https://github.com/vercel/next.js/security/advisories/GHSA-vc7v-qv4w-wrv8) y [GHSA-mfr8-8qww-v76h](https://github.com/vercel/next.js/security/advisories/GHSA-mfr8-8qww-v76h) (moderadas) | 16.4.5 | No |
| `next` 16.4.6 | [GHSA-h694-7cp9-m8p3](https://github.com/vercel/next.js/security/advisories/GHSA-h694-7cp9-m8p3) y [GHSA-3w37-wq28-93x7](https://github.com/vercel/next.js/security/advisories/GHSA-3w37-wq28-93x7) (moderadas; afectan a 16.3.0–16.3.7) | 16.3.8 | No |
| `react` y `react-dom` 19.3.0 | [GHSA-xqc2-xf4c-x3h3](https://github.com/advisories/GHSA-xqc2-xf4c-x3h3) (crítica, CVE-2026-126187). Afecta a `react-server-dom-webpack`, `react-server-dom-parcel` y `react-server-dom-turbopack`, no a `react` ni a `react-dom`, y esos paquetes no están en el lockfile | 19.3.1 de los paquetes `react-server-dom-*` | No directamente (ver nota) |
| `lodash` 4.18.1 (transitiva de `recharts`) | [GHSA-r5fr-rjxr-66jc](https://github.com/lodash/lodash/security/advisories/GHSA-r5fr-rjxr-66jc) (alta) y [GHSA-f23m-r3pf-42rh](https://github.com/lodash/lodash/security/advisories/GHSA-f23m-r3pf-42rh) (moderada) | 4.18.0 y 4.18.1 | No |
| `recharts` 2.15.4 y `date-fns` 3.6.0 | Ninguno para estos paquetes en OSV | No aplica | No |

- Nota sobre Next.js y React: `frontend/next.config.ts` (línea 5) activa `cacheComponents: true`, la función a la que apuntan varios de estos avisos. `frontend/src/` no usa la directiva `use cache` (búsqueda sin coincidencias). Next.js publicó un aviso con la misma condición que el de React (funciones `use cache` que devuelven varios typed arrays), GHSA-673q-mjm6-r5xr, corregido en 16.4.1. Mantener `next` en el último parche de 16.4.x es la forma de recibir estas correcciones.
- OSV también lista paquetes maliciosos con nombres parecidos a los del proyecto (`recharts-smart`, `date-fns-lite`, `lodash-lib`, entre otros). Al instalar, escribir el nombre exacto.

### Backend (PyPI)

| Paquete fijado | Avisos revisados | Corregido en | ¿Afecta? |
|---|---|---|---|
| `starlette` 1.10.0 | [GHSA-86qp-5c8j-p5mr](https://github.com/Kludex/starlette/security/advisories/GHSA-86qp-5c8j-p5mr) (moderada), [GHSA-wqp7-x3pw-xc5r](https://github.com/Kludex/starlette/security/advisories/GHSA-wqp7-x3pw-xc5r) (alta, `StaticFiles` en Windows), [GHSA-x746-7m8f-x49c](https://github.com/Kludex/starlette/security/advisories/GHSA-x746-7m8f-x49c) (moderada), [GHSA-jp82-jpqv-5vv3](https://github.com/Kludex/starlette/security/advisories/GHSA-jp82-jpqv-5vv3) (baja) y [GHSA-82w8-qh3p-5jfq](https://github.com/Kludex/starlette/security/advisories/GHSA-82w8-qh3p-5jfq) (alta) | Entre 1.0.1 y 1.3.1 | No |
| `pytest` 9.2.0 | [GHSA-6w46-j5rx-g56g](https://github.com/advisories/GHSA-6w46-j5rx-g56g) (moderada, CVE-2025-71176) | 9.0.3 | No |
| `fastapi` 0.165.0 y `pydantic` 2.14.4 | Ninguno para estos paquetes en OSV (los resultados de la búsqueda son de otros paquetes, como `fastapi-users` o `pydantic-ai`) | No aplica | No |
| `uvicorn` 0.54.0 | Solo avisos de 2020 con corrección publicada; la versión fijada es muy posterior | No aplica | No |

No revisados: `numpy`, `scipy`, `scikit-learn`, `pandas`, `h11`, `httpx`, `httpcore`, `anyio`, `certifi`, `idna`, `Pygments`, `python-dateutil`, `opentelemetry-api` y el resto de `requirements.txt`. El proyecto no tiene una herramienta de auditoría para Python: `pip-audit` sería una herramienta nueva y necesita aprobación (regla de no añadir dependencias). Alternativa manual, paquete por paquete: `https://osv.dev/list?ecosystem=PyPI&q=<paquete>`.

## 3. Validación de entradas (Requisitos 19.1 y 3.7)

### Frontend

- [ ] Convertir con `Number(texto)` y aceptar el valor solo si `Number.isFinite(valor)`. Antes, comprobar que el campo no está vacío: `Number("")` devuelve `0`, y un campo vacío no debe convertirse en 0 W. No validar con `parseFloat`, que acepta texto sobrante (`"12abc"` da 12).
- [ ] En español se escribe `12,5` y `Number("12,5")` da `NaN`: usar `<input type="number">` o normalizar la coma antes de convertir.
- [ ] Rechazar `NaN` e `±Infinity` antes de enviar. `JSON.stringify` los convierte en `null` ([MDN](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/JSON/stringify)): en un campo obligatorio el backend responde 422 con un mensaje genérico, y en uno opcional el valor llega como ausente sin ningún aviso.
- [ ] Rechazar negativos en potencia, energía, duración, tarifa y factor de emisión, con el mensaje en el idioma activo.
- [ ] Aplicar los mismos límites que `backend/app/models/schemas.py`: `power_w > 0`, `time_hours > 0`, `energy_kwh ≥ 0`, `tariff_usd_kwh > 0`, `emission_factor ≥ 0`, `apparent_power_va > 0`, `peak_power_kw > 0`, `current_a ≥ 0` y `resistance_ohm ≥ 0`; en simulación, `0 < daily_hours ≤ 24` y `period_days` entero mayor que 0.
- [ ] Duraciones: número finito y mayor que 0, en horas. Si se calculan a partir de fechas, las fechas deben ser válidas (`!Number.isNaN(fecha.getTime())`) y el fin posterior al inicio.
- [ ] Unidades: normalizar W/kW una sola vez (kW × 1000) antes de enviar, y rotular por separado potencia nominal, medida y activa (Requisitos 3.4 y 3.5).
- [ ] Series: no enviar más lecturas que `MAX_READINGS` (sección 5) y avisar antes de llamar al backend.
- [ ] Mostrar el `detail` de los errores 422 del backend, nunca trazas internas.
- [ ] Tratar como no fiables los datos leídos de `localStorage`, del modo demo o importados, y validar su forma y sus campos numéricos antes de usarlos. `frontend/src/lib/storage.ts` ya protege el acceso durante el renderizado en servidor (`typeof window`), envuelve `JSON.parse` en `try/catch` y devuelve `false` si el almacenamiento está lleno (`QuotaExceededError`).

### Backend

- [ ] En los esquemas nuevos (`schemas_*.py`), declarar los `float` como `FiniteFloat` o con `Field(..., allow_inf_nan=False)`. Pydantic acepta `inf`, `-inf` y `nan` por defecto (`allow_inf_nan` vale `True`), y `gt=0` por sí solo no rechaza `+inf` ([Pydantic, tipos](https://pydantic.dev/docs/validation/latest/api/pydantic/types/)).
- [ ] En las listas, validar también cada elemento: `list[FiniteFloat]` con `Field(..., min_length=1, max_length=MAX_READINGS)`. En Pydantic v2, `min_items` y `max_items` se sustituyen por `min_length` y `max_length`, y las restricciones de `Field` ya no se aplican a cada elemento de la lista ([guía de migración](https://pydantic.dev/docs/validation/latest/get-started/migration/)). `design.md` escribe `max_items=MAX_READINGS`; el nombre actual es `max_length`.
- [ ] En los servicios nuevos, pasar los escalares por `ensure_finite` (`backend/app/services/units.py`) y comprobar que los resultados también son finitos: el producto de dos números finitos grandes puede desbordar a `inf` sin excepción (por ejemplo, `1e308 * 10`).
- [ ] Traducir `ValueError` a HTTP 422 con un mensaje claro, como hace `backend/app/routers/calculations.py`.
- [ ] Ante series con datos insuficientes o no finitos, devolver un indicador (`warning`) en lugar de una excepción, como ya hacen `detect_zscore`, `detect_iqr` y `detect_isolation_forest` (`backend/app/services/anomaly.py`, líneas 48, 143 y 235) y `backend/app/services/statistics.py`.
- [ ] No usar `--reload` ni modo de depuración en producción. `render.yaml` arranca `uvicorn` sin `--reload`.

Estado de los endpoints existentes, que no se modifican por la regla de no alterar su comportamiento:

- `backend/app/services/energy_math.py` rechaza negativos pero no comprueba finitud (por ejemplo, líneas 20 a 23 de `calc_energy`).
- `AnomalyDetectionRequest.readings` (`backend/app/models/schemas.py`, línea 97) tiene `min_items=1` y ningún máximo. Lo acota `MAX_REQUEST_BYTES`: `RequestSizeLimitMiddleware` (`backend/app/main.py`, tarea 1.3) se aplica a todas las rutas.
- Resuelto: `backend/app/routers/anomalies.py` ya no expone `str(e)`. Ante un error inesperado registra la traza con `logger.exception` y responde 500 con el mensaje genérico `ANOMALY_DETECTION_ERROR_DETAIL` (Requisito 19.6). Los demás routers nuevos (`simulation`, `ehde`, `optimization`, `recommendations`, `demo`) siguen el mismo patrón; solo los `ValueError` de validación se traducen a 422 con su mensaje.

### Relaciones entre registros (Requisito 19.5)

- [ ] Cada equipo apunta a una instalación existente y cada lectura a un equipo existente. Si la lectura guarda `installationId`, debe coincidir con la instalación de su equipo.
- [ ] Al eliminar una instalación o un equipo, ofrecer borrar o reasignar sus registros hijos; las vistas ignoran las lecturas huérfanas sin romperse (`design.md`, Error Handling; tarea 2.2).
- [ ] Identificadores únicos. Resuelto en la tarea 6.1: `frontend/src/components/pages/ReadingsPage.tsx` (`newReadingId`) genera `rd-<UUID v4>` con `crypto.randomUUID()` o `crypto.getRandomValues()` y comprueba que no colisione con los ids existentes (Requisito 1.5). Instalaciones y equipos usan `Date.now()` y `Math.random()`: sirve como identificador local, no como valor secreto.
- [ ] Datos demo separados de los reales: claves `energiaviva_demo_*` frente a `energiaviva_*`. Restablecer la demo no borra datos reales (Requisito 16.5).
- [ ] El backend no guarda estado ni conoce las relaciones: valida cada petición por separado. La integridad referencial depende del `Storage_Layer` del frontend.

## 4. CORS por entorno (Requisito 19.3)

- `CORS_ORIGINS` es una lista separada por comas, sin espacios, con el esquema y sin barra final (`backend/.env.example`, `render.yaml`, `docs/DEPLOYMENT.md`). Si no se define, el valor por defecto es `http://localhost:3000` (`design.md`).
- Nunca `*` con `allow_credentials=True`. En una petición con credenciales, el servidor debe responder con un origen explícito, y el navegador bloquea la respuesta si recibe `*` ([MDN, CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS)).

- [x] `backend/app/main.py` lee `CORS_ORIGINS` con `get_cors_settings()` (`backend/app/config.py`, tarea 1.3 completada). Con orígenes explícitos usa `allow_credentials=True`; si alguna entrada es `*`, permite todos los orígenes, desactiva las credenciales y registra una advertencia.
- [ ] Ningún origen es `*`, ni en local ni en Render.
- [ ] En Render, `CORS_ORIGINS` contiene la URL exacta del frontend en Vercel y se define en Dashboard > Environment (`sync: false` en `render.yaml`).
- [ ] Las URL de preview de Vercel son distintas de la de producción: quedan bloqueadas salvo que se añadan de forma explícita. No usar comodines.
- [ ] `frontend/src/lib/api.ts` no usa `credentials: "include"` (búsqueda sin coincidencias), así que el frontend no envía cookies. Si sigue así, `allow_credentials=False` también funcionaría; lo deciden la tarea 1.3 y `design.md`, que hoy conserva `True` con orígenes explícitos.
- [ ] Opcional: limitar `allow_methods` a `["GET", "POST"]` y `allow_headers` a `["Content-Type"]`, que es lo que usa hoy `api.ts`.

Comprobación manual, con el backend arrancado en local (puerto 8000):

```powershell
# Origen permitido: debe mostrar http://localhost:3000
(Invoke-WebRequest -Uri "http://localhost:8000/health" -Headers @{ Origin = "http://localhost:3000" } -UseBasicParsing).Headers["access-control-allow-origin"]

# Origen no permitido: no debe mostrar nada
(Invoke-WebRequest -Uri "http://localhost:8000/health" -Headers @{ Origin = "https://example.com" } -UseBasicParsing).Headers["access-control-allow-origin"]
```

En producción, repetirlo con `<URL-del-backend>` y el origen del frontend. En el navegador, un origen no permitido aparece como error CORS en la consola.

## 5. Límites de tamaño (Requisito 19.4)

`MAX_READINGS` y `MAX_REQUEST_BYTES` se definen en `backend/app/config.py`, que la tarea 1.3 crea en paralelo; al redactar esta nota el archivo aún no existía. Los valores no se repiten aquí para que no se desincronicen: consultar `config.py`, y `main.py` para el código de estado que se devuelve al superar el límite de bytes.

| Constante | Qué limita | Dónde se aplica |
|---|---|---|
| `MAX_READINGS` | Número de lecturas de una serie | `Field(..., max_length=MAX_READINGS)` en los esquemas nuevos; un exceso devuelve HTTP 422 (`design.md`, Error Handling) |
| `MAX_REQUEST_BYTES` | Tamaño del cuerpo de la petición HTTP | Límite que define la tarea 1.3 (ver `main.py`) |

- [ ] Ambas constantes se definen solo en `config.py` y se importan desde ahí.
- [ ] Toda lista de los esquemas nuevos (EHDE, simulación, optimizador, recomendaciones) tiene un máximo.
- [ ] El límite de bytes también se aplica cuando la petición no trae `Content-Length` (cuerpo enviado por partes).
- [ ] `POST /api/anomalies/detect`, cuya lista no tiene máximo, queda cubierto por `MAX_REQUEST_BYTES` si el límite es global.
- [ ] El generador demo produce series de `MAX_READINGS` lecturas como máximo, para que la demo no choque con su propio límite.
- [ ] El frontend avisa antes de enviar una serie mayor que el límite. Si el valor cambia en `config.py`, se actualiza también en el frontend.
- [ ] Prueba manual: una petición con `MAX_READINGS + 1` lecturas a un endpoint nuevo devuelve 422.

## 6. Secretos fuera del código (Requisitos 19.6 y 20.3)

- [ ] Hoy el proyecto no necesita secretos: `CORS_ORIGINS`, `PYTHON_VERSION` y `NEXT_PUBLIC_API_URL` no lo son.
- [ ] Nunca poner un secreto en una variable `NEXT_PUBLIC_*`: Next.js la incrusta en el JavaScript del navegador al compilar (`frontend/.env.example`, `docs/DEPLOYMENT.md`).
- [ ] El `.gitignore` de la raíz y `frontend/.gitignore` excluyen `.env`, `.env.local` y `.env.*`, salvo `.env.example`. Comprobar que `frontend/.env.local` no está versionado: `git ls-files frontend/.env.local` no debe mostrar nada (pasos en la cabecera de `.gitignore`).
- [ ] En Render, los valores sensibles se introducen en el Dashboard (`sync: false`), nunca como `value:` en `render.yaml`.
- [ ] Antes de publicar, buscar en el IDE `password`, `secret`, `token`, `api_key` y `PRIVATE KEY`, excluyendo `node_modules`, `venv` y `Kiro/`.
- [ ] Si un secreto llegó a un commit, rotarlo: sacarlo del índice no lo borra del historial.
- [ ] No escribir en los logs cuerpos de petición ni variables de entorno.

## 7. Datos personales

- [ ] Los `INFORME_TECNICO*.md` contienen rutas personales del equipo local y están en `.gitignore`; el patrón también cubre `INFORME_TECNICO_V7.md`. Si ya estaban versionados: `git ls-files INFORME_TECNICO*.md` y, si aparecen, `git rm --cached INFORME_TECNICO*.md`, que no borra los archivos del disco. Sacarlos del índice no los elimina del historial ya publicado: decidirlo antes de hacer público el repositorio.
- [ ] Hallazgo de esta revisión: `.kiro/specs/tasks.md` (línea 118) contiene una ruta absoluta con el nombre de usuario de Windows, y `.kiro/` sí se versiona. Sustituirla por una ruta relativa antes de publicar; la tarea 17.4 edita ese archivo.
- [ ] Los entornos y cachés locales (`backend/venv/`, `.pytest_cache/`, `frontend/.next/`, `Kiro/`) pueden contener rutas absolutas; todos están en `.gitignore`.
- [ ] Los datos de la persona usuaria se guardan en el `localStorage` de su navegador; el backend no los almacena (`docs/DEPLOYMENT.md`).
- [ ] En las capturas y el vídeo de la submission, usar el modo demo (datos sintéticos) y no mostrar rutas, nombres de usuario ni pestañas personales.
- [ ] Los CSV y los informes impresos pueden incluir nombres y ubicaciones de instalaciones: compartirlos con ese cuidado.

## 8. Decisiones pendientes de la propietaria

1. `uuid`: opción A, B o C (sección 1.4), después de confirmarlo con `npm.cmd audit`.
2. Mensaje del error 500 de `POST /api/anomalies/detect` (sección 3).
3. `allow_credentials`, dado que el frontend actual no envía credenciales (sección 4).
4. Ruta personal en `.kiro/specs/tasks.md` (sección 7).
5. Auditoría de dependencias Python: revisión manual en OSV o aprobación de `pip-audit` como herramienta nueva (sección 2).

## Fuentes consultadas

Consultadas al redactar esta nota (tarea 13.3 del spec V7). Contenido reformulado para cumplir con las restricciones de licencia.

- Avisos: GitHub Advisory Database y OSV (rangos de versiones afectadas y corregidas en `https://api.osv.dev/v1/vulns/<ID>`). Los enlaces de cada aviso están en la sección 2.
- npm: [npm audit](https://docs.npmjs.com/cli/v11/commands/npm-audit), [npm update](https://docs.npmjs.com/cli/v11/commands/npm-update) y [package.json](https://docs.npmjs.com/cli/v11/configuring-npm/package-json) (campo `overrides`).
- Next.js: [publicación de seguridad de noviembre de 2026](https://nextjs.org/blog/november-2026-security-release).
- uuid: notas de versión [11.1.1](https://github.com/uuidjs/uuid/releases/tag/v11.1.1) y [14.0.0](https://github.com/uuidjs/uuid/releases/tag/v14.0.0).
- Pydantic: [tipos (`FiniteFloat`, `allow_inf_nan`)](https://pydantic.dev/docs/validation/latest/api/pydantic/types/) y [guía de migración a v2](https://pydantic.dev/docs/validation/latest/get-started/migration/).
- MDN: [CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS), [JSON.stringify](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/JSON/stringify) y [crypto.randomUUID](https://developer.mozilla.org/en-US/docs/Web/API/Crypto/randomUUID).
