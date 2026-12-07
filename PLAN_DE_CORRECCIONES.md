# Plan de correcciones de Bolsillo Financiero

Basado en `AUDITORIA_INTEGRAL.md` (HEAD `e094462`, 25-nov-2026). **Nada de esto está aplicado.** Cada tarea requiere autorización antes de implementarse.

Convenciones:
- **Esfuerzo:** S (menos de medio día), M (1-3 días), L (más de 1 semana).
- **Dep.:** tareas que deben completarse antes.
- Toda tarea termina con `npm test` en verde y una prueba nueva que falla antes de la corrección y pasa después.

---

## P0 · Inmediato (antes de seguir usando la app con datos reales)

### T01 · Revocar claves expuestas y limpiar `.env` (SEC-03)
- **Esfuerzo:** S · **Dep.:** ninguna
- **Pasos:**
  1. En Google AI Studio, eliminar las dos claves que aparecen comentadas en `.env` y rotar la clave activa.
  2. Borrar las líneas comentadas.
  3. Actualizar la variable en Render.
- **Aceptación:** `.env` solo contiene variables activas, y las claves antiguas aparecen como eliminadas en el proveedor.
- **Verificación:** el asistente responde con la clave nueva; una petición con una clave antigua devuelve 401/403 del proveedor.

### T02 · Separar desarrollo y producción (OPS-01)
- **Esfuerzo:** S · **Dep.:** T03 (respaldo previo)
- **Pasos:**
  1. Crear un proyecto o instancia de RTDB para desarrollo, o usar `DATA_BACKEND=local` en el PC.
  2. Añadir `FINANZAS_ENV` (development/production).
  3. Si `FINANZAS_ENV=development` y `FIREBASE_DATABASE_URL` coincide con la URL de producción (variable `FINANZAS_PROD_DB_HOST`), abortar el arranque.
  4. Corregir el paso 3 del README («usa el mismo proyecto…»).
- **Aceptación:** `npm start` en el PC no puede abrir los datos de producción.
- **Verificación:** una prueba de arranque en `test/api.test.js` que lance el servidor con esa combinación y espere el código de salida distinto de 0 y el mensaje de error.

### T03 · Respaldos automáticos y reset protegido (DAT-01)
- **Esfuerzo:** M · **Dep.:** ninguna
- **Pasos:**
  1. `store.backup(data, motivo)`. En local escribe `data/backups/AAAA-MM-DDTHH-mm-<motivo>.json` y rota 30 copias. En Firebase escribe en `/finanzas/backups/<marca>` con la misma rotación.
  2. Llamar a `backup` antes de `/api/reset`, `/api/demo`, el cambio de moneda base y la importación de CSV.
  3. `/api/reset` exige `{ "confirm": "BORRAR" }`; la interfaz pide escribirlo.
  4. Respaldo diario programado (temporizador en el servidor al primer acceso del día, o tarea externa).
  5. Documentar la restauración con `FINANZAS_RESTORE_FILE` y probarla.
- **Aceptación:** tras un reset existe un respaldo restaurable que reproduce el estado anterior byte a byte (salvo el token).
- **Verificación:**
  - Prueba de API: reset sin confirmación devuelve 400.
  - Con confirmación crea un archivo de respaldo; restaurarlo en un `DATA_DIR` vacío devuelve el mismo `/api/state`.

### T04 · Escapar el nombre de la tarjeta en el formulario de compra (SEC-02)
- **Esfuerzo:** S · **Dep.:** ninguna
- **Cambio:** en `public/app.js:2318`, usar `` `Nueva compra · ${esc(fromCard.name)}` ``. Revisar con `grep` otras interpolaciones de `.name`, `.description` o `.text` sin `esc` en plantillas HTML.
- **Aceptación:** con una tarjeta llamada `<b>x</b>`, `#dialog-title` no tiene elementos hijos y muestra el texto literal.
- **Verificación:** una prueba en `test/frontend-helpers.test.js` (función de título extraída) o una prueba E2E de navegador (T19).

### T05 · Disciplina de control de versiones (PROC-01)
- **Esfuerzo:** S · **Dep.:** ninguna
- **Pasos:**
  - Commits pequeños por función.
  - `git push` al final de cada sesión.
  - `git stash push -u` o `git worktree` antes de cambiar de rama.
  - Proteger `main` en GitHub.
