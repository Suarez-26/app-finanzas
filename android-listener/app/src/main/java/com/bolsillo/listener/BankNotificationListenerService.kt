package com.bolsillo.listener

import android.app.Notification
import android.content.ComponentName
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

class BankNotificationListenerService : NotificationListenerService() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onListenerConnected() {
        super.onListenerConnected()
        isConnected = true
        Prefs.appendLog(applicationContext, "Servicio", "Conectado y escuchando ✓")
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
        isConnected = false
        serviceScope.cancel()
        super.onDestroy()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val pkg = sbn.packageName ?: return
        if (pkg == packageName) return

        val notification = sbn.notification ?: return
        // Ignorar notificaciones persistentes del sistema o resúmenes agrupados
        if ((notification.flags and Notification.FLAG_ONGOING_EVENT) != 0) return
        if ((notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0) return

        val extras = notification.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.trim().orEmpty()
        val shortText = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty()
        val linesText = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
            ?.mapNotNull { it?.toString()?.trim()?.takeIf { s -> s.isNotEmpty() } }
            ?.joinToString(" · ")
            .orEmpty()
        val subText = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString()?.trim().orEmpty()

        val body = listOf(bigText, linesText, shortText, subText)
            .firstOrNull { it.isNotBlank() }
            .orEmpty()

        if (IngestWorker.isUnconfirmed("$title $body")) return
        if (!Prefs.isPackageAllowed(applicationContext, pkg)) {
            Prefs.recordSeenPackage(applicationContext, pkg, title)
            return
        }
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

        val notificationId = "${sbn.key}|${sbn.postTime}"
        // Envío inmediato en segundo plano; si no hay red, WorkManager lo reintenta al volver internet
        serviceScope.launch {
            val outcome = IngestWorker.sendNotification(
                context = applicationContext,
                pkg = pkg,
                title = title,
                text = body,
                notificationId = notificationId,
            )
            if (outcome == SendOutcome.RETRY) {
                enqueueRetryWorker(pkg, title, body, notificationId)
            }
        }
    }

    private fun enqueueRetryWorker(pkg: String, title: String, body: String, notificationId: String) {
        val input = Data.Builder()
            .putString(IngestWorker.KEY_PACKAGE, pkg)
            .putString(IngestWorker.KEY_TITLE, title)
            .putString(IngestWorker.KEY_TEXT, body)
            .putString(IngestWorker.KEY_NOTIF_ID, notificationId)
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
        @Volatile
        var isConnected: Boolean = false
    }
}
