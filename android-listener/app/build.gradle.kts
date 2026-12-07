plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.bolsillo.listener"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.bolsillo.listener"
        minSdk = 26
        targetSdk = 35
        versionCode = 4
        versionName = "1.1.0"
    }

    buildTypes {
        release {
            // Reduce y ofusca el APK publicado; WorkManager y el servicio del manifiesto traen sus propias reglas
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        create("sandbox") {
            initWith(getByName("release"))
            // Actualiza las instalaciones personales existentes, conservando su configuración.
            signingConfig = signingConfigs.getByName("debug")
            matchingFallbacks += listOf("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.browser:browser:1.8.0")
    testImplementation("junit:junit:4.13.2")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
}

tasks.register<Copy>("prepareChromeInstall") {
    dependsOn("assembleSandbox")
    from(layout.buildDirectory.file("outputs/apk/sandbox/app-sandbox.apk"))
    into(rootProject.projectDir.resolve("../public/descargas"))
    rename { "Bolsillo.apk" }
}
