package com.adscenter.smsrelay

import android.content.Context
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

object RelayConfig {
    private const val PREFS_NAME = "adscenter_sms_relay_prefs"
    private const val KEY_WEBHOOK_URL = "webhook_url"
    private const val KEY_SECRET = "webhook_secret"
    private const val KEY_FILTER_SELCOM = "filter_selcom_only"
    private const val KEY_ENABLED = "relay_enabled"
    private const val KEY_LOGS = "relay_logs"
    private const val KEY_SENT_HASHES = "sent_hashes"

    const val DEFAULT_WEBHOOK_URL =
        "https://ais-pre-li3rgbgwd2mpjqueacg5el-565222621200.europe-west2.run.app/api/till/sms-webhook"

    private val executor = Executors.newSingleThreadExecutor()

    fun getWebhookUrl(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(KEY_WEBHOOK_URL, DEFAULT_WEBHOOK_URL) ?: DEFAULT_WEBHOOK_URL
    }

    fun getSecret(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(KEY_SECRET, "") ?: ""
    }

    fun isFilterSelcomOnly(context: Context): Boolean {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getBoolean(KEY_FILTER_SELCOM, true)
    }

    fun isEnabled(context: Context): Boolean {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getBoolean(KEY_ENABLED, false)
    }

    fun saveSettings(
        context: Context,
        rawUrlOrFull: String,
        rawSecret: String,
        filterSelcomOnly: Boolean,
        enabled: Boolean,
    ): Pair<String, String> {
        var cleanUrl = rawUrlOrFull.trim()
        var cleanSecret = rawSecret.trim()

        // If user pasted the full URL (?secret=...), automatically split URL and secret cleanly
        if (cleanUrl.contains("secret=")) {
            val qIdx = cleanUrl.indexOf("?")
            if (qIdx != -1) {
                val query = cleanUrl.substring(qIdx + 1)
                val base = cleanUrl.substring(0, qIdx)
                for (part in query.split("&")) {
                    if (part.startsWith("secret=")) {
                        val extracted = part.substringAfter("secret=").trim()
                        if (extracted.isNotEmpty() && cleanSecret.isEmpty()) {
                            cleanSecret = java.net.URLDecoder.decode(extracted, "UTF-8")
                        }
                    }
                }
                cleanUrl = base
            }
        }

        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_WEBHOOK_URL, cleanUrl)
            .putString(KEY_SECRET, cleanSecret)
            .putBoolean(KEY_FILTER_SELCOM, filterSelcomOnly)
            .putBoolean(KEY_ENABLED, enabled)
            .apply()

        return Pair(cleanUrl, cleanSecret)
    }

    fun getLogs(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(KEY_LOGS, "Hakuna muamala uliotumwa bado.") ?: ""
    }

    @Synchronized
    fun appendLog(context: Context, line: String) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val time = SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date())
        val existing = prefs.getString(KEY_LOGS, "") ?: ""
        val lines = existing.split("\n").filter { it.isNotBlank() && !it.startsWith("Hakuna ") }
        val updated = (listOf("[$time] $line") + lines).take(15).joinToString("\n")
        prefs.edit().putString(KEY_LOGS, updated).apply()
    }

    private fun isPaymentMessage(sender: String, body: String): Boolean {
        val combined = "$sender\n$body".lowercase(Locale.ROOT)
        val triggers = listOf(
            "61251618",
            "nextwave",
            "selcom",
            "tanqr",
            "lipa namba",
            "merchant#",
            "umepokea",
            "imepokelewa",
            "tzs",
            "tsh",
        )
        return triggers.any { combined.contains(it) }
    }

    @Synchronized
    private fun alreadyDispatchedRecently(context: Context, sender: String, body: String): Boolean {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val digest = MessageDigest.getInstance("SHA-256")
            .digest("${sender.trim()}|${body.trim()}".toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
            .take(16)

        val now = System.currentTimeMillis()
        val raw = prefs.getString(KEY_SENT_HASHES, "") ?: ""
        val validEntries = raw.split(";")
            .mapNotNull { entry ->
                val parts = entry.split(":")
                if (parts.size == 2) {
                    val ts = parts[1].toLongOrNull() ?: 0L
                    if (now - ts < 180_000L) Pair(parts[0], ts) else null
                } else {
                    null
                }
            }
            .toMutableList()

        if (validEntries.any { it.first == digest }) {
            return true
        }
        validEntries.add(0, Pair(digest, now))
        val serialized = validEntries.take(25).joinToString(";") { "${it.first}:${it.second}" }
        prefs.edit().putString(KEY_SENT_HASHES, serialized).apply()
        return false
    }

    fun dispatchIfMatching(
        context: Context,
        sender: String,
        body: String,
        sourceTag: String,
        onComplete: ((Boolean, String) -> Unit)? = null,
    ) {
        val appCtx = context.applicationContext
        if (!isEnabled(appCtx) && sourceTag != "TEST") {
            return
        }
        val cleanBody = body.trim()
        if (cleanBody.length < 10) return

        if (sourceTag != "TEST" && isFilterSelcomOnly(appCtx) && !isPaymentMessage(sender, cleanBody)) {
            return
        }

        if (sourceTag != "TEST" && alreadyDispatchedRecently(appCtx, sender, cleanBody)) {
            return
        }

        val urlStr = getWebhookUrl(appCtx)
        val secret = getSecret(appCtx)
        if (urlStr.isBlank() || secret.isBlank()) {
            appendLog(appCtx, "KOSA ($sourceTag): Weka URL na Secret Key kwanza.")
            onComplete?.invoke(false, "Weka URL na Secret Key kwanza.")
            return
        }

        executor.execute {
            var lastError = ""
            var success = false
            val backoffMs = longArrayOf(0L, 2500L, 6000L)

            for (attempt in backoffMs.indices) {
                if (backoffMs[attempt] > 0L) {
                    try {
                        Thread.sleep(backoffMs[attempt])
                    } catch (_: InterruptedException) {
                        break
                    }
                }
                val result = postJson(urlStr, secret, sender, cleanBody)
                if (result.first) {
                    success = true
                    appendLog(appCtx, "OK ($sourceTag · $sender): Imefika kwenye mfumo (${result.second})")
                    onComplete?.invoke(true, "Imefanikiwa: ${result.second}")
                    break
                } else {
                    lastError = result.second
                }
            }

            if (!success) {
                appendLog(appCtx, "IMESHINDWA ($sourceTag): $lastError")
                onComplete?.invoke(false, lastError)
            }
        }
    }

    private fun postJson(
        targetUrl: String,
        secret: String,
        sender: String,
        message: String,
    ): Pair<Boolean, String> {
        var conn: HttpURLConnection? = null
        return try {
            val url = URL(targetUrl)
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 12_000
                readTimeout = 12_000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                setRequestProperty("X-SMS-Secret", secret)
            }
            val payload = JSONObject().apply {
                put("message", message)
                put("sender", sender.ifBlank { "Selcom Pay" })
            }
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(payload.toString())
                writer.flush()
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val respBody = stream?.bufferedReader()?.use { it.readText() } ?: ""
            if (code in 200..299) {
                Pair(true, "HTTP $code")
            } else {
                Pair(false, "HTTP $code ${respBody.take(80)}")
            }
        } catch (e: Exception) {
            Pair(false, e.message ?: "Network error")
        } finally {
            conn?.disconnect()
        }
    }
}
