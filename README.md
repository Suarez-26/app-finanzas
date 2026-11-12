# Finanzas

App de finanzas personales con registro por voz y texto natural, IA opcional con OpenAI o Gemini, presupuestos, recurrentes, listas compartidas y automatizaciones.

## Cómo iniciarla

Requiere [Node.js](https://nodejs.org) 22 o superior.

```bash
npm install
```

```bash
npm start
```

Abre <http://localhost:3000>. En modo local los datos se guardan en `data/db.json`.

En **Ajustes → Datos** puedes descargar un respaldo JSON con tus movimientos, presupuestos, recurrentes, listas y preferencias. El respaldo no incluye el token de automatizaciones. Los datos de ejemplo solo pueden cargarse con un historial vacío.

## Guardar todo en Firebase

1. En [Firebase Console](https://console.firebase.google.com/), abre un proyecto dedicado a Finanzas y crea una **Realtime Database** en modo bloqueado. En **Reglas**, publica el contenido de `database.rules.json` para bloquear el acceso directo desde el navegador.
2. En **Authentication → Sign-in method**, habilita **Correo electrónico/contraseña**. En **Users**, crea la cuenta propietaria y copia su **UID**. No hay registro público en la app.
3. En **Configuración del proyecto → General**, copia el **ID del proyecto** y la **clave de API web** de Firebase (también aparece como `apiKey` en la configuración de una app web). Copia la URL exacta de la instancia de Realtime Database desde la consola.
4. Copia `.env.example` a `.env`, pon `DATA_BACKEND=firebase` y completa `FIREBASE_PROJECT_ID`, `FIREBASE_DATABASE_URL`, `FIREBASE_OWNER_UID` y `FIREBASE_WEB_API_KEY`. En Google Cloud usa la identidad del servicio con permisos para leer y escribir en Realtime Database y administrar las sesiones de Firebase Auth. En tu PC usa una cuenta de servicio con esos permisos y configura `GOOGLE_APPLICATION_CREDENTIALS` con la ruta a su archivo JSON, guardado fuera del proyecto.
5. Ejecuta `npm start`, abre <http://localhost:3000> e inicia sesión con la cuenta propietaria. Firebase es el único almacenamiento en este modo; un fallo de Firebase no cambia la app a la base local.

**Migrar o restaurar:** antes del primer arranque del destino, configura `FINANZAS_RESTORE_FILE` con la ruta a un respaldo JSON de la app o a tu `data/db.json` anterior. La app se detiene si el destino ya existe y deja intacto el archivo original. Después del primer arranque, retira `FINANZAS_RESTORE_FILE` de `.env` y verifica los datos en la interfaz. Si necesitas restaurar de nuevo, usa una instancia de Firebase vacía o un directorio local nuevo con `DATA_DIR`.

La integración está pensada para una app personal con un servidor Node activo: guarda el historial completo en `/finanzas/v1` y admite hasta 9,5 MB de datos. En Firebase, los enlaces de listas requieren iniciar sesión como propietario. Los invitados todavía no tienen cuentas propias.

## Qué incluye

| Funcionalidad | Dónde |
|---|---|
| Registro por voz | Inicio → **Dictar** (Chrome, Edge o Safari) |
| Texto natural, varios gastos en un mensaje | Inicio → escribe «ayer 25 mil en almuerzo y 12 mil en taxi» |
| Categorías, fechas, montos y monedas automáticos | Se detectan al analizar; puedes corregirlos antes de guardar |
| Gráficos de gastos e ingresos | Inicio (por categoría y tendencia de 6 meses) |
| Presupuestos por categoría | Presupuestos |
| Transacciones recurrentes | Recurrentes (diaria, semanal, mensual, anual) |
| Consultas y reportes | Asistente |
| Listas compartidas y división de gastos | Listas (saldos y pagos sugeridos; enlace para compartir) |
| Etiquetas y búsqueda | Escribe `#etiqueta` al registrar; filtra en Movimientos |
| Importar y exportar CSV | Ajustes → Datos |
| Conversión de monedas | Automática al registrar («10 usd en spotify»); conversor en Ajustes |
| Modo oscuro | Ajustes → Apariencia (automático, claro, oscuro) |
| Widgets | Ajustes → Widgets del inicio, y la vista compacta `/widget.html` |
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

Reinicia con `npm start`, abre **Asistente** y prueba con «¿Cuánto gasté este mes?». El chat espera al proveedor y reintenta los fallos temporales. Si el proveedor no puede responder, el chat muestra el problema. Usa `AI_PROVIDER=local` para mantener el análisis y las consultas en el equipo.

Al activar un proveedor, el texto que analices se envía a su API. Para responder en el chat, también recibe hasta 12 mensajes previos, totales mensuales, hasta 3.000 movimientos recientes, límites de presupuesto y datos de recurrentes y listas compartidas.

El chat puede preparar gastos, cambios de límites mensuales y pagos recurrentes con fecha inicial desde hoy. Revisa la propuesta y pulsa **Confirmar** para guardarla o **Descartar** para cancelarla. Una propuesta dura 15 minutos y solo puede aplicarse una vez.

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
2. En `.env` define `WHATSAPP_TOKEN` (token de acceso), `WHATSAPP_PHONE_ID` (identificador del número), `WHATSAPP_APP_SECRET` (valida la firma de cada mensaje) y `WHATSAPP_ALLOWED_NUMBERS` (tu número con indicativo, p. ej. `573001234567`, para que nadie más registre gastos).
3. Configura el webhook: URL `https://TU-DOMINIO/webhook/whatsapp`, token de verificación = tu token secreto de Ajustes, y suscríbete al campo `messages`.
4. Escribe al número: «almuerzo 20 mil y taxi 12 mil» registra dos gastos y responde con el resumen. Un mensaje que empieza con `?` es una consulta: «? cuánto gasté este mes».

## CSV

- **Exportar** genera las columnas `fecha, tipo, descripcion, categoria, monto, moneda, monto_base, etiquetas, origen`.
- **Importar** acepta separador `,` o `;` y reconoce encabezados comunes (`fecha`, `descripcion`/`concepto`, `monto`/`valor`/`importe`, `tipo`, `categoria`, `moneda`, `etiquetas`). Solo el monto es obligatorio. Si no hay columna `tipo` y existen montos negativos, los negativos son gastos y los positivos ingresos; si no, todo se toma como gasto. La categoría que falte se asigna automáticamente.
- Antes de importar, la app indica cuántas filas nuevas guardará y cuántos posibles duplicados omitirá. Compara fecha, tipo, monto, moneda y descripción. Conserva repeticiones dentro del archivo que todavía no estén registradas.

## Estructura

```
server.js          API, webhooks y archivos estáticos (sin framework)
lib/parser.js      Analizador local de texto en español
lib/ai.js          Integración con OpenAI y Gemini, analizador y asistente local
lib/storage.js     Persistencia local y Firebase Realtime Database
public/            Interfaz web (PWA) y widget
test/              Pruebas del analizador, la API y el almacenamiento: npm test
```
