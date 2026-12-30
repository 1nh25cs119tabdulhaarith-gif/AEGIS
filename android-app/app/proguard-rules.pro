# Keep kotlinx.serialization DTOs
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class com.aegis.onevoice.core.model.**$$serializer { *; }
-keepclassmembers class com.aegis.onevoice.core.model.** {
    *** Companion;
}
-keep,includedescriptorclasses class com.aegis.onevoice.core.network.**$$serializer { *; }
-keepclassmembers class com.aegis.onevoice.core.network.** {
    *** Companion;
}
-keepclassmembers class * {
    @kotlinx.serialization.SerialName <fields>;
}

# Retrofit / OkHttp
-dontwarn okhttp3.**
-dontwarn okio.**
-keepattributes Signature, RuntimeVisibleAnnotations

# Firebase
-keep class com.google.firebase.** { *; }
-keep class com.google.android.gms.** { *; }
