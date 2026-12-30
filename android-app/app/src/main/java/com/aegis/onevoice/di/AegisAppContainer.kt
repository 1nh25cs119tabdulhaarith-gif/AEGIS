package com.aegis.onevoice.di

import android.content.Context
import com.aegis.onevoice.core.network.AegisNetworkFactory
import com.aegis.onevoice.core.offline.OfflineSyncStore
import com.aegis.onevoice.core.security.SecureStorage
import com.aegis.onevoice.core.voice.AndroidVoiceManager
import com.aegis.onevoice.data.AegisRepository
import com.aegis.onevoice.data.AuthRepository
import com.aegis.onevoice.data.FirebaseBootstrap

/**
 * Clean constructor-based dependency container (zero KAPT/KSP overhead).
 */
class AegisAppContainer(context: Context) {
    private val appContext = context.applicationContext

    init {
        FirebaseBootstrap.init(appContext)
    }

    val secureStorage: SecureStorage by lazy { SecureStorage(appContext) }
    val offlineSyncStore: OfflineSyncStore by lazy { OfflineSyncStore(secureStorage) }
    private val okHttpClient by lazy { AegisNetworkFactory.createOkHttpClient(secureStorage) }

    val authRepository: AuthRepository by lazy { AuthRepository(secureStorage) }
    val aegisRepository: AegisRepository by lazy {
        AegisRepository(secureStorage, offlineSyncStore, okHttpClient)
    }
    val voiceManager: AndroidVoiceManager by lazy { AndroidVoiceManager(appContext) }
}
