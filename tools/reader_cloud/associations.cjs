// Generate matching native and web association declarations.
const fs = require("node:fs");
const root = "build/reader-associations";
const host = "tipitakapalireader.org";
function declarations(records, certificate, full = false) {
  const paths = full
    ? ["/read/*"]
    : records
        .filter((w) => w.published)
        .flatMap((w) => [w.key, ...w.aliases].map((k) => "/read/" + k));
  if (
    !paths.length ||
    (!full && paths.some((p) => !/^\/read\/[a-z0-9.~/ _-]+$/.test(p)))
  )
    throw Error("Invalid allowlist");
  const apple = {
    applinks: {
      details: [
        {
          appIDs: ["4456F3J27A.org.americanmonk.tpp"],
          components: full
            ? [{ "/": "/read/*" }, { "/": "/open" }, { "/": "/open/" }]
            : paths.flatMap((p) => [{ "/": p }, { "/": p + "/*" }]),
        },
      ],
    },
  };
  const xml = (full ? ["/read", "/open"] : paths)
    .flatMap((p) => [
      'android:path="' + p + '"',
      'android:pathPrefix="' + p + '/"',
    ])
    .map(
      (rule) =>
        `  <data android:scheme="https" android:host="${host}" ${rule} />`,
    )
    .join("\n");
  const android = `<intent-filter xmlns:android="http://schemas.android.com/apk/res/android" android:autoVerify="true">
  <action android:name="android.intent.action.VIEW" />
  <category android:name="android.intent.category.DEFAULT" />
  <category android:name="android.intent.category.BROWSABLE" />
${xml}
</intent-filter>`;
  const entitlements = `<plist version="1.0"><dict><key>com.apple.developer.associated-domains</key><array><string>applinks:${host}</string></array></dict></plist>`;
  if (certificate && !/^([A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(certificate))
    throw Error("Invalid SHA256 fingerprint");
  const assets = certificate
    ? [
        {
          relation: ["delegate_permission/common.handle_all_urls"],
          target: {
            namespace: "android_app",
            package_name: "com.paauk.tipitakapalireader",
            sha256_cert_fingerprints: [certificate],
          },
        },
      ]
    : null;
  return { apple, assets, android, entitlements };
}
if (require.main === module) {
  const result = declarations(
    require("../../build/reader-registry.json"),
    process.env.ANDROID_RELEASE_SHA256,
    true,
  );
  fs.mkdirSync(root + "/.well-known", { recursive: true });
  fs.writeFileSync(
    root + "/.well-known/apple-app-site-association",
    JSON.stringify(result.apple),
  );
  fs.writeFileSync(root + "/Android.intent.xml", result.android);
  fs.writeFileSync(
    root + "/AssociatedDomains.entitlements",
    result.entitlements,
  );
  const path = root + "/.well-known/assetlinks.json";
  if (result.assets) fs.writeFileSync(path, JSON.stringify(result.assets));
  else {
    fs.rmSync(path, { force: true });
    console.log(
      "Android association withheld pending release signing fingerprint.",
    );
  }
}
module.exports = { declarations };
