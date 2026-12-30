package com.aegis.onevoice

import android.app.Application
import com.aegis.onevoice.core.notifications.AegisNotificationHelper
import com.aegis.onevoice.di.AegisAppContainer

class AegisApplication : Application() {
    lateinit var container: AegisAppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AegisAppContainer(this)
        AegisNotificationHelper.ensureChannels(this)
        AegisNotificationHelper.schedulePeriodicDeadlineChecks(this)
    }

    override fun onTerminate() {
        super.onTerminate()
        container.voiceManager.release()
    }
}
