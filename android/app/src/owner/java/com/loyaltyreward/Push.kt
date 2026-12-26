package com.loyaltyreward

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import androidx.core.app.NotificationCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/** New-order notifications for the shop phone, delivered by Firebase Cloud Messaging. */
object Push {
    const val CHANNEL = "new_orders"

    private fun configured() = BuildConfig.FCM_APP_ID.isNotEmpty()

    fun start(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(CHANNEL, "New orders", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Sounds when a customer places an order"
            enableVibration(true)
            setSound(
                RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT).build()
            )
            lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
        }
        manager.createNotificationChannel(channel)

        if (!configured() || FirebaseApp.getApps(context).isNotEmpty()) return
        FirebaseApp.initializeApp(
            context,
            FirebaseOptions.Builder()
                .setProjectId(BuildConfig.FCM_PROJECT_ID)
                .setApplicationId(BuildConfig.FCM_APP_ID)
                .setApiKey(BuildConfig.FCM_API_KEY)
                .setGcmSenderId(BuildConfig.FCM_SENDER_ID)
                .build()
        )
    }

    private fun prefs(c: Context) = c.getSharedPreferences("push", Context.MODE_PRIVATE)

    fun token(context: Context): String = prefs(context).getString("token", "") ?: ""

    fun save(context: Context, token: String) {
        prefs(context).edit().putString("token", token).apply()
    }

    fun refresh(context: Context) {
        if (!configured()) return
        val app = context.applicationContext
        FirebaseMessaging.getInstance().token.addOnSuccessListener { save(app, it) }
    }
}

/** Also runs when a message wakes a closed app, so Firebase is ready for it. */
class OwnerApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Push.start(this)
    }
}

/**
 * The server sends a "notification" message, which Android shows by itself while the app is
 * closed. This only has to show it while the app is on screen.
 */
class OrderMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) = Push.save(this, token)

    override fun onMessageReceived(message: RemoteMessage) {
        val note = message.notification ?: return
        val open = PendingIntent.getActivity(
            this, 1,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra("screen", "orders"),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        getSystemService(NotificationManager::class.java).notify(
            message.messageId.hashCode(),
            NotificationCompat.Builder(this, Push.CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_order)
                .setContentTitle(note.title)
                .setContentText(note.body)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(open)
                .setAutoCancel(true)
                .build()
        )
    }
}
