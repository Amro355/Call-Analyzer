// Config plugin: declares CallMonitorService + FOREGROUND_SERVICE permission in AndroidManifest.xml
const { withAndroidManifest } = require("@expo/config-plugins");

module.exports = function withCallMonitorPlugin(config) {
  return withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults;
    const app = manifest.manifest.application?.[0];
    if (!app) return mod;

    // Add FOREGROUND_SERVICE permission if not already present
    const permissions = manifest.manifest["uses-permission"] ?? [];
    const hasFgPerm = permissions.some(
      (p) => p.$?.["android:name"] === "android.permission.FOREGROUND_SERVICE"
    );
    if (!hasFgPerm) {
      permissions.push({ $: { "android:name": "android.permission.FOREGROUND_SERVICE" } });
      manifest.manifest["uses-permission"] = permissions;
    }

    // Register CallMonitorService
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
      app.service = services;
    }

    return mod;
  });
};
