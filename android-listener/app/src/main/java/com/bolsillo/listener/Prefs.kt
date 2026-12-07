package com.bolsillo.listener

import android.content.Context
import android.content.SharedPreferences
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
    const val DEFAULT_SERVER_URL = "https://santiagofinanzas.win"
    private const val FILE = "bolsillo_listener_prefs"
    private const val KEY_URL = "server_url"
    private const val KEY_TOKEN = "token"
    private const val KEY_TOKEN_ENC = "token_enc"
    private const val KEY_DISABLED_PACKAGES = "disabled_packages"
    private const val KEY_ENABLED_OPT_IN = "enabled_opt_in_packages"
    private const val MAX_LOGS = 40
    private const val KEY_LOGS = "logs"
    private const val KEY_SEEN_PACKAGES = "seen_packages"

    val SUPPORTED_BANKS = listOf(
        BankPackageOption("com.nu.production", "Nu Colombia"),
        BankPackageOption("com.nequi.MobileApp", "Nequi"),
        BankPackageOption("com.bancolombia.apppersonas", "Mi Bancolombia"),
        BankPackageOption("com.bancolombia.aplicacionmovil", "Bancolombia"),
        BankPackageOption("com.todo1.mobile", "Bancolombia (Personas)"),
        BankPackageOption("com.davivienda.daviplata", "DaviPlata"),
        BankPackageOption("com.daviplata", "Daviplata"),
        BankPackageOption("com.davivienda.daviplataapp", "Daviplata (Davivienda)"),
        BankPackageOption("com.davivienda.daviviendaapp", "Davivienda"),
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
        BankPackageOption("com.android.mms", "Mensajes SMS (Xiaomi/Sistema)"),
        BankPackageOption("com.samsung.android.messaging", "Mensajes SMS (Samsung)"),
    )

    private fun prefs(context: Context) =
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun observe(context: Context, listener: SharedPreferences.OnSharedPreferenceChangeListener) =
        prefs(context).registerOnSharedPreferenceChangeListener(listener)

    fun stopObserving(context: Context, listener: SharedPreferences.OnSharedPreferenceChangeListener) =
        prefs(context).unregisterOnSharedPreferenceChangeListener(listener)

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

    /** Android bloquea el tráfico sin cifrar y el token viaja en cada aviso: solo se acepta HTTPS. */
    fun isSecureServerUrl(url: String): Boolean = url.startsWith("https://", ignoreCase = true)

    /**
     * El token se guarda cifrado con una clave del Android Keystore, que no sale del dispositivo.
     * Una instalación anterior lo guardaba en texto plano: se cifra y se borra la copia legible la primera vez que se lee.
     */
    fun getToken(context: Context): String {
        val p = prefs(context)
        val legacy = p.getString(KEY_TOKEN, null)?.trim()
        if (!legacy.isNullOrEmpty()) {
            p.edit().putString(KEY_TOKEN_ENC, TokenCipher.encrypt(legacy)).remove(KEY_TOKEN).apply()
            return legacy
        }
        val stored = p.getString(KEY_TOKEN_ENC, null) ?: return ""
        return runCatching { TokenCipher.decrypt(stored) }.getOrDefault("").trim()
    }

    fun saveConnection(context: Context, serverUrl: String, token: String) {
        val normalizedUrl = normalizeServerUrl(serverUrl)
        val clean = token.trim()
        val editor = prefs(context).edit()
            .putString(KEY_URL, normalizedUrl)
            .remove(KEY_TOKEN)
        if (clean.isEmpty()) editor.remove(KEY_TOKEN_ENC) else editor.putString(KEY_TOKEN_ENC, TokenCipher.encrypt(clean))
        editor.apply()
    }

    /**
     * Las apps de mensajes muestran también chats personales y códigos de verificación de cualquier servicio:
     * quedan desactivadas hasta que la persona las active a propósito.
     */
    val OPT_IN_PACKAGES = setOf(
        "com.google.android.apps.messaging",
        "com.android.mms",
        "com.samsung.android.messaging",
    )

    private fun isOptIn(packageName: String) = OPT_IN_PACKAGES.any { it.equals(packageName, ignoreCase = true) }

    fun getEnabledPackages(context: Context): Set<String> {
        val disabled = prefs(context).getStringSet(KEY_DISABLED_PACKAGES, emptySet()) ?: emptySet()
        val optedIn = prefs(context).getStringSet(KEY_ENABLED_OPT_IN, emptySet()) ?: emptySet()
        return SUPPORTED_BANKS.map { it.packageName }.filter { pkg ->
            if (isOptIn(pkg)) optedIn.any { it.equals(pkg, ignoreCase = true) }
            else disabled.none { it.equals(pkg, ignoreCase = true) }
        }.toSet()
    }

    fun setPackageEnabled(context: Context, packageName: String, enabled: Boolean) {
        val key = if (isOptIn(packageName)) KEY_ENABLED_OPT_IN else KEY_DISABLED_PACKAGES
        val current = (prefs(context).getStringSet(key, emptySet()) ?: emptySet())
            .filterNot { it.equals(packageName, ignoreCase = true) }
            .toMutableSet()
        // Las apps de mensajes guardan las activadas; las de bancos, las desactivadas
        val listed = if (isOptIn(packageName)) enabled else !enabled
        if (listed) current.add(packageName)
        val editor = prefs(context).edit().putStringSet(key, current)
        if (isOptIn(packageName) && enabled) editor.putLong("enabled_at_$packageName", System.currentTimeMillis())
        editor.apply()
    }

    fun smsEnabledAt(context: Context, pkg: String): Long = prefs(context).getLong("enabled_at_$pkg", 0L)

    fun isPackageAllowed(context: Context, packageName: String): Boolean {
        return getEnabledPackages(context).any { it.equals(packageName, ignoreCase = true) }
    }

    @Synchronized
    fun appendLog(context: Context, title: String, status: String) {
        val fmt = SimpleDateFormat("dd/MM HH:mm:ss", Locale.getDefault())
        val entry = JSONObject()
            .put("time", fmt.format(Date()))
            .put("title", title)
            .put("status", status)
        val arr = readJsonArray(context, KEY_LOGS)
        val updated = JSONArray()
        updated.put(entry)
        for (i in 0 until minOf(arr.length(), MAX_LOGS - 1)) {
            updated.put(arr.get(i))
        }
        prefs(context).edit().putString(KEY_LOGS, updated.toString()).apply()
    }

    fun getFormattedLogs(context: Context): String {
        val arr = readJsonArray(context, KEY_LOGS)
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

    fun recordSeenPackage(context: Context, packageName: String, title: String) {
        val fmt = SimpleDateFormat("dd/MM HH:mm", Locale.getDefault())
        val arr = readJsonArray(context, KEY_SEEN_PACKAGES)
        val updated = JSONArray()
        updated.put(
            JSONObject()
                .put("time", fmt.format(Date()))
                .put("pkg", packageName)
                .put("title", title.take(40))
        )
        var added = 0
        for (i in 0 until arr.length()) {
            val item = arr.optJSONObject(i) ?: continue
            if (item.optString("pkg").equals(packageName, ignoreCase = true)) continue
            updated.put(item)
            added++
            if (added >= 5) break
        }
        prefs(context).edit().putString(KEY_SEEN_PACKAGES, updated.toString()).apply()
    }

    fun getFormattedSeenPackages(context: Context): String {
        val arr = readJsonArray(context, KEY_SEEN_PACKAGES)
        if (arr.length() == 0) return "Sin paquetes recientes fuera de la lista."
        val sb = StringBuilder()
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val t = obj.optString("title")
            sb.append("• [").append(obj.optString("time")).append("] ")
                .append(obj.optString("pkg"))
            if (t.isNotBlank()) sb.append(" (").append(t).append(')')
            sb.append('\n')
        }
        return sb.toString().trimEnd()
    }

    private fun readJsonArray(context: Context, key: String): JSONArray {
        val raw = prefs(context).getString(key, null) ?: return JSONArray()
        return runCatching { JSONArray(raw) }.getOrDefault(JSONArray())
    }
}
