package com.bolsillo.listener

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

enum class SendOutcome {
    SUCCESS,
    RETRY,
    FAILURE,
}

class IngestWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val pkg = inputData.getString(KEY_PACKAGE).orEmpty()
        val title = inputData.getString(KEY_TITLE).orEmpty()
        val text = inputData.getString(KEY_TEXT).orEmpty()
        val notificationId = inputData.getString(KEY_NOTIF_ID).orEmpty()

        return when (sendNotification(applicationContext, pkg, title, text, notificationId, runAttemptCount)) {
            SendOutcome.SUCCESS -> Result.success()
            SendOutcome.RETRY -> if (runAttemptCount < 4) Result.retry() else Result.failure()
            SendOutcome.FAILURE -> Result.failure()
        }
    }

    companion object {
        const val KEY_PACKAGE = "package"
        const val KEY_TITLE = "title"
        const val KEY_TEXT = "text"
        const val KEY_NOTIF_ID = "notification_id"

        // «$24.500», «COP 45.900», «1.200.000», «20 mil»: la misma regla que usa el servidor (lib/parser.js)
        private val MONEY_AMOUNT = Regex(
            """\$\s?\d|\b(?:cop|usd|eur)\s?\$?\s?\d|\d\s?(?:cop|usd|pesos)\b|\b\d{1,3}(?:[.,]\d{3})+\b|\b\d+\s?(?:mil|millones?|lucas|palos?)\b""",
            RegexOption.IGNORE_CASE,
        )

        fun hasMoneyAmount(text: String): Boolean = MONEY_AMOUNT.containsMatchIn(text)

        suspend fun sendNotification(
            context: Context,
            pkg: String,
            title: String,
            text: String,
            notificationId: String,
            attempt: Int = 0,
        ): SendOutcome = withContext(Dispatchers.IO) {
            val serverUrl = Prefs.getServerUrl(context)
            val token = Prefs.getToken(context)
            if (serverUrl.isBlank() || token.isBlank()) {
                return@withContext SendOutcome.FAILURE
            }
            // Una dirección guardada por una versión anterior puede ser http://: Android la bloquearía en cada intento
            if (!Prefs.isSecureServerUrl(serverUrl)) {
                Prefs.appendLog(context, title.ifBlank { pkg }, "No enviada: configura una dirección https://")
                return@withContext SendOutcome.FAILURE
            }

            val endpoint = "$serverUrl/api/ingest"
            val bodyBytes = JSONObject()
                .put("source", "notificacion")
                .put("app", pkg)
                .put("title", title)
                .put("text", text)
                .put("notificationId", notificationId)
                .toString()
                .toByteArray(Charsets.UTF_8)

            var conn: HttpURLConnection? = null
            try {
                conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 20_000
                    // Render Free tarda cerca de un minuto en despertar; el servidor descarta los reintentos ya guardados
                    readTimeout = 90_000
                    doOutput = true
                    setFixedLengthStreamingMode(bodyBytes.size)
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    setRequestProperty("Accept", "application/json")
                    setRequestProperty("User-Agent", "BolsilloListener/1.0")
                    setRequestProperty("Authorization", "Bearer $token")
                }

                conn.outputStream.use { it.write(bodyBytes) }

                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val responseBody = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
                val json = runCatching { JSONObject(responseBody) }.getOrNull()

                return@withContext when {
                    code in 200..299 -> {
                        val count = json?.optInt("count", 0) ?: 0
                        val duplicate = json?.optBoolean("duplicate", false) ?: false
                        val status = when {
                            duplicate -> "Omitida (duplicado)"
                            count > 0 -> "Registrada ($count movimiento/s)"
                            else -> "Ignorada (el servidor no encontró un movimiento)"
                        }
                        Prefs.appendLog(context, title.ifBlank { pkg }, status)
                        SendOutcome.SUCCESS
                    }
                    code in 500..599 || code == 429 -> {
                        if (attempt >= 4) {
                            Prefs.appendLog(context, title.ifBlank { pkg }, "Error HTTP $code")
                        }
                        SendOutcome.RETRY
                    }
                    else -> {
                        val errMsg = json?.optString("error").orEmpty()
                        Prefs.appendLog(
                            context,
                            title.ifBlank { pkg },
                            "Rechazada HTTP $code${if (errMsg.isNotBlank()) ": $errMsg" else ""}",
                        )
                        SendOutcome.FAILURE
                    }
                }
            } catch (ex: Exception) {
                if (attempt >= 4) {
                    Prefs.appendLog(context, title.ifBlank { pkg }, "Error de red: ${ex.message}")
                }
                SendOutcome.RETRY
            } finally {
                conn?.disconnect()
            }
        }
    }
}
