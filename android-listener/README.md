# Bolsillo para Android

Bolsillo abre las finanzas en una pestaña personalizada del navegador. El lector procesa los avisos de las apps permitidas y envía los movimientos al servidor configurado mediante `POST /api/ingest`.

## Características incluidas

1. **Lista blanca de apps bancarias:** solo procesa paquetes seleccionados en la pantalla principal. Las apps de mensajes SMS (Google, Samsung, Xiaomi) vienen **desactivadas**: muestran también chats personales y códigos de verificación de cualquier servicio, así que actívalas solo si tu banco te avisa por SMS.
   - Una notificación sin ninguna cifra (códigos, avisos de inicio de sesión, chats) se descarta en el celular: no se envía al servidor ni se guarda su texto en el registro. El servidor tampoco envía a la IA un aviso sin cifra.
2. **Cola offline con reintento (`WorkManager`):** si pagas sin señal o con datos lentos, Android guarda la notificación y la reintenta automáticamente al recuperar internet.
3. **Deduplicación y detección automática de cuenta:** envía `app`, `title`, `text` y `notificationId` para que el backend identifique la cuenta/tarjeta (por título o paquete) y evite dobles registros si llega Push + SMS del mismo pago.
4. **Prueba de conexión integrada:** el botón **Probar conexión** envía una clave dinámica simulada para verificar URL y token sin crear movimientos reales en tu presupuesto.

## Instalación desde Chrome en sandbox

Con JDK 21, desde `android-listener`, ejecuta `.\gradlew.bat :app:prepareChromeInstall :app:testSandboxUnitTest`. Gradle genera un APK sin depuración, lo firma con la clave local de pruebas y lo copia a `public/descargas/Bolsillo.apk`. Para actualizar una instalación existente se necesita la misma clave de firma.

En el servidor que ejecuta esta versión, abre **Más → Ajustes → Automatizaciones → Descargar para Android** desde Chrome. Para compartir únicamente el instalador desde un PC, ejecuta `node scripts/serve-android.mjs DIRECCION_IPV4_DEL_PC` desde la raíz. Abre la dirección que imprime el comando desde el celular conectado a la misma Wi-Fi. La descarga estará disponible mientras el servidor esté en ejecución.

Abre el APK y elige **Actualizar** si ya tienes Bolsillo Listener. El acceso directo se llama **Bolsillo**. Abre las finanzas del servidor HTTPS guardado, o de `https://santiagofinanzas.win` en la primera instalación. El navegador gestiona la sesión web.

En **⋮ → Lector de notificaciones** puedes revisar el permiso de Android, las apps permitidas y los últimos envíos. En una instalación nueva, copia el token de **Más → Ajustes → Automatizaciones**, guárdalo en el lector junto con la dirección del servidor y prueba la conexión. Las notificaciones de prueba permiten comprobar la lectura sin crear gastos.
