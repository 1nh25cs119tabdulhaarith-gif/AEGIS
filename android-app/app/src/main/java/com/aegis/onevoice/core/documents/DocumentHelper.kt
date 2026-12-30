package com.aegis.onevoice.core.documents

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.core.content.FileProvider
import java.io.File
import java.security.MessageDigest

data class PreparedDocumentPayload(
    val fileName: String,
    val mimeType: String,
    val sizeBytes: Long,
    val sha256: String,
    val base64Data: String,
    val localCopyPath: String,
)

/**
 * Secure document handling:
 * - Creates safe FileProvider URIs for camera capture (never raw file://)
 * - Validates file type & 10 MB inline extraction limit
 * - Computes SHA-256 integrity hash matching web VAULT verification
 * - Stores local copies inside app-private filesDir/vault_docs
 */
object DocumentHelper {

    const val MAX_UPLOAD_BYTES = 10L * 1024L * 1024L

    private val ALLOWED_MIMES = setOf(
        "application/pdf",
        "image/jpeg",
        "image/png",
        "image/webp",
        "text/plain",
        "text/csv",
    )

    fun createCameraCaptureUri(context: Context): Pair<Uri, File> {
        val dir = File(context.cacheDir, "captured_docs").apply { mkdirs() }
        val file = File(dir, "aegis_scan_${System.currentTimeMillis()}.jpg")
        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            file
        )
        return uri to file
    }

    fun prepareFromUri(context: Context, uri: Uri): Result<PreparedDocumentPayload> = runCatching {
        val resolver = context.contentResolver
        val rawMime = resolver.getType(uri) ?: "application/octet-stream"
        val fileName = queryDisplayName(context, uri) ?: "document_${System.currentTimeMillis()}"
        val mime = if (rawMime == "application/octet-stream" && fileName.endsWith(".pdf", true)) {
            "application/pdf"
        } else {
            rawMime
        }

        require(mime in ALLOWED_MIMES) {
            "Unsupported file type ($mime). Select a PDF, JPEG, PNG, WebP, or text file."
        }

        val bytes = resolver.openInputStream(uri)?.use { it.readBytes() }
            ?: error("Unable to read selected document.")

        require(bytes.isNotEmpty()) { "Selected document is empty." }
        require(bytes.size <= MAX_UPLOAD_BYTES) { "File exceeds the 10 MB upload limit." }

        val sha256 = sha256Hex(bytes)
        val safeName = fileName.replace(Regex("""[^a-zA-Z0-9._\-]"""), "_").take(120)
        val vaultDir = File(context.filesDir, "vault_docs").apply { mkdirs() }
        val privateCopy = File(vaultDir, "${System.currentTimeMillis()}_$safeName")
        privateCopy.writeBytes(bytes)

        PreparedDocumentPayload(
            fileName = fileName.take(200),
            mimeType = mime,
            sizeBytes = bytes.size.toLong(),
            sha256 = sha256,
            base64Data = Base64.encodeToString(bytes, Base64.NO_WRAP),
            localCopyPath = privateCopy.absolutePath,
        )
    }

    private fun queryDisplayName(context: Context, uri: Uri): String? = runCatching {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
            ?.use { cursor ->
                if (cursor.moveToFirst()) cursor.getString(0) else null
            }
    }.getOrNull()

    fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }
    }
}
