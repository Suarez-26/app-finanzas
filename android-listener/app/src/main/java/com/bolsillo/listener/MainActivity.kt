package com.bolsillo.listener

import android.content.ComponentName
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.text.TextUtils
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : AppCompatActivity() {

    private lateinit var statusText: TextView
    private lateinit var urlInput: EditText
    private lateinit var tokenInput: EditText
    private lateinit var banksContainer: LinearLayout
    private lateinit var logsText: TextView
    private lateinit var seenPackagesText: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        statusText = findViewById(R.id.tv_permission_status)
        urlInput = findViewById(R.id.et_server_url)
        tokenInput = findViewById(R.id.et_token)
        banksContainer = findViewById(R.id.ll_banks)
        logsText = findViewById(R.id.tv_logs)
        seenPackagesText = findViewById(R.id.tv_seen_packages)

        urlInput.setText(Prefs.getServerUrl(this))
        tokenInput.setText(Prefs.getToken(this))

        findViewById<Button>(R.id.btn_permission).setOnClickListener {
            startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        }

        findViewById<Button>(R.id.btn_reconnect).setOnClickListener {
            requestServiceRebind()
            Toast.makeText(
                this,
                "Reconexión solicitada. Si sigue desconectado, apaga y vuelve a encender el permiso.",
                Toast.LENGTH_LONG,
            ).show()
            lifecycleScope.launch {
                delay(1500)
                refreshStatusAndLogs()
            }
        }

        findViewById<Button>(R.id.btn_save).setOnClickListener {
            if (saveConnectionIfSecure()) Toast.makeText(this, "Configuración guardada", Toast.LENGTH_SHORT).show()
        }

        findViewById<Button>(R.id.btn_test_connection).setOnClickListener {
            if (saveConnectionIfSecure()) sendTestPing()
        }

        renderBankCheckboxes()
    }

    override fun onResume() {
        super.onResume()
        if (isNotificationAccessEnabled() && !BankNotificationListenerService.isConnected) {
            requestServiceRebind()
        }
        refreshStatusAndLogs()
    }

    private fun refreshStatusAndLogs() {
        val granted = isNotificationAccessEnabled()
        val connected = BankNotificationListenerService.isConnected
        statusText.text = when {
            !granted -> "Permiso desactivado — toca «Activar permiso»"
            connected -> "Permiso activo · Servicio conectado ✓"
            else -> "Permiso activo · Servicio desconectado — toca «Reconectar servicio» o apaga y vuelve a prender el permiso en Android"
        }
        logsText.text = Prefs.getFormattedLogs(this)
        seenPackagesText.text = Prefs.getFormattedSeenPackages(this)
    }

    /** Guarda la conexión solo si la dirección usa HTTPS: Android bloquea HTTP y el token viajaría sin cifrar. */
    private fun saveConnectionIfSecure(): Boolean {
        val url = Prefs.normalizeServerUrl(urlInput.text.toString())
        if (url.isNotBlank() && !Prefs.isSecureServerUrl(url)) {
            urlInput.error = "Usa una dirección https://"
            Toast.makeText(this, "La dirección debe empezar por https://", Toast.LENGTH_LONG).show()
            return false
        }
        Prefs.saveConnection(this, url, tokenInput.text.toString())
        urlInput.setText(Prefs.getServerUrl(this))
        return true
    }

    private fun requestServiceRebind() {
        runCatching {
            val cn = ComponentName(this, BankNotificationListenerService::class.java)
            NotificationListenerService.requestRebind(cn)
        }
    }

    private fun renderBankCheckboxes() {
        banksContainer.removeAllViews()
        val enabled = Prefs.getEnabledPackages(this)
        Prefs.SUPPORTED_BANKS.forEach { bank ->
            val cb = CheckBox(this).apply {
                val smsNote = if (bank.packageName in Prefs.OPT_IN_PACKAGES) " · actívala solo si tu banco te avisa por SMS" else ""
                text = "${bank.label} (${bank.packageName})$smsNote"
                isChecked = enabled.contains(bank.packageName)
                setOnCheckedChangeListener { _, isChecked ->
                    Prefs.setPackageEnabled(this@MainActivity, bank.packageName, isChecked)
                }
            }
            banksContainer.addView(cb)
        }
    }

    private fun isNotificationAccessEnabled(): Boolean {
        val cn = ComponentName(this, BankNotificationListenerService::class.java)
        val flat = Settings.Secure.getString(contentResolver, "enabled_notification_listeners")
        return !TextUtils.isEmpty(flat) && flat.contains(cn.flattenToString())
    }

    private fun sendTestPing() {
        val url = Prefs.getServerUrl(this)
        val token = Prefs.getToken(this)
        if (url.isBlank() || token.isBlank()) {
            Toast.makeText(this, "Completa la URL y el Token primero", Toast.LENGTH_SHORT).show()
            return
        }
        val testButton = findViewById<Button>(R.id.btn_test_connection)
        testButton.isEnabled = false
        testButton.text = "Probando…"
        lifecycleScope.launch {
            try {
                val resultMsg = withContext(Dispatchers.IO) {
                    runCatching {
                        val healthConn = (URL("$url/healthz").openConnection() as HttpURLConnection).apply {
                            requestMethod = "GET"
                            connectTimeout = 15_000
                            readTimeout = 15_000
                            setRequestProperty("User-Agent", "BolsilloListener/1.0")
                            setRequestProperty("Accept", "application/json")
                        }
                        val healthCode = try {
                            healthConn.responseCode
                        } finally {
                            healthConn.disconnect()
                        }
                        if (healthCode !in 200..299) {
                            return@runCatching "Servidor respondió HTTP $healthCode en /healthz"
                        }

                        // Clave dinámica se ignora sin crear movimiento, ideal para probar conectividad y auth
                        val bodyBytes = JSONObject()
                            .put("source", "notificacion")
                            .put("title", "Bolsillo Listener")
                            .put("text", "Tu clave dinámica de prueba es 123456. No la compartas.")
                            .toString()
                            .toByteArray(Charsets.UTF_8)

                        val conn = (URL("$url/api/ingest").openConnection() as HttpURLConnection).apply {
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
                        try {
                            conn.outputStream.use { it.write(bodyBytes) }
                            val code = conn.responseCode
                            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                            val responseBody = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
                            val detail = runCatching { JSONObject(responseBody).optString("error") }.getOrNull().orEmpty()
                            if (code in 200..299) {
                                "Conexión exitosa con Bolsillo (HTTP $code)"
                            } else {
                                "Error HTTP $code${if (detail.isNotBlank()) ": $detail" else ""}"
                            }
                        } finally {
                            conn.disconnect()
                        }
                    }.getOrElse { "Sin conexión: ${it.message ?: it.javaClass.simpleName}" }
                }
                Toast.makeText(this@MainActivity, resultMsg, Toast.LENGTH_LONG).show()
                Prefs.appendLog(this@MainActivity, "Prueba de conexión", resultMsg)
                refreshStatusAndLogs()
            } finally {
                testButton.isEnabled = true
                testButton.setText(R.string.btn_test)
            }
        }
    }
}
