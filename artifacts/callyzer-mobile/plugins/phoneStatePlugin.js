const { withAndroidManifest, withDangerousMod } = require("@expo/config-plugins");
const fs = require("fs");
const path = require("path");

const RECEIVER_KOTLIN = `package com.callyzer.mobile

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.telephony.TelephonyManager
import java.io.File

class CallStateReceiver : BroadcastReceiver() {
    companion object {
        const val SIGNAL_FILENAME = "callyzer_call_ended.signal"
    }

    private var previousState: String? = null

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return

        val state = intent.getStringExtra(TelephonyManager.EXTRA_STATE) ?: return

        if (previousState == TelephonyManager.EXTRA_STATE_OFFHOOK &&
            state == TelephonyManager.EXTRA_STATE_IDLE
        ) {
            try {
                val signalFile = File(context.filesDir, SIGNAL_FILENAME)
                signalFile.writeText(System.currentTimeMillis().toString())
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
        previousState = state
    }
}
`;

module.exports = function phoneStatePlugin(config) {
  config = withAndroidManifest(config, (config) => {
    const manifest = config.modResults;
    const app = manifest.manifest.application?.[0];
    if (!app) return config;

    if (!app.receiver) app.receiver = [];

    const alreadyAdded = app.receiver.some(
      (r) => r.$?.["android:name"]?.includes("CallStateReceiver")
    );

    if (!alreadyAdded) {
      app.receiver.push({
        $: {
          "android:name": ".CallStateReceiver",
          "android:enabled": "true",
          "android:exported": "false",
        },
        "intent-filter": [
          {
            action: [
              { $: { "android:name": "android.intent.action.PHONE_STATE" } },
            ],
          },
        ],
      });
    }

    return config;
  });

  config = withDangerousMod(config, [
    "android",
    async (config) => {
      const packageDir = path.join(
        config.modRequest.platformProjectRoot,
        "app/src/main/java/com/callyzer/mobile"
      );
      try {
        fs.mkdirSync(packageDir, { recursive: true });
        fs.writeFileSync(
          path.join(packageDir, "CallStateReceiver.kt"),
          RECEIVER_KOTLIN
        );
      } catch (e) {
        console.warn("[phoneStatePlugin] Could not write Kotlin file:", e.message);
      }
      return config;
    },
  ]);

  return config;
};
