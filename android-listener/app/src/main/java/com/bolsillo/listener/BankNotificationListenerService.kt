package com.bolsillo.listener

import android.app.Notification
import android.content.ComponentName
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

class BankNotificationListenerService : NotificationListenerService() {

    override fun onListenerConnected() {
        super.onListenerConnected()
        isConnected = true
        Prefs.appendLog(applicationContext, "Servicio", "Conectado y escuchando ✓")
        // Android no siempre reenvía onNotificationPosted por un SMS que llegó durante la desconexión.
        val installed = packageManager.getPackageInfo(packageName, 0).lastUpdateTime
        val now = System.currentTimeMillis()
        val active = try {
            activeNotifications.orEmpty()
        } catch (_: SecurityException) {
            Prefs.appendLog(this, "Servicio", "Android no permitió consultar los avisos visibles")
            return
        }
        for (sbn in active) {
            val pkg = sbn.packageName
            if (pkg !in Prefs.OPT_IN_PACKAGES || !Prefs.isPackageAllowed(this, pkg)) continue
            val since = maxOf(installed, Prefs.smsEnabledAt(this, pkg))
            if (SmsNotice.canRecover(sbn.postTime, since, now)) processPosted(sbn, since)
        }
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        isConnected = false
        Prefs.appendLog(applicationContext, "Servicio", "Desconectado — solicitando reconexión")
        runCatching {
            requestRebind(ComponentName(this, BankNotificationListenerService::class.java))
        }
    }

    override fun onDestroy() {
        val wasConnected = isConnected
        isConnected = false
        if (wasConnected) Prefs.appendLog(applicationContext, "Servicio", "Android detuvo el lector")
        super.onDestroy()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn != null) processPosted(sbn)
    }

    private fun processPosted(sbn: StatusBarNotification, recoverSince: Long? = null) {
        val pkg = sbn.packageName ?: return
        if (pkg == packageName) {
            if (sbn.tag == TEST_TAG && sbn.id == 1) {
                Prefs.appendLog(applicationContext, "Prueba de lectura", "Lectura confirmada en este celular ✓")
                cancelNotification(sbn.key)
            }
            return
        }

        val notification = sbn.notification ?: return
        val summary = notification.flags and Notification.FLAG_GROUP_SUMMARY != 0
        if (notification.flags and Notification.FLAG_ONGOING_EVENT != 0 || (summary && pkg !in Prefs.OPT_IN_PACKAGES)) {
            if (Prefs.isPackageAllowed(applicationContext, pkg)) Prefs.appendLog(applicationContext, pkg, "Omitido: resumen agrupado o aviso permanente")
            return
        }

        val extras = notification.extras ?: return
        val originalTitle = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.trim().orEmpty()
        val shortText = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty()
        val lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
            ?.mapNotNull { it?.toString()?.trim()?.takeIf { s -> s.isNotEmpty() } }
            .orEmpty()
        val subText = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString()?.trim().orEmpty()

        if (!Prefs.isPackageAllowed(applicationContext, pkg)) {
            val sensitive = pkg in Prefs.OPT_IN_PACKAGES || IngestWorker.isUnconfirmed("$originalTitle $bigText $shortText ${lines.joinToString(" ")} $subText")
            Prefs.recordSeenPackage(applicationContext, pkg, if (sensitive) "" else originalTitle)
            return
        }
        if (pkg in Prefs.OPT_IN_PACKAGES) {
            val messages = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(notification)
                ?.messages.orEmpty().map {
                    SmsNotice(it.text?.toString()?.trim().orEmpty(), it.timestamp, it.person != null, it.person?.name?.toString().orEmpty())
                }
            // Un resumen sin mensajes identificables puede mezclar varios remitentes.
            if (summary && messages.isEmpty()) return
            val selected = if (recoverSince != null) {
                SmsNotice.recoverable(messages, recoverSince, System.currentTimeMillis())
            } else listOfNotNull(SmsNotice.latest(messages, lines, shortText, bigText, notification.`when`.takeIf { it > 0 } ?: sbn.postTime))
            for (sms in selected) {
                if (summary && sms.sender.isBlank()) continue
                val title = if (sms.qrPayment != null) "Bancolombia" else sms.sender.ifBlank { originalTitle }
                if (IngestWorker.isUnconfirmed(sms.text)) {
                    Prefs.appendLog(this, pkg, "Omitido: verificación u operación sin confirmar")
                    continue
                }
                deliver(pkg, title, listOf(sms.paymentBody()), sms.deliveryId(pkg, sbn.key), recoverSince != null)
            }
            return
        }
        deliver(pkg, originalTitle, listOf(bigText, lines.joinToString(" · "), shortText, subText), "${sbn.key}|${sbn.postTime}")
    }

    private fun deliver(pkg: String, title: String, bodies: List<String>, notificationId: String, recovered: Boolean = false) {
        val unconfirmed = IngestWorker.isUnconfirmed((listOf(title) + bodies).joinToString(" "))
        if (unconfirmed) {
            Prefs.appendLog(applicationContext, pkg, "Omitido: verificación u operación sin confirmar")
            return
        }
        val body = IngestWorker.paymentText(title, bodies)
        if (body.isBlank()) {
            Prefs.appendLog(applicationContext, title.ifBlank { pkg }, "Descartada en el celular: aviso sin texto")
            return
        }
        // Sin una cifra no hay movimiento: códigos de verificación, avisos de inicio de sesión o chats
        // no salen del teléfono, y su contenido tampoco se guarda en el registro
        if (!IngestWorker.hasMoneyAmount("$title $body")) {
            Prefs.appendLog(applicationContext, title.ifBlank { pkg }, "Descartada en el celular: sin monto")
            return
        }

        val serverUrl = Prefs.getServerUrl(applicationContext)
        val token = Prefs.getToken(applicationContext)
        if (serverUrl.isBlank() || token.isBlank()) {
            Prefs.appendLog(applicationContext, title.ifBlank { pkg }, "Sin URL o Token configurado")
            return
        }

        enqueueDelivery(pkg, title, body, notificationId)
        Prefs.appendLog(applicationContext, pkg, if (!recovered) "Aviso recibido · pendiente de envío"
            else "SMS visible recuperado · pendiente de envío")
    }

    private fun enqueueDelivery(pkg: String, title: String, body: String, notificationId: String) {
        val input = Data.Builder()
            .putString(IngestWorker.KEY_PACKAGE, pkg)
            .putString(IngestWorker.KEY_TITLE, title.take(120))
            .putString(IngestWorker.KEY_TEXT, body.take(1800))
            .putString(IngestWorker.KEY_NOTIF_ID, notificationId.take(160))
            .build()

        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()

        val request = OneTimeWorkRequestBuilder<IngestWorker>()
            .setInputData(input)
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
            .build()

        WorkManager.getInstance(applicationContext).enqueueUniqueWork(
            // Nombre único derivado del identificador completo: un hashCode de 32 bits podía coincidir y descartar otro aviso
            "ingest_" + MessageDigest.getInstance("SHA-256").digest(notificationId.toByteArray(Charsets.UTF_8))
                .joinToString("") { "%02x".format(it) },
            ExistingWorkPolicy.KEEP,
            request,
        )
    }

    companion object {
        const val TEST_TAG = "bolsillo.prueba.lectura"
        @Volatile
        var isConnected: Boolean = false
    }
}