- **Aceptación:** `git status` limpio al cerrar cada jornada de trabajo; `main` solo recibe cambios por PR.

---

## P1 · Corto plazo (1-2 semanas)

### T06 · Abono frente a compra con tarjeta en el analizador (LOG-01)
- **Esfuerzo:** M · **Dep.:** ninguna
- **Cambio:** en `lib/parser.js:353-356`, reconocer «pagar/cancelar/abonar (la|mi)? <tarjeta>» como abono, salvo que haya un marcador de compra («con», «usando», «en <comercio>»).
- **Aceptación:**
  - «pagué la visa 300 mil», «cancelé la visa 300 mil» y «pasé 100 mil de nequi a la visa» dan `type:'transfer', creditAction:'payment'`.
  - «pagué 300 mil con la visa en Éxito» sigue siendo una compra.
- **Verificación:** 6 casos nuevos en `test/parser.test.js` y una prueba de API de `/api/ingest` en la que la deuda baja. Ejecutar `npm run eval:asistente -- --modo local --dialogos` sin regresiones.

### T07 · Evitar montos fantasma por números de la descripción (LOG-02)
- **Esfuerzo:** M · **Dep.:** T06 (mismo archivo; hacerlas en serie)
- **Cambio:** en `lib/parser.js:238-254`:
  - dividir en varios movimientos solo si cada monto tiene un marcador o hay un separador;
  - excluir números que pertenezcan a nombres de cuenta, años (19xx/20xx) y los que van tras recibo, factura, habitación o calle;
  - no tomar «4k» como monto salvo en un contexto monetario.
- **Aceptación:**
  - «pagué el recibo 2024 de luz 80 mil» da 1 movimiento de 80.000.
  - «netflix 4k 45 mil» da 1 de 45.000.
  - «almuerzo 20 mil y taxi 12 mil» sigue dando 2.
- **Verificación:** casos positivos y negativos en `parser.test.js`.

### T08 · Lista blanca de la salida de la IA y de los campos de ingest (SEC-01, SEC-07)
- **Esfuerzo:** S · **Dep.:** ninguna
- **Cambio:**
  - En `lib/ai.js:155`, filtrar cada item a los campos de `PARSE_SCHEMA`.
  - En `commitIngest`, descartar `recurringId`, `fromAccountId:'__external__'`, `includedInInitialDebt`, `legacyCutDate` y `source`.
  - En `buildTx`, el origen lo decide el servidor (lista blanca: manual, csv, chat, recurrente, extracto, whatsapp, atajo, notificacion).
- **Aceptación:** un proveedor simulado que devuelve campos extra no crea abonos externos ni pagos de recurrentes.
- **Verificación:** una prueba nueva en `test/assistant.test.js`, con el patrón de proveedor simulado ya existente.

### T09 · Sacar la IA del candado en el webhook de WhatsApp (REN-01)
- **Esfuerzo:** S · **Dep.:** T08
- **Cambio:** en `server.js:1648-1660`, instantánea → `parseWithAI` fuera del candado → `operation(() => commitIngest(...))` por mensaje, manteniendo la deduplicación por `whatsappId`.
- **Aceptación:** con un proveedor simulado que tarda 3 s, un `GET /api/state` en paralelo responde en menos de 500 ms.
- **Verificación:** una prueba nueva en `api.test.js` (webhook firmado con el secreto de prueba).

### T10 · Idempotencia de las creaciones y bloqueo del doble envío (API-01, FE-08)
- **Esfuerzo:** M · **Dep.:** ninguna
- **Cambio:**
  - El cliente genera `requestId` (32 hex) por cada envío de formulario o acción.
  - El servidor deduplica en `POST /api/transactions`, `/api/transfers`, `/api/lists*`, `/api/plans*` y `/api/recurring` (memoria de 24 h, o guardando el id en el registro).
  - El manejador genérico de `submit` (`public/app.js:3895`) deshabilita el botón mientras dura el envío.
  - «Reintentar» reutiliza el mismo `requestId`.
- **Aceptación:** dos `POST` idénticos con el mismo `requestId` dan un solo registro.
- **Verificación:** una prueba de API y una E2E de doble clic (T19).

