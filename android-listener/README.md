# Bolsillo Listener — App Nativa Android (APK)

App ligera en Kotlin para Android (`NotificationListenerService` + `WorkManager`) que lee las notificaciones entrantes de tus bancos o billeteras (Nequi, Bancolombia, Daviplata, Nu, Lulo, BBVA, Rappi, SMS, etc.) y las envía de forma segura a tu servidor de **Bolsillo** (`POST /api/ingest`).

## Características incluidas

1. **Lista blanca de apps bancarias:** solo procesa paquetes seleccionados en la pantalla principal. Las apps de mensajes SMS (Google, Samsung, Xiaomi) vienen **desactivadas**: muestran también chats personales y códigos de verificación de cualquier servicio, así que actívalas solo si tu banco te avisa por SMS.
   - Una notificación sin ninguna cifra (códigos, avisos de inicio de sesión, chats) se descarta en el celular: no se envía al servidor ni se guarda su texto en el registro. El servidor tampoco envía a la IA un aviso sin cifra.
2. **Cola offline con reintento (`WorkManager`):** si pagas sin señal o con datos lentos, Android guarda la notificación y la reintenta automáticamente al recuperar internet.
3. **Deduplicación y detección automática de cuenta:** envía `app`, `title`, `text` y `notificationId` para que el backend identifique la cuenta/tarjeta (por título o paquete) y evite dobles registros si llega Push + SMS del mismo pago.
4. **Prueba de conexión integrada:** el botón **Probar conexión** envía una clave dinámica simulada para verificar URL y token sin crear movimientos reales en tu presupuesto.

## Cómo compilar el archivo `.apk`

Este repositorio ya incluye la estructura completa del proyecto Gradle Kotlin DSL (`android-listener/`).

### Opción A — Con Android Studio (recomendada)

1. Abre **Android Studio** y elige **Open**.
2. Selecciona la carpeta `app-finanzas/android-listener`.
3. Espera a que Android Studio descargue el Gradle Wrapper y sincronice dependencias.
4. Ve a **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
5. El APK quedará en `android-listener/app/build/outputs/apk/debug/app-debug.apk`.

### Opción B — Desde terminal con Gradle instalado

```bash
cd app-finanzas/android-listener
gradle wrapper
./gradlew assembleDebug
```

El APK generado quedará en `app/build/outputs/apk/debug/app-debug.apk`.

## Instalación y configuración en el celular

1. Instala `app-debug.apk` en tu Android (habilitando *Instalar apps de origen desconocido* si te lo solicita).
2. En Bolsillo Web ve a **Más → Ajustes → Automatizaciones** y copia tu **Token secreto** (y prueba notificaciones desde el panel **Probar lector de notificaciones**).
3. En **Bolsillo Listener**:
   - Pega la **URL base** de tu servidor Bolsillo (ej. `https://tu-dominio.com` o tu IP/túnel HTTPS local, sin `/api/ingest` al final).
   - Pega tu **Token Bearer**.
   - Toca **Guardar** y luego **Probar conexión**.
   - Toca **Activar permiso de notificaciones** y habilita **Bolsillo · Lector bancario** en los ajustes de Android.
   - *(Tip en Xiaomi/Samsung/Huawei)*: en ajustes de batería de Android, marca la app como **Sin restricciones** para que el sistema no cierre el servicio en segundo plano.
