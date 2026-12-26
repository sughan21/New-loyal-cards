package com.loyaltyreward

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.*
import android.widget.ProgressBar
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.webkit.WebViewAssetLoader
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var progressBar: ProgressBar
    private var pendingPermissionRequest: PermissionRequest? = null

    private val cameraPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { isGranted ->
        if (isGranted) {
            pendingPermissionRequest?.grant(pendingPermissionRequest?.resources)
        } else {
            pendingPermissionRequest?.deny()
            Toast.makeText(this, "Camera permission is needed to scan QR codes", Toast.LENGTH_SHORT).show()
        }
        pendingPermissionRequest = null
    }

    private var pendingGeoCallback: GeolocationPermissions.Callback? = null
    private var pendingGeoOrigin: String? = null
    private var geoRefusedAt = 0L

    private val locationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { result ->
        // "Approximate" alone is allowed too; the server then asks the owner to approve.
        if (result.values.none { it }) geoRefusedAt = android.os.SystemClock.elapsedRealtime()
        pendingGeoCallback?.invoke(pendingGeoOrigin, result.values.any { it }, false)
        pendingGeoCallback = null
        pendingGeoOrigin = null
    }

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ ->
        // Notification permission granted or dismissed
    }

    private fun getLaunchUrl(intent: Intent?): String {
        val startFile = if (BuildConfig.FLAVOR == "owner") "owner.html" else "index.html"
        val baseUrl = "https://appassets.androidplatform.net/assets/$startFile"
        val data = intent?.data
        if (data != null) {
            // Coming back from Google or an email link: hand the whole query to the web page.
            if (data.scheme == "loyaltypass" && data.host == "auth-callback") {
                return "$baseUrl?authflow=1&" + (data.encodedQuery ?: "")
            }
            val storeScan = data.getQueryParameter("store_scan")
                ?: data.getQueryParameter("token")
                ?: data.getQueryParameter("code")
            if (!storeScan.isNullOrEmpty()) {
                return "$baseUrl?store_scan=${Uri.encode(storeScan)}"
            }
        }
        // A tapped new-order notification carries the screen to open.
        if (BuildConfig.FLAVOR == "owner" && intent?.getStringExtra("screen") == "orders") return "$baseUrl?screen=orders"
        return baseUrl
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (BuildConfig.FLAVOR == "owner" && intent.getStringExtra("screen") == "orders") {
            // Already running: switch screens without reloading. If the page is still loading (Android
            // had closed the app), load it again straight on the Orders screen.
            webView.evaluateJavascript("window.scSwitchOwnerPanel ? (window.scSwitchOwnerPanel('orders'), true) : false") {
                if (it != "true") webView.loadUrl(getLaunchUrl(intent))
            }
            return
        }
        val url = getLaunchUrl(intent)
        webView.loadUrl(url)
        if (intent.getStringExtra("action") == "show_update") {
            webView.postDelayed({
                webView.evaluateJavascript("""
                    (function() {
                        var app = window.customerApp || window.loyaltyApp || window.ownerApp || window.loyaltyOwnerApp;
                        if (app) {
                            if (typeof app.showOwnerUpdateAlertModal === 'function') {
                                app.showOwnerUpdateAlertModal();
                            }
                            if (typeof app.checkForAppUpdates === 'function') {
                                app.checkForAppUpdates(true);
                            }
                        }
                    })();
                """.trimIndent(), null)
            }, 600)
            intent.removeExtra("action")
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Initialize notification channel and schedule background periodic update & craving checks
        UpdateCheckReceiver.createNotificationChannel(this)
        UpdateCheckReceiver.schedulePeriodicCheck(this)
        UpdateCheckReceiver.scheduleFastSpecialCheck(this)
        UpdateCheckReceiver.scheduleDailyCravingAlarms(this)

        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }

        // Sleek immersive status bar (AndroidX WindowCompat — zero deprecated systemUiVisibility flags)
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS)
        window.statusBarColor = android.graphics.Color.parseColor("#ffffff")
        window.navigationBarColor = android.graphics.Color.parseColor("#ffffff")
        val insetsController = androidx.core.view.WindowCompat.getInsetsController(window, window.decorView)
        insetsController.isAppearanceLightStatusBars = true
        insetsController.isAppearanceLightNavigationBars = true

        val rootLayout = android.widget.FrameLayout(this).apply {
            setBackgroundColor(android.graphics.Color.parseColor("#ffffff"))
        }

        webView = WebView(this).apply {
            layoutParams = android.widget.FrameLayout.LayoutParams(
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(android.graphics.Color.parseColor("#ffffff"))
        }

        progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            layoutParams = android.widget.FrameLayout.LayoutParams(
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
                8
            )
            max = 100
            val accentColor = if (BuildConfig.FLAVOR == "owner") "#f59e0b" else "#10b981"
            progressTintList = android.content.res.ColorStateList.valueOf(
                android.graphics.Color.parseColor(accentColor)
            )
        }

        rootLayout.addView(webView)
        rootLayout.addView(progressBar)
        setContentView(rootLayout)

        // Screens downloaded and verified on an earlier start, or null for the built-in ones.
        val otaDir = OtaUpdater.activeDir(this)
        OtaUpdater.checkInBackground(this)
        val builtIn = WebViewAssetLoader.AssetsPathHandler(this)
        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/") { path -> OtaUpdater.serve(otaDir, path) ?: builtIn.handle(path) }
            .build()

        webView.clearCache(true)
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            loadsImagesAutomatically = true
            useWideViewPort = true
            loadWithOverviewMode = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }

        webView.addJavascriptInterface(WebAppInterface(this), "AndroidBridge")

        webView.setDownloadListener { url, _, _, _, _ ->
            try {
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                startActivity(intent)
            } catch (e: Exception) {
                // Ignore
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                val uri = request.url
                if (uri.host == "appassets.androidplatform.net") {
                    val path = uri.path ?: ""
                    if (!path.startsWith("/assets/")) {
                        val fixedPath = "/assets" + (if (path.startsWith("/")) path else "/$path")
                        val fixedUri = uri.buildUpon().path(fixedPath).build()
                        return assetLoader.shouldInterceptRequest(fixedUri)
                    }
                }
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val uri = request.url
                val scheme = uri.scheme?.lowercase() ?: ""
                val urlStr = uri.toString()

                if (uri.host == "appassets.androidplatform.net") {
                    val path = uri.path ?: ""
                    if (!path.startsWith("/assets/")) {
                        val fixedPath = "/assets" + (if (path.startsWith("/")) path else "/$path")
                        val fixedUri = uri.buildUpon().path(fixedPath).build()
                        view.loadUrl(fixedUri.toString())
                        return true
                    }
                }

                if (scheme == "loyaltypass" || scheme == "storeterminal") {
                    try {
                        val intent = Intent(Intent.ACTION_VIEW, uri)
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        startActivity(intent)
                        return true
                    } catch (e: Exception) {
                        return false
                    }
                }

                if (urlStr.endsWith(".apk", ignoreCase = true) || urlStr.contains(".apk?")) {
                    try {
                        val intent = Intent(Intent.ACTION_VIEW, uri)
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        startActivity(intent)
                        return true
                    } catch (e: Exception) {
                        return false
                    }
                }

                if (scheme == "tel" || scheme == "mailto" || scheme == "whatsapp" || uri.host?.contains("whatsapp") == true || uri.host == "wa.me") {
                    try {
                        val intent = Intent(Intent.ACTION_VIEW, uri)
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        startActivity(intent)
                        return true
                    } catch (e: Exception) {
                        return true
                    }
                }

                if (urlStr.startsWith("https://accounts.google.com") || urlStr.contains("supabase.co/auth/v1/authorize") || urlStr.contains("accounts.google.com")) {
                    try {
                        val intent = Intent(Intent.ACTION_VIEW, uri)
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        startActivity(intent)
                        return true
                    } catch (e: Exception) {
                        return false
                    }
                }

                // Any external web navigation (e.g. Google Reviews, Google Maps, external URLs) opens outside WebView
                if ((scheme == "http" || scheme == "https") && uri.host != "appassets.androidplatform.net") {
                    try {
                        val intent = Intent(Intent.ACTION_VIEW, uri)
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        startActivity(intent)
                        return true
                    } catch (e: Exception) {
                        return false
                    }
                }

                return false
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                progressBar.visibility = View.VISIBLE
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                progressBar.visibility = View.GONE
                if (otaDir != null) {
                    view?.postDelayed({
                        view.evaluateJavascript("!!(window.loyaltyApp || window.customerApp || window.ownerApp || window.loyaltyOwnerApp)") {
                            if (it == "true") OtaUpdater.confirm(this@MainActivity, otaDir)
                        }
                    }, 2000)
                }
                if (intent?.getStringExtra("action") == "show_update") {
                    view?.postDelayed({
                        view.evaluateJavascript("""
                            (function() {
                                var app = window.customerApp || window.loyaltyApp || window.ownerApp || window.loyaltyOwnerApp;
                                if (app) {
                                    if (typeof app.showOwnerUpdateAlertModal === 'function') {
                                        app.showOwnerUpdateAlertModal();
                                    }
                                    if (typeof app.checkForAppUpdates === 'function') {
                                        app.checkForAppUpdates(true);
                                    }
                                }
                            })();
                        """.trimIndent(), null)
                    }, 600)
                    intent?.removeExtra("action")
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                progressBar.progress = newProgress
                if (newProgress >= 100) {
                    progressBar.visibility = View.GONE
                }
            }

            override fun onJsConfirm(
                view: WebView?,
                url: String?,
                message: String?,
                result: JsResult?
            ): Boolean {
                if (isFinishing || isDestroyed) {
                    result?.cancel()
                    return true
                }
                androidx.appcompat.app.AlertDialog.Builder(this@MainActivity)
                    .setTitle("Confirmation")
                    .setMessage(message ?: "Are you sure you want to proceed?")
                    .setPositiveButton("OK") { _, _ -> result?.confirm() }
                    .setNegativeButton("Cancel") { _, _ -> result?.cancel() }
                    .setOnCancelListener { result?.cancel() }
                    .setCancelable(true)
                    .show()
                return true
            }

            override fun onJsAlert(
                view: WebView?,
                url: String?,
                message: String?,
                result: JsResult?
            ): Boolean {
                if (isFinishing || isDestroyed) {
                    result?.confirm()
                    return true
                }
                androidx.appcompat.app.AlertDialog.Builder(this@MainActivity)
                    .setTitle("Notice")
                    .setMessage(message ?: "")
                    .setPositiveButton("OK") { _, _ -> result?.confirm() }
                    .setOnCancelListener { result?.confirm() }
                    .setCancelable(true)
                    .show()
                return true
            }

            override fun onGeolocationPermissionsShowPrompt(origin: String?, callback: GeolocationPermissions.Callback?) {
                if (callback == null) return
                // Only the app's own pages may read the location.
                if (origin == null || Uri.parse(origin).host != "appassets.androidplatform.net") {
                    callback.invoke(origin, false, false)
                    return
                }
                val wanted = arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
                if (wanted.any { ContextCompat.checkSelfPermission(this@MainActivity, it) == PackageManager.PERMISSION_GRANTED }) {
                    callback.invoke(origin, true, false)
                } else if (geoRefusedAt > 0 && android.os.SystemClock.elapsedRealtime() - geoRefusedAt < 3000) {
                    // The WebView asks again at once after a refusal; a second dialog would turn
                    // one "Don't allow" into "never ask again".
                    callback.invoke(origin, false, false)
                } else {
                    pendingGeoCallback = callback
                    pendingGeoOrigin = origin
                    locationPermissionLauncher.launch(wanted)
                }
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request == null) return
                if (request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
                    if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA)
                        == PackageManager.PERMISSION_GRANTED) {
                        request.grant(request.resources)
                    } else {
                        pendingPermissionRequest = request
                        cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                    }
                } else {
                    request.grant(request.resources)
                }
            }
        }

        // Hardware back button navigation: Closes open modals, dialogs & expanded cards step-by-step
        var lastBackPressTime = 0L

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                // Ask WebView JavaScript to unwind the topmost open modal, popup, or view
                webView.evaluateJavascript("""
                    (function() {
                        if (typeof window.handleAppBack === 'function') {
                            try {
                                return window.handleAppBack() ? "true" : "false";
                            } catch (e) {
                                return "false";
                            }
                        }
                        return "false";
                    })();
                """.trimIndent()) { result ->
                    val handled = result?.replace("\"", "")?.trim()?.equals("true", ignoreCase = true) == true
                    if (!handled) {
                        // If no modal or popup was open, check web navigation history
                        if (webView.canGoBack()) {
                            webView.goBack()
                        } else {
                            // On root dashboard: require double-tap back within 2 seconds to safely exit
                            val currentTime = System.currentTimeMillis()
                            if (currentTime - lastBackPressTime < 2000) {
                                isEnabled = false
                                onBackPressedDispatcher.onBackPressed()
                            } else {
                                lastBackPressTime = currentTime
                                Toast.makeText(this@MainActivity, "Press back again to exit", Toast.LENGTH_SHORT).show()
                            }
                        }
                    }
                }
            }
        })

        // Determine starting URL
        val targetUrl = getLaunchUrl(intent)
        webView.loadUrl(targetUrl)
    }

    override fun onResume() {
        super.onResume()
        Push.refresh(this)
        webView.onResume()
    }

    override fun onPause() {
        super.onPause()
        webView.onPause()
    }

    override fun onDestroy() {
        webView.destroy()
        super.onDestroy()
    }

    fun clearAllCaches() {
        runOnUiThread {
            try {
                // Cache only: deleting web storage would sign the user out and lose unsent changes.
                webView.clearCache(true)
            } catch (e: Exception) {
                // Ignore
            }
        }
    }

    fun postJsToWebView(script: String) {
        runOnUiThread {
            try {
                webView.evaluateJavascript(script, null)
            } catch (e: Exception) {
                // Ignore
            }
        }
    }

    class WebAppInterface(private val context: android.content.Context) {
        @JavascriptInterface
        fun clearAppCache() {
            (context as? MainActivity)?.clearAllCaches()
        }

        @JavascriptInterface
        fun downloadApk(url: String) {
            val act = context as? MainActivity ?: return
            act.runOnUiThread {
                Toast.makeText(context, "⬇️ Downloading update in-place...", Toast.LENGTH_SHORT).show()
            }
            act.postJsToWebView("if(window.onApkDownloadStart) window.onApkDownloadStart();")
            Thread {
                try {
                    var downloadUrl = url
                    var conn: HttpURLConnection
                    var redirectCount = 0
                    while (true) {
                        val u = URL(downloadUrl)
                        conn = u.openConnection() as HttpURLConnection
                        conn.instanceFollowRedirects = true
                        conn.connectTimeout = 15000
                        conn.readTimeout = 30000
                        val status = conn.responseCode
                        if ((status == HttpURLConnection.HTTP_MOVED_TEMP ||
                             status == HttpURLConnection.HTTP_MOVED_PERM ||
                             status == HttpURLConnection.HTTP_SEE_OTHER ||
                             status == 307 || status == 308) && redirectCount < 5) {
                            val newUrl = conn.getHeaderField("Location")
                            if (!newUrl.isNullOrEmpty()) {
                                downloadUrl = newUrl
                                redirectCount++
                                continue
                            }
                        }
                        break
                    }

                    // An error page must not be handed to the installer as an app.
                    if (conn.responseCode !in 200..299) throw java.io.IOException("Server answered ${conn.responseCode}")

                    val fileLength = conn.contentLength
                    val apkFile = File(context.cacheDir, "update.apk")
                    conn.inputStream.use { input ->
                        FileOutputStream(apkFile).use { output ->
                            val buffer = ByteArray(8192)
                            var bytesRead: Int
                            var totalRead = 0L
                            var lastPercent = 0
                            while (input.read(buffer).also { bytesRead = it } != -1) {
                                output.write(buffer, 0, bytesRead)
                                totalRead += bytesRead
                                if (fileLength > 0) {
                                    val percent = ((totalRead * 100) / fileLength).toInt()
                                    if (percent >= lastPercent + 5 || percent == 100) {
                                        lastPercent = percent
                                        act.postJsToWebView("if(window.onApkDownloadProgress) window.onApkDownloadProgress($percent);")
                                    }
                                }
                            }
                        }
                    }

                    act.postJsToWebView("if(window.onApkDownloadComplete) window.onApkDownloadComplete();")

                    act.runOnUiThread {
                        try {
                            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                                if (!context.packageManager.canRequestPackageInstalls()) {
                                    val manageIntent = Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
                                        data = Uri.parse("package:${context.packageName}")
                                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                    }
                                    Toast.makeText(context, "Please allow 'Install unknown apps', then tap Update again.", Toast.LENGTH_LONG).show()
                                    context.startActivity(manageIntent)
                                    return@runOnUiThread
                                }
                            }

                            val uri = FileProvider.getUriForFile(
                                context,
                                "${context.packageName}.fileprovider",
                                apkFile
                            )
                            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                                setDataAndType(uri, "application/vnd.android.package-archive")
                                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            }

                            val resInfoList = context.packageManager.queryIntentActivities(installIntent, PackageManager.MATCH_DEFAULT_ONLY)
                            for (resolveInfo in resInfoList) {
                                val pkgName = resolveInfo.activityInfo.packageName
                                context.grantUriPermission(pkgName, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                            }

                            context.startActivity(installIntent)
                        } catch (e: Exception) {
                            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            context.startActivity(intent)
                        }
                    }
                } catch (e: Exception) {
                    act.postJsToWebView("if(window.onApkDownloadError) window.onApkDownloadError('${e.message?.replace("'", "\\'")}');")
                    act.runOnUiThread {
                        try {
                            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            context.startActivity(intent)
                        } catch (err: Exception) {
                            Toast.makeText(context, "Failed to download update: ${e.message}", Toast.LENGTH_SHORT).show()
                        }
                    }
                }
            }.start()
        }

        @JavascriptInterface
        fun getUserDeviceName(): String {
            val manufacturer = android.os.Build.MANUFACTURER.replaceFirstChar {
                if (it.isLowerCase()) it.titlecase(java.util.Locale.getDefault()) else it.toString()
            }
            val model = android.os.Build.MODEL
            return if (model.startsWith(manufacturer, ignoreCase = true)) {
                model
            } else {
                "$manufacturer $model"
            }
        }

        @JavascriptInterface
        fun getDeviceId(): String {
            val prefs = context.getSharedPreferences("loyalty_app_prefs", android.content.Context.MODE_PRIVATE)
            var id = prefs.getString("unique_install_id", null)
            if (id == null) {
                id = java.util.UUID.randomUUID().toString()
                prefs.edit().putString("unique_install_id", id).apply()
            }
            return id
        }

        @JavascriptInterface
        fun hasLocationPermission(): Boolean =
            listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
                .any { ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED }

        // For a customer who has said "don't ask again" to Location.
        @JavascriptInterface
        fun openAppSettings() {
            val act = context as? MainActivity ?: return
            act.runOnUiThread {
                act.startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.fromParts("package", act.packageName, null)))
            }
        }

        @JavascriptInterface
        fun getDeviceName(): String {
            return getUserDeviceName()
        }

        @JavascriptInterface
        fun getAndroidVersion(): String {
            return "Android ${android.os.Build.VERSION.RELEASE}"
        }

        @JavascriptInterface
        fun getAppVersionName(): String {
            return BuildConfig.VERSION_NAME
        }

        @JavascriptInterface
        fun getAppVersionCode(): Int {
            return BuildConfig.VERSION_CODE
        }

        @JavascriptInterface
        fun savePersistentSession(phone: String, userJson: String) {
            try {
                val prefs = context.getSharedPreferences("loyalty_app_prefs", android.content.Context.MODE_PRIVATE)
                prefs.edit().putString("saved_customer_phone", phone).putString("saved_customer_profile", userJson).apply()
            } catch (e: Exception) {}
        }

        @JavascriptInterface
        fun getPersistentSessionPhone(): String {
            return try {
                val prefs = context.getSharedPreferences("loyalty_app_prefs", android.content.Context.MODE_PRIVATE)
                prefs.getString("saved_customer_phone", "") ?: ""
            } catch (e: Exception) { "" }
        }

        @JavascriptInterface
        fun getPersistentSessionProfile(): String {
            return try {
                val prefs = context.getSharedPreferences("loyalty_app_prefs", android.content.Context.MODE_PRIVATE)
                prefs.getString("saved_customer_profile", "") ?: ""
            } catch (e: Exception) { "" }
        }

        @JavascriptInterface
        fun clearPersistentSession() {
            try {
                val prefs = context.getSharedPreferences("loyalty_app_prefs", android.content.Context.MODE_PRIVATE)
                prefs.edit().remove("saved_customer_phone").remove("saved_customer_profile").apply()
            } catch (e: Exception) {}
        }

        @JavascriptInterface
        fun postNativeNotification(title: String, message: String) {
            UpdateCheckReceiver.showSystemNotification(context, title, message)
        }

        @JavascriptInterface
        fun setDailyCravingsEnabled(enabled: Boolean) {
            try {
                val prefs = context.getSharedPreferences("loyalty_app_prefs", android.content.Context.MODE_PRIVATE)
                prefs.edit().putBoolean("owner_daily_cravings_approved", enabled).apply()
                if (enabled) {
                    UpdateCheckReceiver.scheduleDailyCravingAlarms(context)
                } else {
                    UpdateCheckReceiver.cancelDailyCravingAlarms(context)
                }
            } catch (_: Exception) {}
        }

        @JavascriptInterface
        fun isDailyCravingsEnabled(): Boolean {
            return try {
                val prefs = context.getSharedPreferences("loyalty_app_prefs", android.content.Context.MODE_PRIVATE)
                prefs.getBoolean("owner_daily_cravings_approved", false)
            } catch (_: Exception) { false }
        }

        @JavascriptInterface
        fun triggerCravingPreviewNotification() {
            Thread {
                try {
                    UpdateCheckReceiver.sendPreviewCravingNotification(context)
                } catch (_: Exception) {}
            }.start()
        }

        @JavascriptInterface
        fun checkUpdatesNow() {
            Thread {
                try {
                    UpdateCheckReceiver.performBackgroundCheck(context)
                } catch (_: Exception) {}
            }.start()
        }

        @JavascriptInterface
        fun getPushToken(): String = Push.token(context)

        @JavascriptInterface
        fun getAuthRedirect(): String = "loyaltypass://auth-callback"

        @JavascriptInterface
        fun getAppFlavor(): String = BuildConfig.FLAVOR

        @JavascriptInterface
        fun openExternalUrl(url: String) {
            val act = context as? MainActivity ?: return
            act.runOnUiThread {
                try {
                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    context.startActivity(intent)
                } catch (e: Exception) {
                    Toast.makeText(context, "Could not open link: ${e.message}", Toast.LENGTH_SHORT).show()
                }
            }
        }
    }
}
