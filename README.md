# Bolsillo Financiero

App de finanzas personales (**Bolsillo**) con registro por voz y texto natural, IA opcional con OpenAI o Gemini, planes (límites y metas), recurrentes, listas compartidas y automatizaciones.

## Cómo iniciarla

Requiere [Node.js](https://nodejs.org) 22 o superior.

```bash
npm install
```

```bash
npm start
```

Abre <http://localhost:3000>. En modo local los datos se guardan en `data/db.json`.

En **Más → Ajustes → Datos** puedes descargar un respaldo JSON con tus movimientos, cuentas, planes, presupuestos, recurrentes, listas y preferencias. El respaldo no incluye el token de automatizaciones. Los datos de ejemplo solo pueden cargarse con un historial vacío.

## Guardar todo en Supabase

Con `DATA_BACKEND=supabase` los datos viven en Supabase Postgres y el inicio de sesión usa Supabase Auth. El historial completo se guarda en una fila de la tabla `finanzas_state`; una columna `version` impide que dos servidores se pisen los cambios.

1. En [Supabase](https://supabase.com/dashboard) crea un proyecto dedicado a Bolsillo.
2. En **SQL Editor**, ejecuta el contenido de `supabase/schema.sql`. Crea la tabla con RLS activo y sin políticas: las claves públicas no pueden leerla.
3. En **Authentication → Sign In / Providers**, deja activo **Email** y desactiva **Allow new users to sign up**. En **Authentication → Users → Add user**, crea tu cuenta con correo y contraseña (marca *Auto Confirm User*) y copia su **UID**.
4. En **Project Settings → API Keys**, copia la clave pública (`sb_publishable_…`, o la antigua `anon`) y la clave secreta (`sb_secret_…`, o la antigua `service_role`). La URL del proyecto está en **Project Settings → Data API**.
5. En `.env` pon `DATA_BACKEND=supabase` y completa `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` (secreta), `SUPABASE_ANON_KEY` (pública) y `SUPABASE_OWNER_ID` (el UID). La clave secreta da acceso total a la base: déjala solo en el servidor.
6. **Copia tus datos** antes del primer arranque con Supabase. Con las variables `FIREBASE_*` todavía en el `.env`:

   ```bash
   npm run migrar:supabase
   ```

   El script lee Firebase sin modificarlo, escribe en Supabase y comprueba que Supabase devuelve exactamente los mismos datos, incluido el token de automatizaciones. Se niega a sobrescribir una fila existente salvo con `--reemplazar`. También acepta un archivo: `npm run migrar:supabase -- --desde respaldo.json` (un respaldo descargado de la app no trae el token: genera uno nuevo después).
7. Reinicia con `npm start` e inicia sesión con la cuenta de Supabase. Cuando todo esté verificado, puedes quitar las variables `FIREBASE_*`.

La sesión se renueva sola durante un año desde la última renovación. **Cerrar sesión** revoca las sesiones en todos los dispositivos. Para el desarrollo local usa `DATA_BACKEND=local` o un proyecto de Supabase distinto al de producción.

### Usar conectores de IA (Claude, ChatGPT, Antigravity) con Supabase

Si ejecutas `supabase/schema.sql` en **SQL Editor**, tu proyecto queda preparado para conectar el **MCP / conector oficial de Supabase** en **Claude**, **ChatGPT** o **Antigravity**:

- **Lectura clara:** vistas `bolsillo_resumen`, `bolsillo_cuentas`, `bolsillo_movimientos`, `bolsillo_transferencias`, `bolsillo_planes` y `bolsillo_recurrentes`.
- **Escritura contable segura:** funciones `bolsillo_registrar_movimiento`, `bolsillo_transferir`, `bolsillo_eliminar_movimiento` y `bolsillo_ajustar_saldo` que insertan el movimiento y ajustan `accounts[].balance` en la misma transacción.
- **Edición libre de cualquier sección:** si la IA actualiza directamente `finanzas_state.payload` (planes, presupuestos, categorías, listas, recurrentes), el trigger `finanzas_state_guard` valida el formato e incrementa `version` automáticamente.
- **Refresco en vivo:** el servidor verifica `version` en caliente y la interfaz recarga sola al volver a la pestaña/ventana de Bolsillo sin reiniciar el servidor.

## Modo anterior: Firebase

1. En [Firebase Console](https://console.firebase.google.com/), abre un proyecto dedicado a Bolsillo Financiero y crea una **Realtime Database** en modo bloqueado. En **Reglas**, publica el contenido de `database.rules.json` para bloquear el acceso directo desde el navegador.
2. En **Authentication → Sign-in method**, habilita **Correo electrónico/contraseña**. En **Users**, crea la cuenta propietaria y copia su **UID**. No hay registro público en la app.
3. En **Configuración del proyecto → General**, copia el **ID del proyecto** y la **clave de API web** de Firebase (también aparece como `apiKey` en la configuración de una app web). Copia la URL exacta de la instancia de Realtime Database desde la consola.
4. Copia `.env.example` a `.env`, pon `DATA_BACKEND=firebase` y completa `FIREBASE_PROJECT_ID`, `FIREBASE_DATABASE_URL`, `FIREBASE_OWNER_UID` y `FIREBASE_WEB_API_KEY`. En Google Cloud usa la identidad del servicio con permisos para leer y escribir en Realtime Database y administrar las sesiones de Firebase Auth. En tu PC usa una cuenta de servicio con esos permisos y configura `GOOGLE_APPLICATION_CREDENTIALS` con la ruta a su archivo JSON, guardado fuera del proyecto.
5. Ejecuta `npm start`, abre <http://localhost:3000> e inicia sesión con la cuenta propietaria. Firebase es el único almacenamiento en este modo; un fallo de Firebase no cambia la app a la base local.

En Android, abre la URL HTTPS del despliegue en Chrome e instala la app desde el menú. Inicia sesión con la cuenta propietaria al abrirla desde su icono por primera vez. La sesión se renueva automáticamente y se recuerda hasta un año desde la última renovación, sujeto a la configuración de cookies del dispositivo. Puedes salir desde **Más → Ajustes → Datos → Cerrar sesión**. Al borrar los datos del sitio, cambiar de dispositivo o revocar la sesión en Firebase, tendrás que volver a entrar. Si restringes la clave web de Firebase por API, permite tanto **Identity Toolkit API** como **Token Service API**.

**Migrar o restaurar:** antes del primer arranque del destino, configura `FINANZAS_RESTORE_FILE` con la ruta a un respaldo JSON de la app o a tu `data/db.json` anterior. La app se detiene si el destino ya existe y deja intacto el archivo original. Después del primer arranque, retira `FINANZAS_RESTORE_FILE` de `.env` y verifica los datos en la interfaz. Si necesitas restaurar de nuevo, usa una instancia de Firebase vacía o un directorio local nuevo con `DATA_DIR`.

La integración está pensada para una app personal con un servidor Node activo: guarda el historial completo en `/finanzas/v1` y admite hasta 9,5 MB de datos. En Firebase, los enlaces de listas requieren iniciar sesión como propietario. Los invitados todavía no tienen cuentas propias.

## Desplegar en Render Free e instalar en Android

1. Sube a GitHub la rama con estos cambios, incluido `render.yaml`, `package-lock.json` y los iconos de `public/`. Mantén `.env`, el JSON de la cuenta de servicio y los respaldos fuera de Git.
2. En el [panel de Render](https://dashboard.render.com/), elige **New → Blueprint**, conecta el repositorio, selecciona la rama y deja `render.yaml` como ruta del Blueprint. El archivo crea un **Web Service Free** con Node.js 24, `npm ci`, `npm start` y una comprobación de arranque en `/healthz`. [Guía de Blueprints](https://render.com/docs/infrastructure-as-code)
3. `render.yaml` ya usa Supabase: introduce `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_ANON_KEY` y `SUPABASE_OWNER_ID` (ver «Guardar todo en Supabase»). Si sigues con el modo anterior de Firebase, cambia `DATA_BACKEND` a `firebase` e introduce estos cinco valores. Para desarrollar en local, no uses la misma base que producción.

   | Variable | Valor |
   | --- | --- |
   | `FIREBASE_PROJECT_ID` | El ID del proyecto, disponible en **Configuración del proyecto → General**. |
   | `FIREBASE_DATABASE_URL` | La URL raíz de **Realtime Database → Datos**, sin `/finanzas/v1` ni `.json`. |
   | `FIREBASE_OWNER_UID` | El UID de tu cuenta en **Authentication → Users**. |
   | `FIREBASE_WEB_API_KEY` | La clave web de Firebase que ya usa tu `.env` local. |
   | `FIREBASE_SERVICE_ACCOUNT_JSON` | El contenido completo del JSON privado de la cuenta de servicio. Puedes usar el archivo al que apunta `GOOGLE_APPLICATION_CREDENTIALS` en tu PC. Pega su contenido directamente en Render. |

   Si necesitas generar una clave de cuenta de servicio, hazlo en **Configuración del proyecto → Cuentas de servicio**. Usa una cuenta con los permisos de Realtime Database y Firebase Auth que se describen arriba. [Credenciales de Firebase Admin](https://firebase.google.com/docs/admin/setup) · [Variables privadas en Render](https://render.com/docs/configure-environment-variables)

   Si el servidor rechaza el JSON pegado en la variable, abre **Environment → Secret Files** y guarda el contenido del archivo original como `firebase-service-account.json`. Configura `GOOGLE_APPLICATION_CREDENTIALS=/etc/secrets/firebase-service-account.json` en **Environment Variables**. El servidor da prioridad al archivo cuando esa variable está configurada. En despliegues anteriores a este cambio, elimina además `FIREBASE_SERVICE_ACCOUNT_JSON` del servicio y de cualquier grupo de variables vinculado antes de volver a desplegar.

4. Pulsa **Deploy Blueprint**. Cuando el servicio esté activo, abre la URL HTTPS `onrender.com` que muestra Render. El servidor obtiene esa URL y el puerto de Render automáticamente. El primer arranque lee la base de Firebase y la pantalla principal pide la cuenta propietaria. En una ventana privada, abrir `/api/state` directamente debe responder con HTTP 401. Si el servicio no arranca, revisa **Logs** y los valores de Firebase.
5. Para habilitar el asistente de Gemini, agrega `AI_PROVIDER=gemini` y `GEMINI_API_KEY` en **Environment** del servicio. Si tu `.env` local define `GEMINI_MODEL`, copia ese valor también. Configura `TZ=America/Bogota` (o tu zona horaria IANA) para que fechas relativas como «hoy»/«ayer» y los recurrentes coincidan con tu hora local. Guarda los cambios y deja que Render vuelva a desplegar.
6. En Android, abre la URL de Render en Chrome. Toca **⋮ → Instalar aplicación** o **Instalar y crear acceso directo → Instalar**, según la versión de Chrome. Abre **Bolsillo** desde su icono e inicia sesión con tu cuenta propietaria. Cierra y vuelve a abrir la app para comprobar que conserva la sesión. [Instalar apps web en Android](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=es)

Render Free entra en reposo tras 15 minutos sin tráfico. La siguiente petición puede tardar alrededor de un minuto. Los datos guardados siguen en Firebase y los movimientos recurrentes pendientes se procesan cuando cargas el inicio. Una vez que uses Render, utiliza su URL también en el PC para trabajar con la misma instancia del servidor. [Límites de Render Free](https://render.com/docs/free)

## Qué incluye

| Funcionalidad | Dónde |
|---|---|
| Registro por voz | Botón **+ Registrar** → **Dictar** (Chrome, Edge o Safari) |
| Texto natural, varios gastos en un mensaje | **+ Registrar** → escribe «ayer 25 mil en almuerzo y 12 mil en taxi» |
| Categorías, fechas, montos y monedas automáticos | Se detectan al analizar; puedes corregirlos antes de guardar |
| Gráficos de gastos e ingresos | **Resumen** (por categoría, tendencia de 6 meses y próximos cobros) |
| Límites de gasto y metas de ahorro | **Plan** |
| Transacciones recurrentes | **Plan → Recurrentes** (diaria, semanal, mensual, anual) |
| Consultas y reportes | **Más → Asistente** |
| Cuentas con saldo y transferencias | **Inicio → Mis cuentas**; se administran en **Más → Ajustes → Cuentas y tarjetas** |
| Categorías personalizadas | **Más → Ajustes → Categorías** |
| Listas compartidas y división de gastos | **Más → Listas compartidas** (saldos y pagos sugeridos; enlace para compartir) |
| Etiquetas y búsqueda | Escribe `#etiqueta` al registrar; filtra en **Movimientos** |
| Importar y exportar CSV | **Más → Ajustes → Datos** |
| Conversión de monedas | Automática al registrar («10 usd en spotify»); conversor en **Más → Ajustes → Moneda** |
| Modo oscuro | **Más → Ajustes → Perfil y apariencia** (automático, claro, oscuro) |
| Widgets | **Más → Ajustes → Perfil y apariencia**, y la vista compacta `/widget.html` |
| WhatsApp, Android, Apple Shortcuts | Ver «Automatizaciones» abajo |

## Activar la IA (opcional)

Sin configuración, la app usa un analizador local de español que ya divide mensajes, detecta montos («20 mil», «2 palos», «treinta y cinco mil»), fechas («ayer», «el lunes», «5 de octubre») y categorías, y un asistente que responde preguntas frecuentes.

Elige un proveedor y agrega su bloque al archivo `.env` existente. Conserva las variables de Firebase. Si ya hay una línea `AI_PROVIDER`, reemplázala. Guarda la clave en el servidor.

**OpenAI.** Crea una clave en [OpenAI Platform](https://platform.openai.com/api-keys) y configura la [facturación de la API](https://platform.openai.com/settings/organization/billing/overview) si tu proyecto lo requiere. La API tiene su propia facturación.

```dotenv
AI_PROVIDER=openai
OPENAI_API_KEY=pega_tu_clave_aqui
OPENAI_MODEL=gpt-5.6-terra
```

**Gemini.** Crea una clave en [Google AI Studio](https://aistudio.google.com/apikey) y usa un proyecto con acceso al modelo.

```dotenv
AI_PROVIDER=gemini
GEMINI_API_KEY=pega_tu_clave_aqui
GEMINI_MODEL=gemini-3.6-flash
```

Reinicia con `npm start`, abre **Más → Asistente** y prueba con «¿Cuánto gasté este mes?». El chat espera al proveedor y reintenta los fallos temporales. Si el proveedor no puede responder, el chat muestra el problema. Usa `AI_PROVIDER=local` para mantener el análisis y las consultas en el equipo.

Al activar un proveedor, el texto que analices se envía a su API. Para responder en el chat, también recibe hasta 12 mensajes previos y un resumen ya calculado: saldos de cuentas, estado de las tarjetas de crédito (deuda, cupo, extracto y próximos pagos), avance de límites y metas, totales del mes y de los últimos 12 meses, recurrentes activos y los 25 movimientos más recientes. Si necesita más detalle, el modelo lo pide con herramientas de consulta (buscar movimientos, totales agrupados, comparar períodos, estado de tarjetas, planes, transferencias, recurrentes, proyección del mes y listas compartidas) y el servidor le devuelve solo el resultado de cada consulta.

El asistente también puede **proponer cambios**: gastos e ingresos, compras a cuotas, transferencias y bolsillos nuevos, abonos a tarjetas, recurrentes, límites, metas y aportes, extractos, y corregir o eliminar movimientos. Nada se guarda hasta pulsar **Confirmar**; si uno de los cambios ya no se puede aplicar, no se guarda ninguno.

`OPENAI_BASE_URL` y `GEMINI_BASE_URL` son opcionales: permiten apuntar a un proxy compatible (por defecto se usan las API oficiales).

El chat puede preparar gastos, cambios de límites mensuales y pagos recurrentes con fecha inicial desde hoy. Revisa la propuesta y pulsa **Confirmar** para guardarla o **Descartar** para cancelarla. Una propuesta dura 15 minutos y solo puede aplicarse una vez.

En **Plan → Recurrentes**, abre un recordatorio para editarlo, pausarlo o eliminarlo y consultar sus movimientos. A partir de la fecha programada, pulsa **Marcar como pagado** o **Marcar como recibido** para registrar el movimiento con la fecha de hoy y avanzar una ocurrencia. Los movimientos registrados se conservan al eliminar el recordatorio.

## Usarla desde el teléfono

Por defecto, el servidor solo acepta conexiones de este computador. Para usar la app desde el teléfono, configura Firebase y publica el servidor detrás de un proxy HTTPS que conserve la cabecera `Host`. Pon `APP_ORIGIN` con la URL pública exacta y usa `HOST=0.0.0.0` solo si el proxy o el entorno lo requiere. El modo local solo escucha en la interfaz de loopback.

Para instalarla como app: menú del navegador → «Instalar» o «Agregar a pantalla de inicio». Para tener el resumen a un toque, agrega `/widget.html` a la pantalla de inicio. Un widget nativo del sistema (el que vive entre los íconos) requiere una app nativa; esta versión web no lo incluye.

## Automatizaciones

Todas envían texto a un mismo punto de entrada, protegido con el **token secreto** que aparece en Ajustes:

```
POST /api/ingest
Authorization: Bearer TU_TOKEN
Content-Type: application/json

{"source": "atajo", "text": "almuerzo 20 mil y taxi 12 mil"}
```

La respuesta trae `message` (resumen legible), `count` e `items`. `source` puede ser `atajo`, `notificacion` o `whatsapp`.

El teléfono debe poder alcanzar el servidor por la URL HTTPS configurada.

### Android: notificaciones bancarias

1. Instala una app de automatización como MacroDroid o Tasker y dale acceso a las notificaciones.
2. Disparador: «Notificación recibida» → elige la app de tu banco (Bancolombia, Nequi, Daviplata…).
3. Acción: «Petición HTTP» tipo POST a `https://TU-DOMINIO/api/ingest`.
4. Cabeceras: `Authorization: Bearer TU_TOKEN` y `Content-Type: application/json`.
5. Cuerpo: `{"source":"notificacion","title":"[título de la notificación]","text":"[texto de la notificación]"}` usando las variables de la app.

Con `source: notificacion` se ignoran los mensajes sin movimiento de dinero (códigos de verificación, publicidad). Ejemplo reconocido: «Compraste $45.900 en RAPPI con tu T.Deb *1234» → gasto de $45.900, «RAPPI», categoría Comida.

### Apple Shortcuts (Atajos)

1. Crea un atajo nuevo con la acción «Solicitar entrada» (texto) o «Dictar texto».
2. Agrega «Obtener contenido de URL»: URL `https://TU-DOMINIO/api/ingest`, método POST, cabecera `Authorization` = `Bearer TU_TOKEN`, cuerpo JSON con `source` = `atajo` y `text` = la entrada del paso 1.
3. Agrega «Obtener valor del diccionario» (clave `message`) y «Mostrar resultado».
4. Ponle un nombre como «Registrar gasto» para usarlo con Siri, o agrégalo a la pantalla de inicio.

### WhatsApp

Usa la API oficial de WhatsApp Cloud (Meta), que necesita una cuenta de desarrollador y una URL pública HTTPS para el servidor.

1. En <https://developers.facebook.com> crea una app y agrega el producto **WhatsApp**.
2. En `.env` define `WHATSAPP_TOKEN` (token de acceso), `WHATSAPP_PHONE_ID` (identificador del número), `WHATSAPP_APP_SECRET` (valida la firma de cada mensaje), `WHATSAPP_VERIFY_TOKEN` (token propio para verificar el webhook; si se omite usa el token de Ajustes) y `WHATSAPP_ALLOWED_NUMBERS` (tu número con indicativo, p. ej. `573001234567`, para que nadie más registre gastos).
3. Configura el webhook: URL `https://TU-DOMINIO/webhook/whatsapp`, token de verificación = `WHATSAPP_VERIFY_TOKEN` (o tu token secreto de **Más → Ajustes → Automatizaciones**), y suscríbete al campo `messages`.
4. Escribe al número: «almuerzo 20 mil y taxi 12 mil» registra dos gastos y responde con el resumen. Un mensaje que empieza con `?` es una consulta: «? cuánto gasté este mes».

## Cuentas y transferencias

Cada cuenta (banco, billetera, tarjeta, efectivo o bolsillo) guarda su saldo actual. La app crea **Efectivo** como cuenta predeterminada y puedes cambiarla en **Más → Ajustes → Cuentas y tarjetas**.

- **Gastos e ingresos:** menciona la cuenta al registrar («almuerzo 20 mil con Nequi») o elígela antes de guardar. Si no indicas ninguna se usa la predeterminada; un gasto descuenta del saldo y un ingreso lo suma. Editar o borrar el movimiento revierte ese efecto.
- **Sin cuenta:** al editar un movimiento puedes elegir «Sin cuenta». Los movimientos anteriores a esta función, y los de una cuenta eliminada, quedan sin cuenta y no cambian ningún saldo.
- **Transferencias:** «pasé 50 mil de Bancolombia a Nequi» mueve saldo entre dos cuentas sin contarse como gasto ni ingreso, también desde WhatsApp, Atajos y el widget. Un envío a una persona («le transferí 50 mil a Juan») es un gasto.
- **Bolsillos:** «pasé 100 mil al bolsillo viaje» crea ese bolsillo automáticamente como cuenta nueva al confirmar en la app o al enviarlo desde automatizaciones (WhatsApp, Atajos o notificaciones).
- **Corregir un saldo:** edita la cuenta y escribe el saldo real.

## Tarjetas de crédito

En **Inicio → Mis cuentas → + Tarjeta**, registra el cupo, la deuda inicial y los días habituales de corte y pago. El cupo va aparte de tu dinero disponible.

- **Compra por texto o voz:** «Pagué 80 mil en Éxito con la tarjeta de crédito Bancolombia». Registra el gasto y ocupa cupo sin descontar de una cuenta de ahorros.
- **Abono:** «Aboné 30 mil a la tarjeta de crédito Bancolombia desde Ahorros». También puedes usar **Registrar abono** en la tarjeta. El dinero sale de Ahorros y reduce la deuda, sin volver a contarse como gasto.
- **Abono desde una cuenta externa.** En **Registrar abono**, elige **Cuenta externa** e indica el monto y la fecha del pago. El abono reduce la deuda y libera cupo. Si la deuda inicial de la tarjeta ya incluía ese pago, marca **Ya incluido en la deuda inicial**.
- **Extracto y pago mínimo.** Confirma el total, las fechas de corte y vencimiento y el mínimo que indica el banco. Bolsillo suma los abonos posteriores al corte. Los pagos realizados el día del vencimiento cuentan a tiempo. La tarjeta muestra el estado del mínimo y el saldo pendiente del extracto.
- **Abonos antiguos sin fecha.** Elige **Fechar un abono antiguo** al registrar el pago desde una cuenta externa. Puedes asignar fechas distintas por partes si el importe anterior agrupaba varios pagos.
- **Compras a cuotas.** Abre la tarjeta, pulsa **Registrar compra** y elige el número de cuotas. La compra completa ocupa cupo una vez. El primer cobro entra en el corte que incluye la fecha de compra y cada cuota siguiente entra en un corte mensual. El último pago absorbe la diferencia de redondeo. Las estimaciones distribuyen el capital sin intereses. Al confirmar el total facturado por el banco, ese valor pasa a ser el importe del corte.
- **Historial.** En **Extractos anteriores** puedes abrir cada corte, consultar sus compras, cuotas y abonos, o agregar un extracto del banco que falte. Los abonos registrados durante el período y los aplicados después del cierre se muestran por separado. **Próximos pagos estimados** muestra las cuotas aún por facturar.
- **Devoluciones.** Abre el detalle de la compra y pulsa **Registrar devolución**. El importe recupera cupo, reduce el gasto de la categoría y aparece como crédito en el corte correspondiente a la fecha de devolución.

## Categorías personalizadas

En **Ajustes → Categorías** agregas categorías de gasto o ingreso. Al eliminar una, sus movimientos pasan a «Otros» u «Otros ingresos» y se quita su presupuesto.

## CSV

- **Exportar** genera las columnas `fecha, tipo, descripcion, categoria, monto, moneda, monto_base, etiquetas, origen, cuenta, cuotas, id_movimiento, compra_original`.
- **Importar** acepta separador `,` o `;` y reconoce encabezados comunes (`fecha`, `descripcion`/`concepto`, `monto`/`valor`/`importe`, `tipo`, `categoria`, `moneda`, `etiquetas`, `cuenta`). Solo el monto es obligatorio. Una fila con `cuenta` se asigna a la cuenta con ese nombre y ajusta su saldo; sin esa columna queda sin cuenta. Si no hay columna `tipo` y existen montos negativos, los negativos son gastos y los positivos ingresos; si no, todo se toma como gasto. La categoría que falte se asigna automáticamente.
- Antes de importar, la app indica cuántas filas nuevas guardará y cuántos posibles duplicados omitirá. Compara fecha, tipo, monto, moneda y descripción. Conserva repeticiones dentro del archivo que todavía no estén registradas.

## Estructura

```
server.js              Arranque, dominio contable, router HTTP y webhooks (sin framework)
lib/parser.js          Analizador local de texto en español
lib/ai.js              Integración con OpenAI y Gemini, analizador y asistente local
lib/credit.js          Cálculo de cortes, cuotas, extractos y cupo de tarjetas de crédito
lib/storage.js         Persistencia atómica local, Supabase (fila con versión) y Firebase Realtime Database
lib/backends.js        Configuración de los backends en la nube (Supabase y Firebase)
lib/supabase-session.js Sesión propietaria con Supabase Auth (JWT verificado con JWKS, renovación y cierre)
lib/session.js         Sesión propietaria con Firebase Auth (modo anterior)
lib/security.js        Cabeceras HTTP, CSRF, origen, lectura acotada, rate limiting e IP proxy
lib/rates.js           Caché de tasas de cambio, conversión y formato monetario
lib/csv.js             Exportación/importación CSV y protección contra inyección de fórmulas
lib/whatsapp.js        Verificación, firma HMAC, deduplicación y respuestas de WhatsApp
lib/chat-drafts.js     Almacén LRU/TTL de borradores propuestos por el asistente
lib/assistant-tools.js Resumen exacto y herramientas de consulta del asistente
lib/assistant-ops.js   Cambios que el asistente puede proponer y su validación
lib/demo.js            Generador de datos de ejemplo coherentes
supabase/schema.sql    Tabla de Supabase para el historial (RLS activo, sin políticas)
scripts/migrar-a-supabase.mjs Copia el historial de Firebase o de un archivo a Supabase y lo verifica
public/plan-periods.js Módulo compartido entre servidor y cliente para períodos de planes
public/                Interfaz web (PWA) y widget
test/                  Pruebas unitarias, de integración y E2E: npm test
```