### T11 · Fechas inválidas devuelven 400 (LOG-09)
- **Esfuerzo:** S · **Dep.:** ninguna
- **Cambio:** en `server.js:372` y `557`, si `input.date` viene informada (distinta de `undefined`) y no es válida, devolver `httpError(400, 'Fecha inválida')`. El analizador no debe convertir «31/02» en hoy: debe dejar el movimiento pendiente de fecha.
- **Aceptación:** `PUT /api/transactions/:id` con `{date:''}` devuelve 400 y no modifica nada.
- **Verificación:** una prueba de API y un caso en el analizador.

### T12 · Fecha de pago con corte y pago al final del mes (LOG-11)
- **Esfuerzo:** S · **Dep.:** ninguna
- **Cambio:** en `lib/credit.js:29-31`, decidir el mes de pago comparando los días configurados, antes de recortarlos al último día.
- **Aceptación:** corte 28 y pago 30 da feb→02-28 (o el último día) y nunca un mes repetido.
- **Verificación:** casos 28/30, 31/5 y 29/31 en 2026 y 2028 en `test/credit.test.js`.

### T13 · Conversión segura de monedas (LOG-06, LOG-07)
- **Esfuerzo:** M · **Dep.:** ninguna
- **Cambio:**
  - `convertSync` devuelve `null` si falta una tasa; los consumidores muestran «sin tasa».
  - Validar `Number.isFinite(r) && r > 0` para cada tasa recibida (`lib/rates.js:49`).
  - Guardar `rateSource` y `rateAt` en cada movimiento convertido; la interfaz marca «tasa estimada».
- **Aceptación:** una tasa negativa de la API se rechaza; un movimiento con tasa de respaldo queda marcado.
- **Verificación:** `test/rates.test.js` (respuesta simulada con valores 0, -1 y "x").

### T14 · Accesibilidad crítica (FE-01, FE-02)
- **Esfuerzo:** S · **Dep.:** ninguna
- **Cambio:**
  - Quitar `aria-busy` tras el primer render, en `showLogin` y en el error de arranque.
  - Mover `watchConnection` fuera de `start()` (`public/app.js:4220`) con una marca de una sola vez.
- **Aceptación:** `main` no tiene `aria-busy` tras cargar; tras 3 reconexiones solo hay 1 listener `online`.
- **Verificación:** una prueba E2E de navegador (T19) o una revisión manual con DevTools (`getEventListeners(window)`).

---

## P2 · Mediano plazo (≈ 1 mes)

| ID | Tarea | Hallazgos | Esf. | Dep. | Criterio de aceptación | Verificación |
| --- | --- | --- | --- | --- | --- | --- |
| T15 | Retiros a Efectivo, autotransferencias como error, «mil millones» | LOG-03, LOG-04, LOG-05 | S | T07 | «retiré 200 mil del cajero» es una transferencia a Efectivo; «de nequi a nequi» pide aclarar; «tres mil millones» = 3e9 | `parser.test.js` |
| T16 | Redondeo por moneda en servidor y cliente | LOG-08, LOG-20 | M | ninguna | COP sin decimales; 0,001 se rechaza | Unitarias + API |
| T17 | Zona horaria configurable única | LOG-10 | M | ninguna | Con `TZ=UTC` en el proceso, «hoy» sigue siendo el de `settings.timeZone` | Prueba de API con TZ=UTC a las 23:30 de Bogotá (reloj simulado) |
| T18 | Sobrepagos, cuenta borrada en propuestas, metas concurrentes, período inválido | LOG-12, LOG-14, LOG-18, LOG-15 | M | ninguna | Un sobrepago exige confirmación; una propuesta con cuenta borrada da 409; un período inválido da un error controlado | API + `assistant.test.js` |
| T19 | Suite E2E de navegador (Playwright) en CI | QA-01 | M | T20 | 8 flujos: registrar, editar, deshacer, abonar, extracto, confirmar propuesta, CSV, sin conexión | CI en verde |
| T20 | CI/CD y observabilidad | OPS-02, MEJ-10 | M | ninguna | GitHub Actions con `npm ci && npm test` y cobertura; `/healthz?deep=1` lee el almacén; logs JSON con id de petición; procedimiento de rollback en el README | Pipeline en verde; health falla si Firebase no responde |
| T21 | Prueba intermitente | QA-01 | S | ninguna | `checkTime` con tolerancia de ±1 s | 10 ejecuciones seguidas en verde |
| T22 | Sesión sin viaje a Google por petición | REN-02 | S | ninguna | Comprobación de revocación con caché de 5 min | Prueba de `session.test.js` con un `auth` simulado que cuenta llamadas |
| T23 | Tasas en segundo plano | REN-03 | S | T13 | Ninguna operación espera un fetch de tasas | Prueba con un fetch simulado lento |
| T24 | Contraste AA y campos | FE-03, FE-11 | S | ninguna | Todos los pares de texto ≥ 4,5:1, bordes ≥ 3:1, objetivos ≥ 44 px | Lighthouse o axe sin errores de contraste |
| T25 | Streaming con timeout y botón Detener | FE-04 | S | ninguna | El chat se desbloquea a los 90 s como máximo | E2E con un servidor simulado colgado |
| T26 | Conservar borradores de formularios | FE-05 | M | ninguna | Tras un 401 y volver a iniciar sesión, el formulario recupera lo escrito | E2E |
| T27 | SW generado desde el manifiesto de vendor | FE-06 | S | ninguna | Una prueba compara `sw.js` VENDOR con `vendor/manifest.json` | `frontend-helpers.test.js` |
| T28 | Tokens de automatización por integración | SEC-04 | M | T08 | Tokens con nombre, hash, último uso y revocación individual | API |
| T29 | CSV robusto | LOG-13, LOG-22, LOG-23 | M | ninguna | Una comilla sin cerrar da 400 con número de línea; las fórmulas con espacios se neutralizan; la exportación incluye transferencias | `csv.test.js` |

