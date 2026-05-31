// Config plugin: declares CallMonitorService, CallEndReceiver, BootReceiver +
// required permissions in AndroidManifest.xml
const { withAndroidManifest } = require("@expo/config-plugins");

module.exports = function withCallMonitorPlugin(config) {
  return withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults;
    const app = manifest.manifest.application?.[0];
    if (!app) return mod;

    // ── Permissions ────────────────────────────────────────────────────────
    const permissions = manifest.manifest["uses-permission"] ?? [];
    const needPerms = [
      "android.permission.FOREGROUND_SERVICE",
      "android.permission.RECEIVE_BOOT_COMPLETED",
    ];
    for (const perm of needPerms) {
      if (!permissions.some((p) => p.$?.["android:name"] === perm)) {
        permissions.push({ $: { "android:name": perm } });
      }
    }
    manifest.manifest["uses-permission"] = permissions;

    // ── Service: CallMonitorService ─────────────────────────────────────────
    const services = app.service ?? [];
    const hasService = services.some(
      (s) => s.$?.["android:name"] === "expo.modules.fgservice.CallMonitorService"
    );
    if (!hasService) {
      services.push({
        $: {
          "android:name": "expo.modules.fgservice.CallMonitorService",
          "android:foregroundServiceType": "phoneCall",
          "android:exported": "false",
        },
      });
    }
    app.service = services;

    // ── Receivers ───────────────────────────────────────────────────────────
    const receivers = app.receiver ?? [];

    // CallEndReceiver — fires on PHONE_STATE_CHANGED even when app is dead
    const hasCallEndReceiver = receivers.some(
      (r) => r.$?.["android:name"] === "expo.modules.fgservice.CallEndReceiver"
    );
    if (!hasCallEndReceiver) {
      receivers.push({
        $: {
          "android:name": "expo.modules.fgservice.CallEndReceiver",
          "android:exported": "false",
          "android:enabled": "true",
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

    // BootReceiver — restarts the foreground service after device reboot
    const hasBootReceiver = receivers.some(
      (r) => r.$?.["android:name"] === "expo.modules.fgservice.BootReceiver"
    );
    if (!hasBootReceiver) {
      receivers.push({
        $: {
          "android:name": "expo.modules.fgservice.BootReceiver",
          "android:exported": "false",
          "android:enabled": "true",
        },
        "intent-filter": [
          {
            action: [
              { $: { "android:name": "android.intent.action.BOOT_COMPLETED" } },
              { $: { "android:name": "android.intent.action.QUICKBOOT_POWERON" } },
            ],
          },
        ],
      });
    }

    app.receiver = receivers;

    return mod;
  });
};
