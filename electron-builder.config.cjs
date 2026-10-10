const { version } = require("./package.json");

module.exports = {
  appId: "com.lumen.paperreader",
  productName: "Lumen",
  directories: { app: "desktop", output: "dist" },
  extraMetadata: { version },
  files: ["*.cjs", "package.json", "!node_modules/**/*"],
  extraResources: [
    { from: ".desktop/native", to: "native", filter: ["lumen-pdf-capture"] },
    { from: ".desktop/server", to: "server", filter: ["**/*", "!**/.env*"] },
    // Resource copying skips a root node_modules directory; map it explicitly.
    { from: ".desktop/server/node_modules", to: "server/node_modules", filter: ["**/*", "!**/.env*"] },
    { from: "THIRD_PARTY_LICENSES.md", to: "THIRD_PARTY_LICENSES.md" },
  ],
  asar: true,
  npmRebuild: false,
  artifactName: "${productName}-${version}-mac-${arch}.${ext}",
  mac: {
    category: "public.app-category.productivity",
    icon: ".desktop/icon.icns",
    target: [
      { target: "dmg", arch: ["arm64"] },
      { target: "zip", arch: ["arm64"] },
    ],
    // Local builds use an ad-hoc signature. Developer ID distribution is separate.
    identity: "-",
    notarize: false,
  },
};
