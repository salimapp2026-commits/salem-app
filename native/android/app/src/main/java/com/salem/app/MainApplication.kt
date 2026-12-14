package com.salem.app

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.ReactNativeHost
import com.facebook.react.ReactPackage
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.facebook.react.defaults.DefaultReactNativeHost

class MainApplication : Application(), ReactApplication {

  override val reactNativeHost: ReactNativeHost =
      object : DefaultReactNativeHost(this) {
        override fun getPackages(): List<ReactPackage> =
            PackageList(this).packages.apply {
              add(SalemPackage())
            }

        override fun getJSMainModuleName(): String = "index"

        override fun getUseDeveloperSupport(): Boolean = BuildConfig.DEBUG

        override val isNewArchEnabled: Boolean = BuildConfig.IS_NEW_ARCHITECTURE_ENABLED
        override val isHermesEnabled: Boolean = BuildConfig.IS_HERMES_ENABLED
      }

  override val reactHost: ReactHost
    get() = getDefaultReactHost(applicationContext, reactNativeHost)

  override fun onCreate() {
    super.onCreate()
    createEmergencyChannel()
    loadReactNative(this)
  }

  /**
   * SOS, fall and other urgent alerts arrive on this channel (EMERGENCY_CHANNEL in the server's
   * pushPayload.ts): high importance, so Android shows them on top of the screen with sound.
   */
  private fun createEmergencyChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val channel =
        NotificationChannel("salem_emergency", "Emergency alerts", NotificationManager.IMPORTANCE_HIGH)
    channel.description = "SOS, a possible fall, or your family member may need you now"
    channel.enableVibration(true)
    channel.vibrationPattern = longArrayOf(0, 600, 250, 600, 250, 600)
    getSystemService(NotificationManager::class.java)?.createNotificationChannel(channel)
  }
}
