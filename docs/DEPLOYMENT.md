# Despliegue: backend en Render y frontend en Vercel

Este documento prepara el despliegue; no publica nada. Crear las cuentas, conectar el repositorio y desplegar son pasos manuales de la propietaria. Aquí no hay URLs reales: `<URL-del-backend>` y `<URL-del-frontend>` son marcadores que se sustituyen por las URLs que asignen Render y Vercel.

| Parte | Plataforma | Archivos de configuración |
|---|---|---|
| Backend FastAPI (`backend/`) | Render, servicio web Python definido en un Blueprint | `render.yaml`, `backend/.python-version`, `backend/requirements.txt` |
| Frontend Next.js (`frontend/`) | Vercel, con Root Directory `frontend` | `frontend/package.json` (`engines.node`) |

## Versiones fijadas

| Componente | Versión | Dónde se fija | Justificación |
|---|---|---|---|
| Python | `3.14.10` | `PYTHON_VERSION` en `render.yaml` y `backend/.python-version` | Render la usa por defecto en los servicios creados desde el 2026-11-03 y admite cualquier versión publicada desde la 3.7.3. Es también la versión del entorno local (`backend/venv/pyvenv.cfg`). |
| Node.js | `26.x` | `engines.node` en `frontend/package.json` | Vercel ofrece 26.x (por defecto), 24.x y 22.x, y solo deja elegir la versión mayor. `engines.node` prevalece sobre el ajuste del proyecto en Vercel. Node 26 es LTS y, según `design.md`, es la versión mayor del Node local (26.13.1). |
| Next.js | `16.4.6` (sin cambios) | `dependencies` de `frontend/package.json` | Exige Node ≥ 20.9 (guía de instalación y campo `engines` del paquete instalado: `>=20.9.0`). 26.x lo cumple. |

**`PYTHON_VERSION` además de `.python-version`.** La guía de Render sitúa `.python-version` en la raíz del repositorio y no aclara si, con `rootDir: backend`, lee `backend/.python-version`. La variable `PYTHON_VERSION` tiene la máxima precedencia y elimina esa duda. Si cambia la versión, hay que actualizar a la vez `render.yaml`, `backend/.python-version` y `backend/.env.example`.

**Ruedas para Python 3.14 en Linux.** Los runtimes nativos de Render funcionan sobre Debian 12 (glibc 2.36). PyPI publica ruedas `cp314` para Linux glibc, x86-64 y ARM64, de las dependencias con código compilado, así que `pip` no debería compilar nada:

| Paquete | Rueda Linux para CPython 3.14 |
|---|---|
| numpy 2.5.5 | `manylinux_2_27` / `manylinux_2_28` |
| scipy 1.18.1 | `manylinux_2_27` / `manylinux_2_28` |
| scikit-learn 1.9.1 | `manylinux_2_27` / `manylinux_2_28` |
| pandas 3.1.1 | `manylinux_2_24` / `manylinux_2_28` |
| pydantic 2.14.4 | `py3-none-any` (Python puro) |
| pydantic_core 2.50.5 | `manylinux2014` (`manylinux_2_17`) |

Esto se comprobó en las páginas de archivos de PyPI, sin ejecutar ninguna instalación. El primer log de build de Render lo confirmará.

## 1. Backend en Render

Antes de empezar:

- El repositorio, con `render.yaml` en la raíz, debe estar subido a GitHub, GitLab o Bitbucket.
- `backend/app/main.py` ya lee `CORS_ORIGINS` mediante `get_cors_settings()` de `backend/app/config.py` (tarea 1.3, completada). Si la variable no se define, el backend solo acepta `http://localhost:3000` y el navegador bloquea las llamadas desde Vercel; por eso hay que definirla en Render (paso 3).
- `render.yaml` no fija `region`, así que Render usará `oregon`. La región no se puede cambiar después de crear el servicio. Para usar otra (`ohio`, `virginia`, `frankfurt` o `singapore`), añadir `region:` al servicio en `render.yaml` antes de crear el Blueprint.

Pasos:

1. En el Dashboard de Render, elegir **New > Blueprint**, conectar el repositorio y elegir la rama. La ruta del Blueprint por defecto es `render.yaml`.
2. Revisar el plan: un servicio web `energiaviva-ai-backend`, runtime `python`, plan `free`, `rootDir: backend`.
3. Render pide el valor de `CORS_ORIGINS` porque está declarado con `sync: false`. Si el frontend aún no existe, poner `http://localhost:3000` de forma provisional; se corrige en el paso 6 de Vercel.
4. Pulsar **Deploy Blueprint**. Dentro de `backend/`, Render ejecuta `pip install -r requirements.txt` y arranca con `uvicorn app.main:app --host 0.0.0.0 --port $PORT`. Render define `PORT`.
5. Copiar la URL del servicio que muestra el Dashboard (`<URL-del-backend>`). Comprobar que `<URL-del-backend>/health` devuelve `"status": "ok"` y que `<URL-del-backend>/docs` abre la documentación de la API. Render también usa `/health` como health check (`healthCheckPath`).

## 2. Frontend en Vercel

