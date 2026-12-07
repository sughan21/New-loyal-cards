package com.loyaltyreward

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/**
 * Background BroadcastReceiver that:
 * 1. Runs periodically (every 15 minutes) and on boot/exact-slot windows to check for app updates.
 * 2. Sends rotating, emotionally warm dessert-craving reminders (Morning, Afternoon, Evening, Night)
 *    tailored to the customer's name and live stamp progress, guaranteed to vary every time.
 * 3. Fetches live "Today's Sweet Special" emotional alerts pushed by the Store Owner via Supabase.
 */
class UpdateCheckReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action
        val prefs = context.getSharedPreferences("loyalty_app_prefs", Context.MODE_PRIVATE)

        // Fast 1-minute Owner Special check chain (lightweight ~200B Supabase query)
        if (BuildConfig.FLAVOR != "owner") {
            scheduleFastSpecialCheck(context)
        }

        if (action == ACTION_FAST_SPECIAL_CHECK) {
            Thread {
                try {
                    checkOwnerSpecialBroadcast(context, prefs)
                } catch (_: Exception) {
                }
            }.start()
            return
        }

        // Ensure periodic check remains scheduled; daily craving alarms ONLY schedule when Owner approved
        schedulePeriodicCheck(context)
        if (prefs.getBoolean("owner_daily_cravings_approved", false)) {
            scheduleDailyCravingAlarms(context)
        } else {
            cancelDailyCravingAlarms(context)
        }

        val forcedSlot = intent.getStringExtra(EXTRA_CRAVING_SLOT)

        Thread {
            try {
                performBackgroundCheck(context, forcedSlot)
            } catch (_: Exception) {
                // Ignore transient network errors during background check
            }
        }.start()
    }

    companion object {
        const val CHANNEL_ID = "channel_loyalty_updates"
        const val CHANNEL_NAME = "Loyalty Pass Updates & Rewards"
        const val CHANNEL_CRAVING_ID = "channel_sweet_cravings"
        const val CHANNEL_CRAVING_NAME = "Daily Sweet Moments & Specials"

        const val NOTIFICATION_ID_UPDATE = 1001
        const val NOTIFICATION_ID_ALERT = 1002
        const val NOTIFICATION_ID_CRAVING = 2001
        const val NOTIFICATION_ID_CRAVING_SPECIAL = 2002

        const val ACTION_CHECK_UPDATE = "com.loyaltyreward.CHECK_UPDATE"
        const val ACTION_FAST_SPECIAL_CHECK = "com.loyaltyreward.FAST_SPECIAL_CHECK"
        const val ACTION_CRAVING_SLOT = "com.loyaltyreward.CRAVING_SLOT"
        const val EXTRA_CRAVING_SLOT = "craving_slot"

        private const val SUPABASE_URL = "https://rhqpiskqgfmotazjzbnm.supabase.co"
        private const val SUPABASE_KEY = "sb_publishable_Jf7gwY9zb3exmw8RD98ERQ_o66Pq2xY"

        fun createNotificationChannel(context: Context) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

                val updateChannel = NotificationChannel(
                    CHANNEL_ID,
                    CHANNEL_NAME,
                    NotificationManager.IMPORTANCE_HIGH
                ).apply {
                    description = "Notifications for new loyalty pass versions, stamps, and rewards."
                    enableLights(true)
                    enableVibration(true)
                }
                manager.createNotificationChannel(updateChannel)

                val cravingChannel = NotificationChannel(
                    CHANNEL_CRAVING_ID,
                    CHANNEL_CRAVING_NAME,
                    NotificationManager.IMPORTANCE_HIGH
                ).apply {
                    description = "Warm daily dessert moments, emotional notes, and store specials from Sugar Cubes Hopes."
                    enableLights(true)
                    enableVibration(true)
                }
                manager.createNotificationChannel(cravingChannel)
            }
        }

        fun schedulePeriodicCheck(context: Context) {
            val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            val intent = Intent(context, UpdateCheckReceiver::class.java).apply {
                action = ACTION_CHECK_UPDATE
            }
            val pendingIntent = PendingIntent.getBroadcast(
                context,
                101,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val intervalMs = 15 * 60 * 1000L // 15 minutes
            val triggerAtMs = System.currentTimeMillis() + intervalMs

            try {
                alarmManager.setInexactRepeating(
                    AlarmManager.RTC_WAKEUP,
                    triggerAtMs,
                    intervalMs,
                    pendingIntent
                )
            } catch (_: Exception) {
                // Fallback if alarm cannot be set
            }
        }

        /**
         * Chains a 1-minute alarm on the Customer App to poll Owner Manual Specials quickly
         * even when the app is closed. (Note: Android Doze mode may throttle alarms when deeply idle.)
         */
        fun scheduleFastSpecialCheck(context: Context) {
            if (BuildConfig.FLAVOR == "owner") return
            val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            val intent = Intent(context, UpdateCheckReceiver::class.java).apply {
                action = ACTION_FAST_SPECIAL_CHECK
            }
            val pendingIntent = PendingIntent.getBroadcast(
                context,
                102,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val triggerAtMs = System.currentTimeMillis() + 60_000L // 1 minute
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    if (alarmManager.canScheduleExactAlarms()) {
                        alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent)
                    } else {
                        alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent)
                    }
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent)
                } else {
                    alarmManager.setExact(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent)
                }
            } catch (_: Exception) {
                try {
                    alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent)
                } catch (_: Exception) {}
            }
        }

        /**
         * Schedules daily repeating wakeups for Morning (10:00), Afternoon (15:00),
         * Evening (18:00), and Night (20:45) on the Customer App.
         */
        fun scheduleDailyCravingAlarms(context: Context) {
            if (BuildConfig.FLAVOR == "owner") return
            val prefs = context.getSharedPreferences("loyalty_app_prefs", Context.MODE_PRIVATE)
            if (!prefs.getBoolean("owner_daily_cravings_approved", false)) {
                cancelDailyCravingAlarms(context)
                return
            }
            val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return

            val slotSchedule = listOf(
                Triple("early_morning", 6, 30) to 205,
                Triple("morning", 10, 0) to 201,
                Triple("afternoon", 15, 0) to 202,
                Triple("evening", 18, 0) to 203,
                Triple("night", 20, 45) to 204
            )

            val now = Calendar.getInstance()
            for ((slotInfo, reqCode) in slotSchedule) {
                val (slotName, hour, minute) = slotInfo
                val cal = Calendar.getInstance().apply {
                    set(Calendar.HOUR_OF_DAY, hour)
                    set(Calendar.MINUTE, minute)
                    set(Calendar.SECOND, 0)
                    set(Calendar.MILLISECOND, 0)
                    if (before(now)) {
                        add(Calendar.DAY_OF_MONTH, 1)
                    }
                }

                val intent = Intent(context, UpdateCheckReceiver::class.java).apply {
                    action = ACTION_CRAVING_SLOT
                    putExtra(EXTRA_CRAVING_SLOT, slotName)
                }
                val pendingIntent = PendingIntent.getBroadcast(
                    context,
                    reqCode,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                try {
                    alarmManager.setInexactRepeating(
                        AlarmManager.RTC_WAKEUP,
                        cal.timeInMillis,
                        AlarmManager.INTERVAL_DAY,
                        pendingIntent
                    )
                } catch (_: Exception) {
                }
            }
        }

        fun cancelDailyCravingAlarms(context: Context) {
            val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            for (reqCode in 201..205) {
                val intent = Intent(context, UpdateCheckReceiver::class.java).apply {
                    action = ACTION_CRAVING_SLOT
                }
                val pendingIntent = PendingIntent.getBroadcast(
                    context,
                    reqCode,
                    intent,
                    PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
                )
                if (pendingIntent != null) {
                    alarmManager.cancel(pendingIntent)
                    pendingIntent.cancel()
                }
            }
        }

        fun showSystemNotification(
            context: Context,
            title: String,
            message: String,
            notificationId: Int = NOTIFICATION_ID_UPDATE,
            channelId: String = CHANNEL_ID
        ) {
            createNotificationChannel(context)
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

            val launchIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val pendingIntent = PendingIntent.getActivity(
                context,
                notificationId,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            val defaultSoundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            val iconRes = try {
                if (BuildConfig.FLAVOR == "owner") R.mipmap.ic_launcher_owner else R.mipmap.ic_launcher_customer
            } catch (_: Exception) {
                android.R.drawable.ic_dialog_info
            }

            val builder = NotificationCompat.Builder(context, channelId)
                .setSmallIcon(iconRes)
                .setContentTitle(title)
                .setContentText(message)
                .setStyle(NotificationCompat.BigTextStyle().bigText(message))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setDefaults(NotificationCompat.DEFAULT_ALL)
                .setSound(defaultSoundUri)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)

            manager.notify(notificationId, builder.build())
        }

        fun performBackgroundCheck(context: Context, forcedSlot: String? = null) {
            val prefs = context.getSharedPreferences("loyalty_app_prefs", Context.MODE_PRIVATE)

            // 1. Check version.json from GitHub Pages cloud (Flavor-aware: Owner vs Customer independent updates)
            var gitHubHasNewerApk = false
            val isOwnerApp = (BuildConfig.FLAVOR == "owner")
            try {
                val url = URL("https://sughan21.github.io/New-loyal-cards/data/version.json?_t=${System.currentTimeMillis()}")
                val conn = url.openConnection() as HttpURLConnection
                conn.connectTimeout = 8000
                conn.readTimeout = 8000
                conn.requestMethod = "GET"
                if (conn.responseCode == 200) {
                    val jsonStr = conn.inputStream.bufferedReader().use { it.readText() }
                    val json = JSONObject(jsonStr)
                    val remoteVer = if (isOwnerApp) {
                        json.optString("ownerVersion", json.optString("version", ""))
                    } else {
                        json.optString("customerVersion", json.optString("version", ""))
                    }
                    val remoteCode = if (isOwnerApp) {
                        json.optInt("ownerVersionCode", json.optInt("versionCode", 0))
                    } else {
                        json.optInt("customerVersionCode", json.optInt("versionCode", 0))
                    }

                    val currentCode = BuildConfig.VERSION_CODE
                    val currentVer = BuildConfig.VERSION_NAME

                    if (remoteCode > currentCode || (remoteVer.isNotEmpty() && remoteVer != currentVer && isSemverNewer(remoteVer, currentVer))) {
                        gitHubHasNewerApk = true
                        val lastNotified = prefs.getString("last_notified_ver", "")
                        if (lastNotified != remoteVer) {
                            val title = if (isOwnerApp) "⚡ Store Terminal Update Available" else "⚡ Sugar Cubes Loyalty Pass Update"
                            val body = if (isOwnerApp) {
                                "Owner Terminal v$remoteVer is ready to install! Tap to update."
                            } else {
                                "Version $remoteVer is ready to install! Tap to update and sync your stamps."
                            }
                            showSystemNotification(
                                context,
                                title,
                                body,
                                NOTIFICATION_ID_UPDATE,
                                CHANNEL_ID
                            )
                            prefs.edit().putString("last_notified_ver", remoteVer).apply()
                        }
                    }
                }
            } catch (_: Exception) {
                // Cloud check failed
            }

            // Owner terminal stops here (never runs customer cravings or customer update alerts)
            if (isOwnerApp) return

            // Customer-only craving & owner special notifications
            // Sync Owner's daily automated craving approval from Supabase (__APP_CONFIG_CRAVING_SETTINGS__)
            val ownerApprovedDaily = syncOwnerDailyCravingApproval(context, prefs)

            // Always allow explicit instant Store Owner specials pushed via Send Sweet Alert
            checkOwnerSpecialBroadcast(context, prefs)

            if (ownerApprovedDaily) {
                // 2. Refresh cloud craving pool once every 12 hours
                refreshCloudCravingPoolIfNeeded(prefs)

                // 3. Ensure alarms are scheduled & evaluate daily time-window emotional reminder
                scheduleDailyCravingAlarms(context)
                evaluateDailyCravingSlot(context, prefs, forcedSlot)
            } else {
                cancelDailyCravingAlarms(context)
            }

            // 5. Check Supabase for customer direct update alert if logged in
            val savedPhone = prefs.getString("saved_customer_phone", "")
            if (!savedPhone.isNullOrEmpty()) {
                try {
                    val supaUrl = URL("$SUPABASE_URL/rest/v1/customers?phone=eq.$savedPhone&select=history,stamps,name,last_stamp_date")
                    val conn = supaUrl.openConnection() as HttpURLConnection
                    conn.connectTimeout = 8000
                    conn.readTimeout = 8000
                    conn.requestMethod = "GET"
                    conn.setRequestProperty("apikey", SUPABASE_KEY)
                    conn.setRequestProperty("Authorization", "Bearer $SUPABASE_KEY")

                    if (conn.responseCode == 200) {
                        val resStr = conn.inputStream.bufferedReader().use { it.readText() }
                        val arr = JSONArray(resStr)
                        if (arr.length() > 0) {
                            val custObj = arr.getJSONObject(0)
                            // Sync cached stamps/name/lastStampDate silently for richer personalized notifications
                            updateCachedCustomerSnapshot(prefs, custObj)

                            val history = custObj.optJSONArray("history")
                            if (history != null && history.length() > 0) {
                                val latest = history.getJSONObject(0)
                                val type = latest.optString("type")
                                val note = latest.optString("note")
                                val dateStr = latest.optString("date")
                                if (type == "update_alert") {
                                    val targetVer = latest.optString("targetVersion", "").trim().removePrefix("v")
                                    val targetCode = latest.optInt("versionCode", 0)
                                    val isActuallyNewer = (targetCode > 0 && targetCode > BuildConfig.VERSION_CODE) ||
                                        (targetCode == 0 && targetVer.isNotEmpty() && isSemverNewer(targetVer, BuildConfig.VERSION_NAME.removePrefix("v")))
                                    val alertKey = "${targetVer}_${targetCode}_${dateStr}"
                                    val lastAlertKey = prefs.getString("last_notified_alert_key", "")
                                    if (gitHubHasNewerApk && isActuallyNewer && lastAlertKey != alertKey) {
                                        showSystemNotification(
                                            context,
                                            "⚡ App Update Notice from Store Owner",
                                            note.ifEmpty { "New version available! Tap to install the latest Loyalty Pass." },
                                            NOTIFICATION_ID_ALERT,
                                            CHANNEL_ID
                                        )
                                        prefs.edit().putString("last_notified_alert_key", alertKey).apply()
                                    }
                                }
                            }
                        }
                    }
                } catch (_: Exception) {
                    // Supabase check failed
                }
            }
        }

        private fun updateCachedCustomerSnapshot(prefs: android.content.SharedPreferences, remoteObj: JSONObject) {
            try {
                val raw = prefs.getString("saved_customer_profile", "")
                val profile = if (!raw.isNullOrEmpty()) JSONObject(raw) else JSONObject()
                val rName = remoteObj.optString("name", "")
                if (rName.isNotEmpty()) profile.put("name", rName)
                if (remoteObj.has("stamps")) profile.put("stamps", remoteObj.optInt("stamps", 0))
                val rLastDate = remoteObj.optString("last_stamp_date", "")
                if (rLastDate.isNotEmpty() && rLastDate != "null") profile.put("lastStampDate", rLastDate)
                prefs.edit().putString("saved_customer_profile", profile.toString()).apply()
            } catch (_: Exception) {
            }
        }

        private fun refreshCloudCravingPoolIfNeeded(prefs: android.content.SharedPreferences) {
            val lastFetch = prefs.getLong("last_cravings_fetch_ms", 0L)
            val twelveHoursMs = 12 * 60 * 60 * 1000L
            if (System.currentTimeMillis() - lastFetch < twelveHoursMs && !prefs.getString("cached_cravings_json", "").isNullOrEmpty()) {
                return
            }
            try {
                val url = URL("https://sughan21.github.io/New-loyal-cards/data/cravings.json?_t=${System.currentTimeMillis()}")
                val conn = url.openConnection() as HttpURLConnection
                conn.connectTimeout = 6000
                conn.readTimeout = 6000
                conn.requestMethod = "GET"
                if (conn.responseCode == 200) {
                    val body = conn.inputStream.bufferedReader().use { it.readText() }
                    val parsed = JSONObject(body)
                    if (parsed.has("slots")) {
                        prefs.edit()
                            .putString("cached_cravings_json", body)
                            .putLong("last_cravings_fetch_ms", System.currentTimeMillis())
                            .apply()
                    }
                }
            } catch (_: Exception) {
            }
        }

        private fun syncOwnerDailyCravingApproval(context: Context, prefs: android.content.SharedPreferences): Boolean {
            var approved = prefs.getBoolean("owner_daily_cravings_approved", false)
            try {
                val url = URL("$SUPABASE_URL/rest/v1/customers?phone=eq.__APP_CONFIG_CRAVING_SETTINGS__&select=name,history")
                val conn = url.openConnection() as HttpURLConnection
                conn.connectTimeout = 7000
                conn.readTimeout = 7000
                conn.requestMethod = "GET"
                conn.setRequestProperty("apikey", SUPABASE_KEY)
                conn.setRequestProperty("Authorization", "Bearer $SUPABASE_KEY")

                if (conn.responseCode == 200) {
                    val resStr = conn.inputStream.bufferedReader().use { it.readText() }
                    val arr = JSONArray(resStr)
                    if (arr.length() > 0) {
                        val row = arr.getJSONObject(0)
                        val history = row.optJSONArray("history")
                        val item = if (history != null && history.length() > 0) history.getJSONObject(0) else null
                        approved = item?.optBoolean("dailyAutomatedEnabled", row.optString("name", "") == "APPROVED")
                            ?: (row.optString("name", "") == "APPROVED")
                    } else {
                        approved = false
                    }
                    prefs.edit().putBoolean("owner_daily_cravings_approved", approved).apply()
                }
            } catch (_: Exception) {
            }
            return approved
        }

        private fun checkOwnerSpecialBroadcast(context: Context, prefs: android.content.SharedPreferences) {
            try {
                val url = URL("$SUPABASE_URL/rest/v1/customers?phone=eq.__APP_CONFIG_CRAVING__&select=name,history,last_updated")
                val conn = url.openConnection() as HttpURLConnection
                conn.connectTimeout = 7000
                conn.readTimeout = 7000
                conn.requestMethod = "GET"
                conn.setRequestProperty("apikey", SUPABASE_KEY)
                conn.setRequestProperty("Authorization", "Bearer $SUPABASE_KEY")

                if (conn.responseCode == 200) {
                    val resStr = conn.inputStream.bufferedReader().use { it.readText() }
                    val arr = JSONArray(resStr)
                    if (arr.length() > 0) {
                        val row = arr.getJSONObject(0)
                        val updatedTs = row.optLong("last_updated", 0L)
                        val lastSeenTs = prefs.getLong("last_owner_craving_ts", 0L)
                        val eighteenHoursMs = 18 * 60 * 60 * 1000L
                        val isFresh = updatedTs > 0L && (System.currentTimeMillis() - updatedTs) <= eighteenHoursMs

                        if (isFresh && updatedTs > lastSeenTs) {
                            val history = row.optJSONArray("history")
                            val payload = if (history != null && history.length() > 0) history.getJSONObject(0) else null
                            val rawTitle = payload?.optString("title", "")?.takeIf { it.isNotEmpty() }
                                ?: "💛 A Sweet Note from Sugar Cubes Hopes"
                            val rawMsg = payload?.optString("message", "")?.takeIf { it.isNotEmpty() }
                                ?: row.optString("name", "")

                            if (rawMsg.isNotEmpty()) {
                                val (custName, _, progressHint) = readCustomerPersonalization(prefs)
                                val title = applyPersonalization(rawTitle, custName, progressHint)
                                val body = applyPersonalization(rawMsg, custName, progressHint)
                                showSystemNotification(
                                    context,
                                    title,
                                    body,
                                    NOTIFICATION_ID_CRAVING_SPECIAL,
                                    CHANNEL_CRAVING_ID
                                )
                                prefs.edit().putLong("last_owner_craving_ts", updatedTs).apply()
                            }
                        }
                    }
                }
            } catch (_: Exception) {
            }
        }

        fun sendPreviewCravingNotification(context: Context) {
            val prefs = context.getSharedPreferences("loyalty_app_prefs", Context.MODE_PRIVATE)
            val hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
            val slot = when {
                hour < 9 -> "early_morning"
                hour < 12 -> "morning"
                hour < 17 -> "afternoon"
                hour < 20 -> "evening"
                else -> "night"
            }
            dispatchUniqueCravingForSlot(context, prefs, slot, forceSend = true)
        }

        private fun evaluateDailyCravingSlot(
            context: Context,
            prefs: android.content.SharedPreferences,
            forcedSlot: String? = null
        ) {
            val cal = Calendar.getInstance()
            val hour = cal.get(Calendar.HOUR_OF_DAY)
            val minute = cal.get(Calendar.MINUTE)
            val totalMins = hour * 60 + minute

            // Determine active time slot window:
            // Morning:   10:00 (600)  - 11:59 (719)
            // Afternoon: 14:45 (885)  - 16:30 (990)
            // Evening:   17:45 (1065) - 19:30 (1170)
            // Night:     20:30 (1230) - 22:00 (1320)
            val slot = when {
                forcedSlot != null && isValidWindowForSlot(forcedSlot, totalMins) -> forcedSlot
                totalMins in 300..539 -> "early_morning"
                totalMins in 600..719 -> "morning"
                totalMins in 885..990 -> "afternoon"
                totalMins in 1065..1170 -> "evening"
                totalMins in 1230..1320 -> "night"
                else -> null
            } ?: return

            dispatchUniqueCravingForSlot(context, prefs, slot, forceSend = false)
        }

        private fun isValidWindowForSlot(slot: String, totalMins: Int): Boolean {
            return when (slot) {
                "early_morning" -> totalMins in 285..555
                "morning" -> totalMins in 585..735
                "afternoon" -> totalMins in 870..1005
                "evening" -> totalMins in 1050..1185
                "night" -> totalMins in 1215..1335
                else -> false
            }
        }

        private fun dispatchUniqueCravingForSlot(
            context: Context,
            prefs: android.content.SharedPreferences,
            slot: String,
            forceSend: Boolean
        ) {
            val todayStr = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

            if (!forceSend) {
                // Fire at most once per slot per day
                val lastSentDate = prefs.getString("last_craving_sent_$slot", "")
                if (lastSentDate == todayStr) return

                // Prevent duplicate bursts if another slot just fired within 90 minutes
                val lastAnyMs = prefs.getLong("last_any_craving_ms", 0L)
                if (System.currentTimeMillis() - lastAnyMs < 90 * 60 * 1000L) return
            }

            val (custName, lastStampDate, progressHint) = readCustomerPersonalization(prefs)

            // If customer already visited & got a stamp today, don't nudge them again today
            if (!forceSend && lastStampDate == todayStr) {
                prefs.edit().putString("last_craving_sent_$slot", todayStr).apply()
                return
            }

            val (titles, messages) = getPoolForSlot(prefs, slot)
            if (messages.isEmpty()) return

            // True No-Repeat Shuffle Queue: cycles through ALL messages/titles in slot before any repeat
            val lastMsgIdx = prefs.getInt("last_craving_msg_idx_$slot", -1)
            val nextMsgIdx = pickShuffledNoRepeatIndex(prefs, "used_craving_msgs_$slot", messages.size, lastMsgIdx)

            val lastTitleIdx = prefs.getInt("last_craving_title_idx_$slot", -1)
            val nextTitleIdx = pickShuffledNoRepeatIndex(prefs, "used_craving_titles_$slot", titles.size, lastTitleIdx)

            val rawTitle = titles[nextTitleIdx]
            val rawMessage = messages[nextMsgIdx]

            val finalTitle = applyPersonalization(rawTitle, custName, progressHint)
            val finalMessage = applyPersonalization(rawMessage, custName, progressHint)

            showSystemNotification(
                context,
                finalTitle,
                finalMessage,
                NOTIFICATION_ID_CRAVING,
                CHANNEL_CRAVING_ID
            )

            prefs.edit()
                .putInt("last_craving_msg_idx_$slot", nextMsgIdx)
                .putInt("last_craving_title_idx_$slot", nextTitleIdx)
                .putString("last_craving_sent_$slot", todayStr)
                .putLong("last_any_craving_ms", System.currentTimeMillis())
                .apply()
        }

        private fun pickShuffledNoRepeatIndex(
            prefs: android.content.SharedPreferences,
            usedKey: String,
            size: Int,
            lastIdx: Int
        ): Int {
            if (size <= 1) return 0
            val raw = prefs.getString(usedKey, "") ?: ""
            val usedSet = raw.split(",")
                .mapNotNull { it.trim().toIntOrNull() }
                .filter { it in 0 until size }
                .toMutableSet()

            var remaining = (0 until size).filter { it !in usedSet }
            if (remaining.isEmpty()) {
                // Full cycle completed! Reset pool while avoiding immediate back-to-back repeat
                usedSet.clear()
                remaining = (0 until size).filter { it != lastIdx }
                if (remaining.isEmpty()) remaining = (0 until size).toList()
            }

            val chosen = remaining.random()
            usedSet.add(chosen)
            prefs.edit().putString(usedKey, usedSet.joinToString(",")).apply()
            return chosen
        }

        private fun readCustomerPersonalization(prefs: android.content.SharedPreferences): Triple<String, String, String> {
            var name = "friend"
            var stamps = 0
            var lastStampDate = ""
            try {
                val raw = prefs.getString("saved_customer_profile", "")
                if (!raw.isNullOrEmpty()) {
                    val obj = JSONObject(raw)
                    val fullName = obj.optString("name", "").trim()
                    if (fullName.isNotEmpty() && !fullName.equals("Valued Customer", ignoreCase = true)) {
                        name = fullName.split(" ").firstOrNull()?.takeIf { it.isNotEmpty() } ?: fullName
                    }
                    stamps = obj.optInt("stamps", 0)
                    lastStampDate = obj.optString("lastStampDate", obj.optString("last_stamp_date", ""))
                }
            } catch (_: Exception) {
            }

            val progressHint = when {
                stamps >= 11 -> "🎁 Your FREE GIFT Voucher is unlocked & waiting for you!"
                stamps == 10 -> "🎁 Just 1 MORE TICK to unlock your FREE GIFT!"
                stamps == 7 -> "⚡ You are JUST 1 TICK away from 50% OFF!"
                stamps == 4 -> "🔥 You are JUST 1 TICK away from 20% OFF!"
                stamps == 8 -> "⚡ Your 50% OFF milestone is ready to enjoy!"
                stamps == 5 -> "🏷️ Your 20% OFF reward is unlocked!"
                stamps > 0 -> "Collect Tick #${stamps + 1} of 11 on your visit!"
                else -> "Start collecting your 11-tick VIP rewards today!"
            }

            return Triple(name, lastStampDate, progressHint)
        }

        private fun applyPersonalization(template: String, name: String, progressHint: String): String {
            return template
                .replace("{name}", name)
                .replace("{progress}", progressHint)
                .replace("  ", " ")
                .trim()
        }

        private fun getPoolForSlot(prefs: android.content.SharedPreferences, slot: String): Pair<List<String>, List<String>> {
            // Try cloud-cached JSON first so updates from data/cravings.json take effect automatically
            try {
                val cached = prefs.getString("cached_cravings_json", "")
                if (!cached.isNullOrEmpty()) {
                    val root = JSONObject(cached)
                    val slotsObj = root.optJSONObject("slots")
                    val slotObj = slotsObj?.optJSONObject(slot)
                    if (slotObj != null) {
                        val tArr = slotObj.optJSONArray("titles")
                        val mArr = slotObj.optJSONArray("messages")
                        val titles = mutableListOf<String>()
                        val msgs = mutableListOf<String>()
                        if (tArr != null) {
                            for (i in 0 until tArr.length()) {
                                tArr.optString(i)?.takeIf { it.isNotEmpty() }?.let { titles.add(it) }
                            }
                        }
                        if (mArr != null) {
                            for (i in 0 until mArr.length()) {
                                mArr.optString(i)?.takeIf { it.isNotEmpty() }?.let { msgs.add(it) }
                            }
                        }
                        if (titles.isNotEmpty() && msgs.isNotEmpty()) {
                            return titles to msgs
                        }
                    }
                }
            } catch (_: Exception) {
            }

            return getBuiltInFallbackPool(slot)
        }

        private fun getBuiltInFallbackPool(slot: String): Pair<List<String>, List<String>> {
            return when (slot) {
                "early_morning" -> listOf(
                    "🌅 Early Morning Magic, {name}!",
                    "☕ Rise & Shine, {name}!",
                    "🥐 Fresh Day, Fresh Cravings!",
                    "✨ Good Morning Early Bird, {name}"
                ) to listOf(
                    "Starting early today, {name}? A warm Hot Chocolate or Tres Leches is waiting for you later at Sugar Cubes Hopes! ({progress})",
                    "Good morning {name}! Hope your day starts super smooth — treat yourself to something sweet today! ({progress})",
                    "Rise & shine {name}! You're doing great. Swing by Sugar Cubes Hopes whenever you need a sweet lift! ({progress})"
                )
                "morning" -> listOf(
                    "☀️ Good Morning, {name}!",
                    "💛 A Sweet Start for You, {name}",
                    "🌸 You Deserve a Bright Day",
                    "🧁 Morning Smile from Sugar Cubes Hopes",
                    "✨ Make Today Your Sweetest Day"
                ) to listOf(
                    "Good morning! No matter how busy today gets, don't forget to smile. Make today the best day by adding something sweet with Sugar Cubes Hopes! {progress}",
                    "Every beautiful morning deserves a little sweetness ahead. Whenever you need a reason to smile today, we're waiting for you at Sugar Cubes Hopes! {progress}",
                    "Sending warm morning energy, {name}! Work hard, shine bright, and gift yourself a sweet reward at Sugar Cubes Hopes today. {progress}",
                    "Life feels lighter when there's something sweet to look forward to. Drop by Sugar Cubes Hopes today and brighten your day! {progress}",
                    "A fresh day, a fresh start! Take a moment for yourself today — your favorite dessert at Sugar Cubes Hopes is waiting with love. {progress}",
                    "Don't let stress steal your smile today. Remember, pure happiness is just one sweet bite away at Sugar Cubes Hopes! {progress}",
                    "You work so hard every single day, {name}. Promise yourself one small sweet treat just for your happiness today! {progress}"
                )

                "afternoon" -> listOf(
                    "🍰 Need a Little Afternoon Hug, {name}?",
                    "🍨 Pause & Treat Yourself",
                    "💛 Midday Sweet Escape",
                    "✨ Recharge Your Heart Today",
                    "😋 Afternoon Craving Calling?"
                ) to listOf(
                    "Half the day is done — take a deep breath, {name}! You deserve a gentle pause and something sweet at Sugar Cubes Hopes right now. {progress}",
                    "Feeling drained after lunch? Let a fresh, comforting dessert at Sugar Cubes Hopes bring your smile and energy right back! {progress}",
                    "Sometimes all a tiring afternoon needs is one spoonful of pure joy. Fresh desserts are waiting for you at Sugar Cubes Hopes! {progress}",
                    "You've been giving your best today, {name}. Reward your hard work with an afternoon treat made with love at Sugar Cubes Hopes! {progress}",
                    "Don't wait for a special day to celebrate yourself — today is already worth a sweet bite at Sugar Cubes Hopes. {progress}",
                    "One small dessert break can turn an ordinary afternoon into the happiest part of your day. Come visit Sugar Cubes Hopes! {progress}",
                    "One sweet bite can change your whole mood, {name}. Come recharge your heart at Sugar Cubes Hopes this afternoon! {progress}"
                )

                "evening" -> listOf(
                    "🌆 You Made It Through the Day!",
                    "☕ Evening Comfort Awaits, {name}",
                    "💖 Celebrate Today With Sweetness",
                    "🧁 Golden Hour Sweet Treat",
                    "✨ Unwind at Sugar Cubes Hopes"
                ) to listOf(
                    "You made it through another busy day, {name}! Come unwind and let Sugar Cubes Hopes turn your evening into pure comfort. {progress}",
                    "The best conversations happen over desserts. Call someone you love and meet at Sugar Cubes Hopes this evening! {progress}",
                    "Long day at work or classes? Leave all the tiredness behind and treat your soul to something warm and sweet with us. {progress}",
                    "Whether today was amazing or tough, a sweet bite at Sugar Cubes Hopes makes every evening feel warmer and kinder. {progress}",
                    "You gave your best today, {name} — now let us take care of you with something delicious at Sugar Cubes Hopes! {progress}",
                    "Evening cravings are your heart's way of saying 'you deserve joy.' Listen to it and drop by Sugar Cubes Hopes! {progress}",
                    "Make tonight feel special, {name}! Bring your family or friends to Sugar Cubes Hopes for a cheerful evening treat. {progress}"
                )

                else -> listOf(
                    "🌙 Sweet Dreams Start Here, {name}",
                    "🍫 One Last Sweet Smile Tonight",
                    "🌟 End Tonight Happily",
                    "🍨 Late-Night Comfort Craving",
                    "💛 Before You Sleep Tonight..."
                ) to listOf(
                    "Every good day deserves a sweet goodbye. Before the night ends, treat yourself to one last smile at Sugar Cubes Hopes! {progress}",
                    "Dinner always feels a little incomplete without something sweet, doesn't it? Sneak in a dessert at Sugar Cubes Hopes before closing! {progress}",
                    "Sleep happier tonight with a warm heart and a sweet memory from Sugar Cubes Hopes. We're still waiting for you! {progress}",
                    "Still thinking about something sweet tonight, {name}? Take this as your sign — grab your favorite dessert before bedtime! {progress}",
                    "A dessert at night isn't just food — it's peaceful comfort after everything you did today. Drop by Sugar Cubes Hopes tonight! {progress}",
                    "End today feeling grateful and happy, {name}. A sweet treat at Sugar Cubes Hopes is waiting for your VIP pass! {progress}",
                    "You deserve to finish today feeling cared for and cheerful. Stop by Sugar Cubes Hopes for one sweet final treat tonight! {progress}"
                )
            }
        }

        private fun isSemverNewer(remote: String, local: String): Boolean {
            return try {
                val rParts = remote.split(".").map { it.toIntOrNull() ?: 0 }
                val lParts = local.split(".").map { it.toIntOrNull() ?: 0 }
                for (i in 0 until maxOf(rParts.size, lParts.size)) {
                    val r = rParts.getOrElse(i) { 0 }
                    val l = lParts.getOrElse(i) { 0 }
                    if (r > l) return true
                    if (r < l) return false
                }
                false
            } catch (_: Exception) {
                false
            }
        }
    }
}