## P3 · Largo plazo (trimestre)

| ID | Tarea | Hallazgos | Esf. | Dep. | Criterio de aceptación |
| --- | --- | --- | --- | --- | --- |
| T30 | Persistencia por registros con transacciones y migraciones versionadas | ARQ-01, MEJ-02 | L | T03, T20 | Una escritura no reserializa todo el historial; 50.000 movimientos con `POST` en menos de 100 ms (p95) |
| T31 | Extraer el dominio contable y un router declarativo | ARQ-02, MEJ-01 | L | T20 | `server.js` por debajo de 400 líneas; dominio con pruebas unitarias puras |
| T32 | Dinero en unidades enteras | MEJ-03 | L | T16, T30 | Ningún `Math.round(x*100)/100` en el dominio |
| T33 | Bandeja de revisión para automatizaciones | MEJ-04 | M | T06, T07 | Lo ambiguo queda «por revisar» y no afecta los saldos hasta aprobarlo |
| T34 | Modularizar `app.js` y quitar código muerto | MEJ-08, FE-07 | L | T19 | Módulos por vista; un único `esc`; sin variables muertas |
| T35 | Presupuesto mensual de IA | MEJ-09, SEC-08 | S | ninguna | Al superar el tope configurable, el asistente pasa a modo local y lo avisa; `/api/parse` con rate limit |
| T36 | Endurecer cabeceras y CSP de estilos | SEC-06 | M | T34 | HSTS, Permissions-Policy, COOP; `style-src 'self'` sin `unsafe-inline` |
| T37 | Limpieza de dependencias | DEP-01 | S | ninguna | Sin `canvas-confetti` ni `imask`; `npm ls` sin paquetes sobrantes; bibliotecas de frontend en `devDependencies`; vendor con versión y hash |
| T38 | BAJO restantes | SEC-05, SEC-09, SEC-10, REN-04 a 06, FE-09, FE-10, FE-12 a FE-15, LOG-16, LOG-17, LOG-19, LOG-21, LOG-24, LOG-25 | M | según el caso | Cada uno con su prueba, según la tabla 7.3 de la auditoría |

---

## Orden sugerido y dependencias

```
T01 ─┐
T03 ─┴─► T02
T04, T05 (independientes)
T06 ─► T07 ─► T15
T08 ─► T09
T08 ─► T28
T13 ─► T23
T20 ─► T19 ─► T34 ─► T36
T03 + T20 ─► T30 ─► T32
T06 + T07 ─► T33
```

**Riesgos transversales:**
- Los cambios en `lib/parser.js` afectan al registro manual, al asistente y a las automatizaciones a la vez: ejecutar siempre `parser.test.js`, `api.test.js` y el evaluador del asistente.
- Cualquier migración de datos (T16, T30, T32) debe ir precedida de un respaldo (T03) y probarse primero en el entorno de desarrollo (T02).
