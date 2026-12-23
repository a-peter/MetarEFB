import { mkdir, readdir, readFile, stat, writeFile, copyFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PACKAGE_NAME = "ape42-efb-xmetar";
export const PACKAGE_DIR = path.join(ROOT, "dist", PACKAGE_NAME);
export const APP_DIR = path.join(PACKAGE_DIR, "html_ui", "efb_ui", "efb_apps", "XMetarApp");

/** The EFB already provides the MSFS SDK library as the global "msfssdk", so it is not bundled. */
const msfsSdkGlobal = {
  name: "msfs-sdk-global",
  setup(build) {
    build.onResolve({ filter: /^@microsoft\/msfs-sdk$/ }, (args) => ({ path: args.path, namespace: "msfs-sdk" }));
    build.onLoad({ filter: /.*/, namespace: "msfs-sdk" }, () => ({ contents: "module.exports = msfssdk;", loader: "js" }));
  },
};

export const esbuildOptions = {
  absWorkingDir: ROOT,
  entryPoints: ["src/XMetarApp.tsx"],
  outfile: path.join(APP_DIR, "XMetarApp.js"),
  bundle: true,
  format: "iife",
  target: "es2017",
  charset: "utf8",
  keepNames: true,
  loader: { ".css": "text" },
  logLevel: "warning",
  // The package.json of the SDK's efb_api triggers a harmless warning about its "exports".
  logOverride: { "package.json": "silent" },
  plugins: [msfsSdkGlobal],
};

async function listFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries.filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
}

/** Adds everything besides the script: icon, README.txt, manifest.json and layout.json. */
export async function writePackage() {
  await mkdir(path.join(APP_DIR, "Assets"), { recursive: true });
  await copyFile(path.join(ROOT, "src/assets/app-icon.svg"), path.join(APP_DIR, "Assets/app-icon.svg"));
  await copyFile(path.join(ROOT, "src/assets/README.txt"), path.join(PACKAGE_DIR, "README.txt"));

  const { version } = JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf8"));
  const content = [];
  let total = 0;
  for (const file of await listFiles(path.join(PACKAGE_DIR, "html_ui"))) {
    const { size, mtimeMs } = await stat(file);
    total += size;
    // Windows FILETIME; exceeds the safe integer range of JSON numbers, hence the manual formatting below.
    const date = BigInt(Math.floor(mtimeMs)) * 10000n + 116444736000000000n;
    const relative = path.relative(PACKAGE_DIR, file).split(path.sep).join("/");
    content.push(`    { "path": ${JSON.stringify(relative)}, "size": ${size}, "date": ${date} }`);
  }
  await writeFile(path.join(PACKAGE_DIR, "layout.json"), `{\n  "content": [\n${content.join(",\n")}\n  ]\n}\n`);

  const manifest = {
    dependencies: [],
    content_type: "MISC",
    title: "xMETAR EFB App",
    manufacturer: "",
    creator: "Ape42_3060",
    package_version: version,
    minimum_game_version: "1.0.0",
    release_notes: { neutral: { LastUpdate: "", OlderHistory: "" } },
    total_package_size: String(total).padStart(20, "0"),
  };
  await writeFile(path.join(PACKAGE_DIR, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
}
