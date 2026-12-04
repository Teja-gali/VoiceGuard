import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

val defaultDebugApiUrl =
    (project.findProperty("VOICEGUARD_API_URL") as String?) ?: "http://10.0.2.2:8000"
val defaultProdApiUrl =
    (project.findProperty("VOICEGUARD_PROD_API_URL") as String?) ?: "https://api.voiceguard.example.com"
val supabaseUrl = "https://yydjopahwouaxmoppuxh.supabase.co"
val supabasePublishableKey = "sb_publishable_R1ixNmfVwQqfgkrrmuBqmA_7OvCFkUX"

android {
    namespace = "com.voiceguard.client"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.voiceguard.client"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        buildConfigField("String", "SUPABASE_URL", "\"$supabaseUrl\"")
        buildConfigField("String", "SUPABASE_PUBLISHABLE_KEY", "\"$supabasePublishableKey\"")
        buildConfigField("String", "OAUTH_REDIRECT_SCHEME", "\"com.voiceguard.client\"")
        buildConfigField("String", "OAUTH_REDIRECT_HOST", "\"auth\"")
    }

    buildTypes {
        debug {
            buildConfigField("String", "DEFAULT_API_BASE_URL", "\"$defaultDebugApiUrl\"")
            buildConfigField("boolean", "ALLOW_DEBUG_HTTP", "true")
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            // Production builds strictly enforce HTTPS endpoints; override via -PVOICEGUARD_PROD_API_URL=https://...
            buildConfigField("String", "DEFAULT_API_BASE_URL", "\"$defaultProdApiUrl\"")
            buildConfigField("boolean", "ALLOW_DEBUG_HTTP", "false")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.9.0")
    implementation("androidx.navigation:navigation-compose:2.9.0")
    implementation("androidx.browser:browser:1.8.0")

    // Jetpack Compose BOM + Material 3
    implementation(platform("androidx.compose:compose-bom:2025.12.01"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")

    // Supabase Auth SDK + Lightweight OkHttp Engine (aligned with Kotlin 2.2; Ktor 3.2.3 fixes D8 DEX 3.2.0 bug)
    implementation(platform("io.github.jan-tennert.supabase:bom:3.2.0"))
    implementation("io.github.jan-tennert.supabase:auth-kt")
    implementation(platform("io.ktor:ktor-bom:3.2.3"))
    implementation("io.ktor:ktor-client-okhttp")

    // Backend HTTP / Multipart API Client & Serialization
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.8.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")

    // Unit testing
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.10.2")
    testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")

    debugImplementation("androidx.compose.ui:ui-tooling")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}
