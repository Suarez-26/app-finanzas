package com.bolsillo.listener

import android.content.ComponentName
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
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

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        statusText = findViewById(R.id.tv_permission_status)
        urlInput = findViewById(R.id.et_server_url)
        tokenInput = findViewById(R.id.et_token)
        banksContainer = findViewById(R.id.ll_banks)
        logsText = findViewById(R.id.tv_logs)

        urlInput.setText(Prefs.getServerUrl(this))
        tokenInput.setText(Prefs.getToken(this))

        findViewById<Button>(R.id.btn_permission).setOnClickListener {
            startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        }

        findViewById<Button>(R.id.btn_save).setOnClickListener {
            Prefs.saveConnection(this, urlInput.text.toString(), tokenInput.text.toString())
            urlInput.setText(Prefs.getServerUrl(this))
            Toast.makeText(this, "Configuración guardada", Toast.LENGTH_SHORT).show()
        }

        findViewById<Button>(R.id.btn_test_connection).setOnClickListener {
            Prefs.saveConnection(this, urlInput.text.toString(), tokenInput.text.toString())
            urlInput.setText(Prefs.getServerUrl(this))
            sendTestPing()
        }

        renderBankCheckboxes()
    }

    override fun onResume() {
        super.onResume()
        val granted = isNotificationAccessEnabled()
        statusText.text = if (granted) {
            "Permiso de lector activo ✓"
        } else {
            "Permiso desactivado — toca «Activar permiso»"
        }
        logsText.text = Prefs.getFormattedLogs(this)
    }

    private fun renderBankCheckboxes() {
        banksContainer.removeAllViews()
        val enabled = Prefs.getEnabledPackages(this)
        Prefs.SUPPORTED_BANKS.forEach { bank ->
            val cb = CheckBox(this).apply {
                text = "${bank.label} (${bank.packageName})"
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
                logsText.text = Prefs.getFormattedLogs(this@MainActivity)
            } finally {
                testButton.isEnabled = true
                testButton.setText(R.string.btn_test)
            }
        }
    }
}
