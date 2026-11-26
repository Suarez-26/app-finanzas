package com.bolsillo.listener

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import java.util.concurrent.TimeUnit

class BankNotificationListenerService : NotificationListenerService() {

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val pkg = sbn.packageName ?: return
        if (pkg == packageName) return

        val notification = sbn.notification ?: return
        // Ignorar notificaciones persistentes del sistema o resúmenes agrupados
        if ((notification.flags and Notification.FLAG_ONGOING_EVENT) != 0) return
        if ((notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0) return

        if (!Prefs.isPackageAllowed(applicationContext, pkg)) return

        val serverUrl = Prefs.getServerUrl(applicationContext)
        val token = Prefs.getToken(applicationContext)
        if (serverUrl.isBlank() || token.isBlank()) return

        val extras = notification.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.trim().orEmpty()
        val shortText = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty()
        val body = bigText.ifBlank { shortText }
        if (body.isBlank()) return

        val notificationId = "${sbn.key}|${sbn.postTime}"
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
            "ingest_${notificationId.hashCode()}",
            ExistingWorkPolicy.KEEP,
            request,
        )
    }
}