1. En Vercel, crear un proyecto nuevo e importar el mismo repositorio.
2. En **Root Directory**, pulsar **Edit** y elegir `frontend`. Vercel detecta Next.js y usa el script `build` de `package.json` (`next build`).
3. En **Environment Variables**, añadir `NEXT_PUBLIC_API_URL` con el valor `<URL-del-backend>`, sin barra final, para Production (y Preview si se usa).
4. No hace falta elegir la versión de Node: Vercel toma `26.x` de `engines.node`.
5. Desplegar y copiar la URL de producción (`<URL-del-frontend>`).
6. En Render, abrir el servicio, ir a **Environment** y cambiar `CORS_ORIGINS` por `<URL-del-frontend>`: el origen exacto con `https://` y sin barra final; si hay varios, separados por comas y sin espacios. Guardar con **Save and deploy**: basta con redesplegar el build existente, porque el backend lee la variable al arrancar. Las sincronizaciones posteriores del Blueprint ignoran las variables `sync: false`, así que este valor se mantiene desde el Dashboard.

`NEXT_PUBLIC_API_URL` se incrusta en el JavaScript durante `next build`, y en Vercel los cambios de variables solo afectan a despliegues nuevos. Si cambia la URL del backend, hay que volver a desplegar el frontend.

## Variables de entorno

| Variable | Dónde | Valor | Cómo se define |
|---|---|---|---|
| `CORS_ORIGINS` | Render (backend) | Origen u orígenes del frontend, separados por comas. Nunca `*`. | Render lo pide al crear el Blueprint (`sync: false`); después, Dashboard > Environment. |
| `PYTHON_VERSION` | Render (backend) | `3.14.10` | `value` en `render.yaml`. |
| `PORT` | Render (backend) | Lo asigna Render | No se configura. |
| `NEXT_PUBLIC_API_URL` | Vercel (frontend) | `<URL-del-backend>`, sin barra final | Project Settings > Environment Variables. Es público porque va en el bundle del navegador: nunca debe contener secretos. |

Para desarrollo local, ver `backend/.env.example` y `frontend/.env.example`.

## Aviso: plan gratuito de Render

- Render suspende un servicio web gratuito tras 15 minutos sin tráfico entrante. La siguiente petición lo reactiva, y eso tarda alrededor de un minuto: la primera llamada tras un periodo de inactividad es lenta y el frontend puede mostrar el backend como desconectado hasta que responda. Antes de una demo o de la evaluación del jurado, abrir `<URL-del-backend>/health` y esperar la respuesta.
- El sistema de archivos es efímero y se pierde en cada redespliegue, reinicio o suspensión. El backend no guarda datos en disco (los datos de la persona usuaria están en el `localStorage` del navegador), así que no le afecta.
- Cada workspace tiene 750 horas gratuitas al mes. Si se agotan, Render suspende los servicios gratuitos hasta el mes siguiente.
- `render.yaml` declara `plan: free` porque, si se omite, Render crea el servicio con el plan de pago `0.5c-512mb`.

## Pasos manuales pendientes (propietaria)

1. Verificar en local antes de publicar: `backend\venv\Scripts\python.exe -m pytest -q` en `backend/` y `npm.cmd run build` en `frontend/`. La próxima `npm.cmd install` puede añadir `engines` a la entrada raíz de `frontend/package-lock.json`; es un cambio esperado.
2. Subir el repositorio a un proveedor Git, incluidos `render.yaml`, `backend/.python-version` y `frontend/.env.example` (ya no lo ignora `frontend/.gitignore` gracias a la excepción `!.env.example`).
3. Crear las cuentas de Render y Vercel y seguir las secciones 1 y 2.
4. Escribir las URLs reales en la documentación solo después de desplegar.

## Fuentes consultadas

Consultadas al preparar este documento (tarea 13.2 del spec V7). Contenido reformulado para cumplir con las restricciones de licencia.

- Render: [versión de Python](https://render.com/docs/python-version), [especificación del Blueprint `render.yaml`](https://render.com/docs/blueprint-spec), [Blueprints](https://render.com/docs/infrastructure-as-code), [monorepos y `rootDir`](https://render.com/docs/monorepo-support), [runtimes nativos](https://render.com/docs/native-runtimes), [instancias gratuitas](https://render.com/docs/free), [variables de entorno](https://render.com/docs/configure-environment-variables), [health checks](https://render.com/docs/health-checks).
- Vercel: [versiones de Node.js admitidas](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions), [Root Directory](https://vercel.com/docs/builds/configure-a-build#root-directory), [monorepos](https://vercel.com/docs/monorepos), [variables de entorno](https://vercel.com/docs/environment-variables).
- Node.js: [calendario de versiones](https://nodejs.org/en/about/previous-releases).
- Next.js: [requisitos del sistema](https://nextjs.org/docs/app/getting-started/installation), más la documentación local de la versión instalada: `frontend/node_modules/next/dist/docs/01-app/01-getting-started/01-installation.md`, `frontend/node_modules/next/dist/docs/01-app/02-guides/environment-variables.md` y el campo `engines` de `frontend/node_modules/next/package.json`.
- PyPI, archivos de cada versión fijada: [numpy 2.5.5](https://pypi.org/project/numpy/2.5.5/#files), [scipy 1.18.1](https://pypi.org/project/scipy/1.18.1/#files), [scikit-learn 1.9.1](https://pypi.org/project/scikit-learn/1.9.1/#files), [pandas 3.1.1](https://pypi.org/project/pandas/3.1.1/#files), [pydantic 2.14.4](https://pypi.org/project/pydantic/2.14.4/#files), [pydantic-core 2.50.5](https://pypi.org/project/pydantic-core/2.50.5/#files).
