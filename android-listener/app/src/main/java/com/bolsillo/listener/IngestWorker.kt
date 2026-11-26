package com.bolsillo.listener

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class IngestWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val serverUrl = Prefs.getServerUrl(applicationContext)
        val token = Prefs.getToken(applicationContext)
        if (serverUrl.isBlank() || token.isBlank()) {
            return@withContext Result.failure()
        }

        val pkg = inputData.getString(KEY_PACKAGE).orEmpty()
        val title = inputData.getString(KEY_TITLE).orEmpty()
        val text = inputData.getString(KEY_TEXT).orEmpty()
        val notificationId = inputData.getString(KEY_NOTIF_ID).orEmpty()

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
                readTimeout = 45_000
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

            return@withContext when {
                code in 200..299 -> {
                    val json = runCatching { JSONObject(responseBody) }.getOrNull()
                    val count = json?.optInt("count", 0) ?: 0
                    val duplicate = json?.optBoolean("duplicate", false) ?: false
                    val status = when {
                        duplicate -> "Omitida (duplicado)"
                        count > 0 -> "Registrada ($count movimiento/s)"
                        else -> "Ignorada (sin movimiento)"
                    }
                    Prefs.appendLog(applicationContext, title.ifBlank { pkg }, status)
                    Result.success()
                }
                code in 500..599 || code == 429 -> {
                    if (runAttemptCount < 4) Result.retry() else {
                        Prefs.appendLog(applicationContext, title.ifBlank { pkg }, "Error HTTP $code")
                        Result.failure()
                    }
                }
                else -> {
                    Prefs.appendLog(applicationContext, title.ifBlank { pkg }, "Rechazada HTTP $code")
                    Result.failure()
                }
            }
        } catch (ex: Exception) {
            if (runAttemptCount < 4) {
                Result.retry()
            } else {
                Prefs.appendLog(applicationContext, title.ifBlank { pkg }, "Error de red: ${ex.message}")
                Result.failure()
            }
        } finally {
            conn?.disconnect()
        }
    }

    companion object {
        const val KEY_PACKAGE = "package"
        const val KEY_TITLE = "title"
        const val KEY_TEXT = "text"
        const val KEY_NOTIF_ID = "notification_id"
    }
}
