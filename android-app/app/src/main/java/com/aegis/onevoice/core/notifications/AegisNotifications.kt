package com.aegis.onevoice.core.notifications

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.aegis.onevoice.MainActivity
import com.aegis.onevoice.core.compliance.ComplianceEngine
import com.aegis.onevoice.core.offline.OfflineSyncStore
import com.aegis.onevoice.core.security.SecureStorage
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import java.util.concurrent.TimeUnit

object AegisNotificationHelper {
    const val CHANNEL_HIGH_RISK = "aegis_high_risk"
    const val CHANNEL_DEADLINES = "aegis_deadlines"
    const val CHANNEL_REGULATORY = "aegis_regulatory"

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_HIGH_RISK, "High-Risk Alerts & Approvals", NotificationManager.IMPORTANCE_HIGH)
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_DEADLINES, "Compliance Deadlines", NotificationManager.IMPORTANCE_DEFAULT)
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_REGULATORY, "Regulatory Updates", NotificationManager.IMPORTANCE_DEFAULT)
        )
    }

    fun showNotification(
        context: Context,
        id: Int,
        channelId: String,
        title: String,
        body: String,
        targetModule: String? = null,
    ) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, android.Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        ensureChannels(context)
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            targetModule?.let { putExtra("target_module", it) }
        }
        val pi = PendingIntent.getActivity(
            context, id, intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notification = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(
                if (channelId == CHANNEL_HIGH_RISK) NotificationCompat.PRIORITY_HIGH
                else NotificationCompat.PRIORITY_DEFAULT
            )
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build()

        runCatching { NotificationManagerCompat.from(context).notify(id, notification) }
    }

    fun schedulePeriodicDeadlineChecks(context: Context) {
        val work = PeriodicWorkRequestBuilder<DeadlineAlertWorker>(6, TimeUnit.HOURS).build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(
            "aegis_deadline_alert_worker",
            ExistingPeriodicWorkPolicy.KEEP,
            work
        )
    }
}

/**
 * Receives push notifications when Firebase Cloud Messaging is configured with google-services.json
 * and a server-side FCM dispatcher is added in the backend.
 */
class AegisFirebaseMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        super.onNewToken(token)
        SecureStorage(applicationContext).saveFcmToken(token)
        // NOTE: Backend endpoint /api/notifications/register-token does not exist yet in server.ts.
        // Once added, forward `token` securely with Bearer Firebase ID token.
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val title = message.notification?.title ?: message.data["title"] ?: "AEGIS Compliance Alert"
        val body = message.notification?.body ?: message.data["body"] ?: "Open AEGIS to review."
        val target = message.data["module"]
        val channel = when (message.data["category"]) {
            "deadline", "overdue" -> AegisNotificationHelper.CHANNEL_DEADLINES
            "regulatory" -> AegisNotificationHelper.CHANNEL_REGULATORY
            else -> AegisNotificationHelper.CHANNEL_HIGH_RISK
        }
        AegisNotificationHelper.showNotification(
            applicationContext,
            title.hashCode(),
            channel,
            title,
            body,
            target
        )
    }
}

/**
 * Periodic local WorkManager worker evaluating cached deadlines, overdue items, and high-risk alerts
 * so Android notifications work reliably even before a server FCM push dispatcher is deployed.
 */
class DeadlineAlertWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {
    override suspend fun doWork(): Result {
        val storage = SecureStorage(applicationContext)
        val snapshot = OfflineSyncStore(storage).loadSnapshot() ?: return Result.success()
        val alerts = ComplianceEngine.generateNotifications(
            cases = snapshot.cases,
            deadlines = snapshot.deadlines,
            updates = snapshot.regulatoryUpdates,
        )
        val urgent = alerts.filter { it.severity == "high" }.take(3)
        urgent.forEachIndexed { idx, alert ->
            val channel = if (alert.category == "overdue" || alert.category == "upcoming") {
                AegisNotificationHelper.CHANNEL_DEADLINES
            } else {
                AegisNotificationHelper.CHANNEL_HIGH_RISK
            }
            AegisNotificationHelper.showNotification(
                applicationContext,
                4000 + idx,
                channel,
                alert.title,
                alert.message,
                alert.targetModule
            )
        }
        return Result.success()
    }
}
