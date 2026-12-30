package com.aegis.onevoice.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.UploadFile
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.aegis.onevoice.ui.AegisUiState
import com.aegis.onevoice.ui.components.AegisCard
import com.aegis.onevoice.ui.components.StatusPill
import com.aegis.onevoice.ui.theme.AegisColors
import java.io.File

@Composable
fun VaultAndDocumentsScreen(
    state: AegisUiState,
    onPickDocument: (Uri) -> Unit,
    onCreateCameraUri: () -> Pair<Uri, File>,
    onOpenVeritas: () -> Unit,
) {
    val context = LocalContext.current
    var pendingCameraUri by remember { mutableStateOf<Uri?>(null) }

    val docPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument(),
        onResult = { uri -> if (uri != null) onPickDocument(uri) }
    )

    val cameraLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.TakePicture(),
        onResult = { success ->
            val uri = pendingCameraUri
            if (success && uri != null) onPickDocument(uri)
        }
    )

    val camPermLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
        onResult = { granted ->
            if (granted) {
                val (uri, _) = onCreateCameraUri()
                pendingCameraUri = uri
                cameraLauncher.launch(uri)
            }
        }
    )

    fun launchCamera() {
        val granted = ContextCompat.checkSelfPermission(
            context, Manifest.permission.CAMERA
        ) == PackageManager.PERMISSION_GRANTED
        if (granted) {
            val (uri, _) = onCreateCameraUri()
            pendingCameraUri = uri
            cameraLauncher.launch(uri)
        } else {
            camPermLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item {
            Text("VAULT Document Intelligence", style = MaterialTheme.typography.headlineMedium)
            Text(
                "Upload PDFs or capture scans with SHA-256 verification and AI extraction.",
                style = MaterialTheme.typography.bodySmall,
            )
        }

        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Button(
                    onClick = { docPicker.launch(arrayOf("application/pdf", "image/*", "text/plain")) },
                    enabled = !state.docBusy,
                    modifier = Modifier.weight(1f),
                    colors = ButtonDefaults.buttonColors(containerColor = AegisColors.ElectricBlue),
                ) {
                    Icon(Icons.Default.UploadFile, null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Upload PDF")
                }
                OutlinedButton(
                    onClick = ::launchCamera,
                    enabled = !state.docBusy,
                    modifier = Modifier.weight(1f),
                ) {
                    Icon(Icons.Default.CameraAlt, null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Scan Camera")
                }
            }
        }

        if (state.docBusy) {
            item {
                AegisCard {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                        Text("Computing SHA-256 & extracting compliance metadata...")
                    }
                }
            }
        }

        state.lastDocExtraction?.let { ext ->
            item {
                AegisCard(borderColor = AegisColors.Emerald.copy(alpha = 0.5f)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        StatusPill("EXTRACTED (${ext.extractionMethod})", AegisColors.Emerald)
                        if (ext.cached) StatusPill("CACHED", AegisColors.ElectricBlueLight)
                    }
                    Spacer(Modifier.height(8.dp))
                    Text(state.lastDocFileName ?: "Uploaded Document", style = MaterialTheme.typography.titleMedium)
                    Text("SHA-256: ${state.lastDocSha256?.take(32)}…", fontSize = 10.sp, fontFamily = FontFamily.Monospace, color = AegisColors.TextMuted)
                    Spacer(Modifier.height(8.dp))
                    Text("Entity: ${ext.entityName.ifBlank { "Missing" }}", style = MaterialTheme.typography.bodySmall)
                    Text("Location: ${ext.detectedLocation.ifBlank { "Missing" }}", style = MaterialTheme.typography.bodySmall)
                    Text("Expiry Date: ${ext.expiryDate.ifBlank { "Missing / not stated" }}", style = MaterialTheme.typography.bodySmall)
                    if (ext.missingFields.isNotEmpty()) {
                        Spacer(Modifier.height(6.dp))
                        Text(
                            "Missing fields: ${ext.missingFields.joinToString(", ")}",
                            fontSize = 11.sp,
                            color = AegisColors.Amber,
                        )
                    }
                    if (ext.summaryExcerpt.isNotBlank()) {
                        Spacer(Modifier.height(6.dp))
                        Text(ext.summaryExcerpt, style = MaterialTheme.typography.bodySmall)
                    }
                    Spacer(Modifier.height(8.dp))
                    OutlinedButton(onClick = onOpenVeritas) {
                        Text("Review Contradictions in VERITAS")
                    }
                }
            }
        }

        item { Text("SYNCED DOCUMENT HISTORY (${state.snapshot.documents.size})", style = MaterialTheme.typography.labelMedium) }

        if (state.snapshot.documents.isEmpty()) {
            item {
                AegisCard {
                    Text(
                        "No synced Firestore documents yet. Binary PDFs are stored inside app-private encrypted storage locally and metadata + SHA-256 syncs with AEGIS (Firebase Cloud Storage backend upload is a listed future enhancement).",
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
        } else {
            items(state.snapshot.documents, key = { it.id }) { doc ->
                AegisCard {
                    Text(doc.fileName, style = MaterialTheme.typography.titleMedium)
                    Text("v${doc.version} · ${doc.docRole} · ${doc.extractionMethod}", style = MaterialTheme.typography.labelMedium)
                    if (doc.expiryDate.isNotBlank()) {
                        Text("Expiry: ${doc.expiryDate}", style = MaterialTheme.typography.bodySmall)
                    }
                    Text("SHA-256: ${doc.sha256.take(24)}…", fontSize = 10.sp, fontFamily = FontFamily.Monospace, color = AegisColors.TextMuted)
                }
            }
        }
    }
}
