package com.loyaltyreward

import android.content.Context
import android.util.Base64
import android.webkit.WebResourceResponse
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.X509EncodedKeySpec

/**
 * Newer web screens (HTML/JS/CSS) without a new APK.
 *
 * ota/bundle.json on the website holds the files, ota/bundle.sig its ECDSA signature.
 * Nothing is unpacked unless the signature matches PUBLIC_KEY. A new bundle is used from the
 * next time the app opens; the files inside the APK are used whenever anything is wrong.
 */
object OtaUpdater {
    private const val BASE = "https://sughan21.github.io/New-loyal-cards/ota/"
    // Public half of the signing key (tools/sign-ota.js). The private half is never in the repo.
    private const val PUBLIC_KEY = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAENDtRQfDQ0Uqh8q7xd4QrIBO3TI+vclAaB6HzOIIU2HyMTyZh+qvuW20ImnYJNEMixCx2PnGTgWWxPMmNgfjedQ=="
    private const val MAX_BYTES = 8 * 1024 * 1024
    private const val MAX_FAILED_STARTS = 3
    private val SAFE_PATH = Regex("^(?:(?:js|css)(?:/[A-Za-z0-9_-]+)*/)?[A-Za-z0-9_-]+(?:\\.[A-Za-z0-9_-]+)*\\.(?:html|js|css|json)$")

    private fun prefs(c: Context) = c.getSharedPreferences("ota", Context.MODE_PRIVATE)
    private fun root(c: Context) = File(c.filesDir, "ota")

    /** Call once per app start. Returns the folder to serve from, or null for the built-in files. */
    fun activeDir(c: Context): File? {
        val p = prefs(c)
        val version = p.getLong("version", 0)
        // An installed APK that is newer than the download wins.
        var usable = version > BuildConfig.BUILD_TIME && File(root(c), "$version").isDirectory
        if (usable && !p.getBoolean("confirmed", false)) {
            val starts = p.getInt("starts", 0) + 1
            if (starts > MAX_FAILED_STARTS) {
                usable = false
                p.edit().putLong("bad", version).putLong("version", 0).apply()
            } else {
                p.edit().putInt("starts", starts).apply()
            }
        }
        root(c).listFiles()?.filter { !usable || it.name != "$version" }?.forEach { it.deleteRecursively() }
        return if (usable) File(root(c), "$version") else null
    }

    /** The screens from the download came up, so keep using them. */
    fun confirm(c: Context, dir: File) {
        // A newer bundle may have arrived meanwhile; these screens say nothing about that one.
        if (dir.name != prefs(c).getLong("version", 0).toString()) return
        prefs(c).edit().putBoolean("confirmed", true).apply()
    }

    fun serve(dir: File?, path: String): WebResourceResponse? {
        if (dir == null || !SAFE_PATH.matches(path)) return null
        val file = File(dir, path)
        if (!file.isFile) return null
        val mime = when (file.extension) {
            "html" -> "text/html"
            "js" -> "application/javascript"
            "css" -> "text/css"
            else -> "application/json"
        }
        return WebResourceResponse(mime, "utf-8", file.inputStream())
    }

    private fun download(name: String): ByteArray {
        val conn = URL(BASE + name + "?t=" + System.currentTimeMillis()).openConnection() as HttpURLConnection
        conn.connectTimeout = 10000
        conn.readTimeout = 20000
        conn.useCaches = false
        try {
            if (conn.responseCode != 200) throw java.io.IOException("HTTP ${conn.responseCode}")
            val out = java.io.ByteArrayOutputStream()
            conn.inputStream.use { input ->
                val buffer = ByteArray(16384)
                while (true) {
                    val n = input.read(buffer)
                    if (n < 0) break
                    out.write(buffer, 0, n)
                    if (out.size() > MAX_BYTES) throw java.io.IOException("too large")
                }
            }
            return out.toByteArray()
        } finally {
            conn.disconnect()
        }
    }

    private fun verified(bundle: ByteArray, signature: ByteArray): Boolean {
        val key = KeyFactory.getInstance("EC")
            .generatePublic(X509EncodedKeySpec(Base64.decode(PUBLIC_KEY, Base64.DEFAULT)))
        return Signature.getInstance("SHA256withECDSA").run {
            initVerify(key)
            update(bundle)
            verify(signature)
        }
    }

    fun checkInBackground(context: Context) {
        val c = context.applicationContext
        Thread {
            try {
                val sigText = String(download("bundle.sig"), Charsets.US_ASCII).trim()
                val p = prefs(c)
                if (sigText == p.getString("seen", null)) return@Thread
                val bytes = download("bundle.json")
                if (!verified(bytes, Base64.decode(sigText, Base64.DEFAULT))) return@Thread

                val json = JSONObject(String(bytes, Charsets.UTF_8))
                val version = json.getLong("version")
                // Only ever move forwards, never back to an older signed bundle.
                if (version <= BuildConfig.BUILD_TIME || version <= p.getLong("version", 0) ||
                    version == p.getLong("bad", 0) || json.getInt("minNative") > BuildConfig.VERSION_CODE) {
                    return@Thread
                }
                val temp = File(root(c), "incoming")
                temp.deleteRecursively()
                val files = json.getJSONObject("files")
                for (path in files.keys()) {
                    require(SAFE_PATH.matches(path)) { "bad path" }
                    val target = File(temp, path)
                    target.parentFile?.mkdirs()
                    target.writeText(files.getString(path), Charsets.UTF_8)
                }
                if (!temp.renameTo(File(root(c), "$version"))) return@Thread
                p.edit().putLong("version", version).putBoolean("confirmed", false)
                    .putInt("starts", 0).putString("seen", sigText).apply()
            } catch (_: Exception) {
                // Offline or a bad download: keep what we have.
            }
        }.start()
    }
}
