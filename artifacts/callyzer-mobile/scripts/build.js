/**
 * Build script for Callyzer mobile — Replit deployment.
 *
 * The Android APK is distributed via EAS Build, not Replit hosting.
 * This script creates a minimal static-build/ directory so the
 * serve.js server can start successfully during deployment.
 *
 * No Metro, no DevTools, no system library dependencies.
 */

const fs = require("fs");
const path = require("path");

const projectRoot = path.resolve(__dirname, "..");
const staticBuild = path.join(projectRoot, "static-build");
const templatePath = path.join(
  projectRoot,
  "server",
  "templates",
  "landing-page.html",
);

function getAppJson() {
  try {
    const raw = fs.readFileSync(path.join(projectRoot, "app.json"), "utf-8");
    return JSON.parse(raw);
  } catch {
    return { expo: { name: "Callyzer" } };
  }
}

function getBasePath() {
  return (process.env.BASE_PATH || "/").replace(/\/+$/, "");
}

function getDeploymentDomain() {
  const raw =
    process.env.REPLIT_INTERNAL_APP_DOMAIN ||
    process.env.REPLIT_DEV_DOMAIN ||
    process.env.EXPO_PUBLIC_DOMAIN ||
    "localhost";

  const urlString = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    return new URL(urlString).host;
  } catch {
    return raw;
  }
}

function ensureDirs() {
  const dirs = [
    staticBuild,
    path.join(staticBuild, "android"),
    path.join(staticBuild, "ios"),
    path.join(staticBuild, "_expo", "static", "js", "android"),
    path.join(staticBuild, "_expo", "static", "js", "ios"),
  ];
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function writeManifests(domain, basePath) {
  const baseUrl = `https://${domain}${basePath}`;
  const timestamp = Date.now().toString();

  for (const platform of ["android", "ios"]) {
    const bundlePath = `_expo/static/js/${platform}/bundle-${timestamp}.js`;
    const bundleFile = path.join(staticBuild, bundlePath);
    fs.writeFileSync(bundleFile, "// Callyzer — use EAS build for the APK\n");

    const manifest = {
      id: `${timestamp}-${platform}`,
      createdAt: new Date().toISOString(),
      runtimeVersion: "1",
      launchAsset: {
        hash: timestamp,
        key: `bundle-${timestamp}.js`,
        contentType: "application/javascript",
        url: `${baseUrl}/${bundlePath}`,
      },
      assets: [],
      metadata: {},
      extra: { expoClient: getAppJson().expo },
    };

    fs.writeFileSync(
      path.join(staticBuild, platform, "manifest.json"),
      JSON.stringify(manifest, null, 2),
    );
  }
}

function writeLandingPage(domain, basePath, appName) {
  if (!fs.existsSync(templatePath)) {
    console.log("Template not found, skipping landing page");
    return;
  }

  const baseUrl = `https://${domain}${basePath}`;
  const template = fs.readFileSync(templatePath, "utf-8");
  const html = template
    .replace(/BASE_URL_PLACEHOLDER/g, baseUrl)
    .replace(/EXPS_URL_PLACEHOLDER/g, domain)
    .replace(/APP_NAME_PLACEHOLDER/g, appName);

  fs.writeFileSync(path.join(staticBuild, "index.html"), html);
}

function main() {
  console.log("Building Callyzer mobile static deployment...");

  const appJson = getAppJson();
  const appName = appJson.expo?.name || "Callyzer";
  const domain = getDeploymentDomain();
  const basePath = getBasePath();

  console.log(`App: ${appName}`);
  console.log(`Domain: ${domain}`);
  console.log(`Base path: ${basePath || "/"}`);

  if (fs.existsSync(staticBuild)) {
    fs.rmSync(staticBuild, { recursive: true });
  }

  ensureDirs();
  writeManifests(domain, basePath);
  writeLandingPage(domain, basePath, appName);

  console.log("Build complete.");
  console.log(
    "Note: Android APK is distributed via EAS Build — run `npx eas-cli build --platform android --profile preview`",
  );
  process.exit(0);
}

main();
