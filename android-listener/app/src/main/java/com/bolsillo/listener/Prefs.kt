package com.bolsillo.listener

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class BankPackageOption(
    val packageName: String,
    val label: String,
)

object Prefs {
    private const val FILE = "bolsillo_listener_prefs"
    private const val KEY_URL = "server_url"
    private const val KEY_TOKEN = "token"
    private const val KEY_PACKAGES = "enabled_packages"
    private const val KEY_LOGS = "logs"

    val SUPPORTED_BANKS = listOf(
        BankPackageOption("com.nequi.MobileApp", "Nequi"),
        BankPackageOption("com.bancolombia.aplicacionmovil", "Bancolombia"),
        BankPackageOption("com.todo1.mobile", "Bancolombia (Personas)"),
        BankPackageOption("com.daviplata", "Daviplata"),
        BankPackageOption("com.davivienda.daviplataapp", "Daviplata (Davivienda)"),
        BankPackageOption("com.davivienda.daviviendaapp", "Davivienda"),
        BankPackageOption("com.nu.production", "Nu Colombia"),
        BankPackageOption("com.lulobank.app", "Lulo Bank"),
        BankPackageOption("com.bbva.nxt_colombia", "BBVA Colombia"),
        BankPackageOption("co.com.bbva.mb", "BBVA Móvil"),
        BankPackageOption("com.rappi.rappipay", "RappiPay"),
        BankPackageOption("com.grability.rappi", "Rappi"),
        BankPackageOption("co.com.scotiabankcolpatria.movil", "Colpatria"),
        BankPackageOption("com.bancodebogota.bancamovil", "Banco de Bogotá"),
        BankPackageOption("com.dale.app", "dale!"),
        BankPackageOption("com.movii.app", "MOVii"),
        BankPackageOption("com.google.android.apps.messaging", "Mensajes SMS (Google)"),
        BankPackageOption("com.samsung.android.messaging", "Mensajes SMS (Samsung)"),
    )

    private fun prefs(context: Context) =
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun normalizeServerUrl(raw: String): String {
        var value = raw.trim().trimEnd('/')
        if (value.isBlank()) return ""
        if (!value.startsWith("http://", ignoreCase = true) && !value.startsWith("https://", ignoreCase = true)) {
            value = "https://$value"
        }
        if (value.endsWith("/api/ingest", ignoreCase = true)) {
            value = value.dropLast("/api/ingest".length).trimEnd('/')
        }
        return value
    }

    fun getServerUrl(context: Context): String =
        normalizeServerUrl(prefs(context).getString(KEY_URL, "").orEmpty())

    fun getToken(context: Context): String =
        prefs(context).getString(KEY_TOKEN, "")?.trim().orEmpty()

    fun saveConnection(context: Context, serverUrl: String, token: String) {
        val normalizedUrl = normalizeServerUrl(serverUrl)
        prefs(context).edit()
            .putString(KEY_URL, normalizedUrl)
            .putString(KEY_TOKEN, token.trim())
            .apply()
    }

    fun getEnabledPackages(context: Context): Set<String> {
        val saved = prefs(context).getStringSet(KEY_PACKAGES, null)
        return saved ?: SUPPORTED_BANKS.map { it.packageName }.toSet()
    }

    fun setPackageEnabled(context: Context, packageName: String, enabled: Boolean) {
        val current = getEnabledPackages(context).toMutableSet()
        if (enabled) current.add(packageName) else current.remove(packageName)
        prefs(context).edit().putStringSet(KEY_PACKAGES, current).apply()
    }

    fun isPackageAllowed(context: Context, packageName: String): Boolean {
        return getEnabledPackages(context).any { it.equals(packageName, ignoreCase = true) }
    }

    fun appendLog(context: Context, title: String, status: String) {
        val fmt = SimpleDateFormat("dd/MM HH:mm:ss", Locale.getDefault())
        val entry = JSONObject()
            .put("time", fmt.format(Date()))
            .put("title", title)
            .put("status", status)
        val arr = readLogsRaw(context)
        val updated = JSONArray()
        updated.put(entry)
        for (i in 0 until minOf(arr.length(), 19)) {
            updated.put(arr.get(i))
        }
        prefs(context).edit().putString(KEY_LOGS, updated.toString()).apply()
    }

    fun getFormattedLogs(context: Context): String {
        val arr = readLogsRaw(context)
        if (arr.length() == 0) return "Aún no se han capturado notificaciones."
        val sb = StringBuilder()
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            sb.append("• [").append(obj.optString("time")).append("] ")
                .append(obj.optString("title")).append(" → ")
                .append(obj.optString("status")).append('\n')
        }
        return sb.toString().trimEnd()
    }

    private fun readLogsRaw(context: Context): JSONArray {
        val raw = prefs(context).getString(KEY_LOGS, null) ?: return JSONArray()
        return runCatching { JSONArray(raw) }.getOrDefault(JSONArray())
    }
}
