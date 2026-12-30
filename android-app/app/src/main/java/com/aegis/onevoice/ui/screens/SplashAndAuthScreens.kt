package com.aegis.onevoice.ui.screens

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Security
import androidx.compose.material.icons.filled.VerifiedUser
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import com.aegis.onevoice.BuildConfig
import com.aegis.onevoice.ui.theme.AegisColors
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
fun SplashScreen(onFinished: () -> Unit) {
    var visible by remember { mutableStateOf(false) }
    val alpha by animateFloatAsState(if (visible) 1f else 0f, tween(650), label = "splash")

    LaunchedEffect(Unit) {
        visible = true
        delay(1000)
        onFinished()
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    colors = listOf(AegisColors.Obsidian, AegisColors.DeepNavy, AegisColors.Obsidian)
                )
            ),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier.alpha(alpha),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(
                modifier = Modifier
                    .size(72.dp)
                    .background(
                        Brush.linearGradient(listOf(AegisColors.ElectricBlue, AegisColors.Crimson)),
                        shape = RoundedCornerShape(20.dp)
                    ),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.Default.Security,
                    contentDescription = "AEGIS logo",
                    tint = Color.White,
                    modifier = Modifier.size(38.dp),
                )
            }
            Spacer(Modifier.height(20.dp))
            Text(
                text = "AEGIS",
                fontSize = 34.sp,
                fontWeight = FontWeight.ExtraBold,
                letterSpacing = 6.sp,
                color = AegisColors.TextPrimary,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                text = "REGULATORY INTELLIGENCE OS",
                fontSize = 11.sp,
                fontFamily = FontFamily.Monospace,
                letterSpacing = 2.sp,
                color = AegisColors.ElectricBlueLight,
            )
        }
    }
}

@Composable
fun LoginScreen(
    firebaseReady: Boolean,
    backendStatus: String,
    onGoogleIdToken: (String) -> Unit,
    onEnterPreview: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var signingIn by remember { mutableStateOf(false) }
    var authError by remember { mutableStateOf<String?>(null) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(listOf(AegisColors.Obsidian, AegisColors.DeepNavy))
            )
            .padding(24.dp),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .align(Alignment.Center),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(64.dp)
                    .background(
                        Brush.linearGradient(listOf(AegisColors.ElectricBlue, AegisColors.Crimson)),
                        shape = RoundedCornerShape(18.dp)
                    ),
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Default.VerifiedUser, null, tint = Color.White, modifier = Modifier.size(32.dp))
            }

            Text(
                text = "AEGIS OneVoice",
                style = MaterialTheme.typography.headlineLarge,
                textAlign = TextAlign.Center,
            )
            Text(
                text = "Independent native Android OS connected to your existing AEGIS backend, all 12 modules, and shared Firestore database.",
                style = MaterialTheme.typography.bodySmall,
                textAlign = TextAlign.Center,
            )

            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
                color = AegisColors.CardSurface,
                border = BorderStroke(1.dp, AegisColors.Border),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        text = "SHARED SYSTEM STATUS",
                        style = MaterialTheme.typography.labelMedium,
                        color = AegisColors.ElectricBlueLight,
                    )
                    Text(
                        text = "Firebase Auth/DB: ${if (firebaseReady) "Configured (silent-pottery-ttpdm)" else "Awaiting google-services.json"}",
                        fontSize = 12.sp,
                        color = if (firebaseReady) AegisColors.Emerald else AegisColors.Amber,
                    )
                    Text(
                        text = "Backend API: $backendStatus",
                        fontSize = 12.sp,
                        color = AegisColors.TextSecondary,
                    )
                }
            }

            if (!authError.isNullOrBlank()) {
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                    color = AegisColors.Crimson.copy(alpha = 0.14f),
                    border = BorderStroke(1.dp, AegisColors.Crimson.copy(alpha = 0.5f)),
                ) {
                    Text(
                        text = authError.orEmpty(),
                        modifier = Modifier.padding(12.dp),
                        fontSize = 12.sp,
                        color = Color(0xFFFDA4AF),
                    )
                }
            }

            Button(
                onClick = {
                    authError = null
                    if (!firebaseReady) {
                        authError = "Add google-services.json to android-app/app/ (from Firebase Console → silent-pottery-ttpdm) to enable Google Sign-In."
                        return@Button
                    }
                    signingIn = true
                    scope.launch {
                        runCatching {
                            val cm = CredentialManager.create(context)
                            val option = GetGoogleIdOption.Builder()
                                .setFilterByAuthorizedAccounts(false)
                                .setServerClientId(BuildConfig.GOOGLE_WEB_CLIENT_ID)
                                .build()
                            val req = GetCredentialRequest.Builder()
                                .addCredentialOption(option)
                                .build()
                            val res = cm.getCredential(context, req)
                            val cred = GoogleIdTokenCredential.createFrom(res.credential.data)
                            onGoogleIdToken(cred.idToken)
                        }.onFailure { err ->
                            authError = err.message ?: "Google Sign-In was cancelled or failed."
                        }
                        signingIn = false
                    }
                },
                enabled = !signingIn,
                modifier = Modifier.fillMaxWidth().height(52.dp),
                shape = RoundedCornerShape(14.dp),
                colors = ButtonDefaults.buttonColors(containerColor = AegisColors.ElectricBlue),
            ) {
                if (signingIn) {
                    CircularProgressIndicator(modifier = Modifier.size(18.dp), color = Color.White, strokeWidth = 2.dp)
                    Spacer(Modifier.width(10.dp))
                }
                Text("Continue with Google", fontWeight = FontWeight.SemiBold)
            }

            OutlinedButton(
                onClick = onEnterPreview,
                modifier = Modifier.fillMaxWidth().height(48.dp),
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(1.dp, AegisColors.Border),
            ) {
                Text("Explore Offline / Demo Preview", color = AegisColors.TextPrimary)
            }

            Text(
                text = "Registration uses your verified Google account (matching AEGIS security rules). Zero Gemini API keys are stored in this app.",
                fontSize = 11.sp,
                color = AegisColors.TextMuted,
                textAlign = TextAlign.Center,
            )
        }
    }
}
