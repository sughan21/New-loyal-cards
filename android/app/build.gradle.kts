import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Firebase settings for the owner app's order notifications (android/firebase.properties).
// Without the file the app still builds, with notifications switched off.
val fcm = Properties().apply {
    val f = rootProject.file("firebase.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    namespace = "com.loyaltyreward"
    compileSdk = 34

    defaultConfig {
        minSdk = 26
        targetSdk = 34
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        // Downloaded screens are used only if they were signed after this APK was built.
        buildConfigField("long", "BUILD_TIME", "${System.currentTimeMillis() / 1000}L")
    }

    flavorDimensions += "appType"
    productFlavors {
        create("customer") {
            dimension = "appType"
            applicationId = "com.loyaltyreward.customer"
            versionCode = 57
            versionName = "1.6.28"
            manifestPlaceholders["appName"] = "Loyalty Reward"
            manifestPlaceholders["appIcon"] = "@mipmap/ic_launcher_customer"
            manifestPlaceholders["appRoundIcon"] = "@mipmap/ic_launcher_customer_round"
            buildConfigField("String", "START_URL", "\"https://appassets.androidplatform.net/assets/index.html\"")
            buildConfigField("String", "APP_NAME", "\"Loyalty Reward\"")
        }
        create("owner") {
            dimension = "appType"
            applicationId = "com.loyaltyreward.owner"
            versionCode = 57
            versionName = "1.6.28"
            manifestPlaceholders["appName"] = "Store Terminal"
            manifestPlaceholders["appIcon"] = "@mipmap/ic_launcher_owner"
            manifestPlaceholders["appRoundIcon"] = "@mipmap/ic_launcher_owner_round"
            buildConfigField("String", "START_URL", "\"https://appassets.androidplatform.net/assets/owner.html\"")
            buildConfigField("String", "APP_NAME", "\"Store Terminal\"")
            for (name in listOf("FCM_PROJECT_ID", "FCM_APP_ID", "FCM_API_KEY", "FCM_SENDER_ID")) {
                buildConfigField("String", name, "\"${fcm.getProperty(name, "")}\"")
            }
        }
    }

    signingConfigs {
        create("release") {
            // Signing details live in android/keystore.properties (never committed).
            val props = Properties()
            val propsFile = rootProject.file("keystore.properties")
            if (propsFile.exists()) props.load(propsFile.inputStream())
            storeFile = file(props.getProperty("storeFile", "upload.keystore"))
            storePassword = props.getProperty("storePassword", "")
            keyAlias = props.getProperty("keyAlias", "upload")
            keyPassword = props.getProperty("keyPassword", "")
            enableV1Signing = true
            enableV2Signing = true
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            isMinifyEnabled = false
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.webkit:webkit:1.11.0")
    "ownerImplementation"("com.google.firebase:firebase-messaging:24.0.3")
}
