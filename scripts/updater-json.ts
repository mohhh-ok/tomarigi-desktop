// Builds the updater's latest.json from the updater bundles and their .sig files on a GitHub Release, in the same shape
// tauri-action writes (src/upload-version-json.ts in tauri-apps/tauri-action v1.0.0). The release workflow builds the
// three platforms in parallel with tauri-action's own latest.json turned off (uploadUpdaterJson: false), and a last
// job runs this once all of them have uploaded (docs/release.md). A release has the bundles of both apps, and each app
// reads a file of its own (docs/design/reports-app.md "Updates and the release (A12)")
//
//   bun scripts/updater-json.ts <tag> <out dir> --app tomarigi|hatobumi
//       writes that app's file into <out dir> for the release (a draft too): latest.json or latest-hatobumi.json
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

export type ReleaseAsset = { name: string; apiUrl: string };
export type UpdaterPlatform = { signature: string; url: string };
export type LatestJson = {
  version: string;
  notes: string;
  pub_date: string;
  platforms: Record<string, UpdaterPlatform>;
};

export type AppName = "tomarigi" | "hatobumi";

const confOf = (file: string) => {
  const conf = JSON.parse(readFileSync(join(import.meta.dir, "..", "src-tauri", file), "utf8"));
  return { productName: conf.productName as string, file: basename(conf.plugins.updater.endpoints[0]) };
};

/** What each app's bundles are named after, and the update file it reads */
export const APPS: Record<AppName, { productName: string; file: string }> = {
  tomarigi: confOf("tauri.conf.json"),
  hatobumi: confOf("tauri.hatobumi.conf.json"),
};

const appOf = (fileName: string) =>
  (Object.keys(APPS) as AppName[]).find((app) => fileName.startsWith(`${APPS[app].productName}_`));

type Bundle = { os: "darwin" | "windows" | "linux"; bundle: string; suffix: string; priority: number };

// The updater bundles tauri-action knows, by how their file name ends. priority picks the bundle that also gets the
// plain `{os}-{arch}` key, as tauri-action does: the AppImage on Linux, the .msi before NSIS on Windows
// (updaterJsonPreferNsis is off)
const BUNDLES: Bundle[] = [
  { os: "darwin", bundle: "app", suffix: ".app.tar.gz", priority: 0 },
  { os: "windows", bundle: "msi", suffix: ".msi", priority: 100 },
  { os: "windows", bundle: "nsis", suffix: "-setup.exe", priority: 99 },
  { os: "linux", bundle: "appimage", suffix: ".AppImage", priority: 100 },
  { os: "linux", bundle: "deb", suffix: ".deb", priority: 0 },
  { os: "linux", bundle: "rpm", suffix: ".rpm", priority: 0 },
];
const OS_ORDER = ["darwin", "windows", "linux"] as const;

function normalizeArch(arch: string): string {
  if (arch === "amd64" || arch === "x86_64" || arch === "x64") return "x86_64";
  if (arch === "x86" || arch === "i386") return "i686";
  if (arch === "arm" || arch === "armhf") return "armv7";
  if (arch === "arm64") return "aarch64";
  return arch;
}

// `<name>_<version>_<arch><suffix>`; the .msi has a language after the arch (`_x64_en-US.msi`)
function archOf(fileName: string, suffix: string): string {
  const parts = fileName.slice(0, -suffix.length).split("_");
  const last = parts.at(-1) ?? "";
  return suffix === ".msi" && /^[a-z]{2}-[A-Z]{2}$/.test(last) ? (parts.at(-2) ?? "") : last;
}

/**
 * One app's update file for one release. `signatures` maps each .sig file name on the release to its contents; every
 * .sig has to belong to an updater bundle on the release and to one of the apps, so a new kind of bundle stops the build
 * instead of going missing
 */
export function buildLatestJson(input: {
  app: AppName;
  version: string;
  notes?: string;
  pubDate: string;
  assets: ReleaseAsset[];
  signatures: Record<string, string>;
}): LatestJson {
  const entries = Object.entries(input.signatures).flatMap(([sigName, signature]) => {
    const fileName = sigName.replace(/\.sig$/, "");
    const kind = BUNDLES.find((b) => fileName.endsWith(b.suffix));
    if (!sigName.endsWith(".sig") || !kind) throw new Error(`not an updater signature: ${sigName}`);
    const asset = input.assets.find((a) => a.name === fileName);
    if (!asset) throw new Error(`no asset on the release for ${sigName}`);
    const app = appOf(fileName);
    if (!app) throw new Error(`a bundle of neither app: ${fileName}`);
    if (app !== input.app) return [];
    return { ...kind, arch: normalizeArch(archOf(fileName, kind.suffix)), signature, url: asset.apiUrl };
  });

  const platforms: Record<string, UpdaterPlatform> = {};
  for (const os of OS_ORDER) {
    const ofOs = entries.filter((e) => e.os === os).sort((a, b) => b.priority - a.priority);
    ofOs.forEach((e, idx) => {
      const value = { signature: e.signature, url: e.url };
      // A universal macOS build serves both Apple Silicon and Intel
      const universal = os === "darwin" && e.arch === "universal";
      if (idx === 0) {
        if (universal) {
          platforms["darwin-aarch64"] = value;
          platforms["darwin-x86_64"] = value;
        }
        platforms[`${os}-${e.arch}`] = value;
      }
      if (universal) {
        platforms["darwin-aarch64-app"] = value;
        platforms["darwin-x86_64-app"] = value;
      }
      platforms[`${os}-${e.arch}-${e.bundle}`] = value;
    });
  }
  return { version: input.version, notes: input.notes ?? "", pub_date: input.pubDate, platforms };
}

/** The addresses in an update file that aren't a bundle of that app. The key is the same for both apps, so an app would
 * install the other one from such a file */
export function notOfApp(latest: LatestJson, assets: ReleaseAsset[], app: AppName): string[] {
  return Object.values(latest.platforms)
    .map((p) => p.url)
    .filter((url) => appOf(assets.find((a) => a.apiUrl === url)?.name ?? "") !== app);
}

// Every release has to update these; a job that didn't upload its bundle fails the workflow here
export const REQUIRED_PLATFORMS = ["darwin-aarch64", "darwin-x86_64", "windows-x86_64", "linux-x86_64"];

function gh(args: string[]): string {
  const r = Bun.spawnSync(["gh", ...args], { stderr: "inherit" });
  if (r.exitCode !== 0) throw new Error(`gh ${args.join(" ")} exited with ${r.exitCode}`);
  return r.stdout.toString();
}

if (import.meta.main) {
  const [tag, outDir, option, name] = process.argv.slice(2);
  const app = (Object.keys(APPS) as AppName[]).find((a) => a === name);
  if (!tag || !outDir || option !== "--app" || !app) {
    console.error("usage: bun scripts/updater-json.ts <tag> <out dir> --app tomarigi|hatobumi");
    process.exit(2);
  }
  const assets = (JSON.parse(gh(["release", "view", tag, "--json", "assets"])) as { assets: ReleaseAsset[] }).assets;
  const sigDir = join(outDir, "sig");
  mkdirSync(sigDir, { recursive: true });
  gh(["release", "download", tag, "-D", sigDir, "-p", "*.sig", "--clobber"]);
  const signatures = Object.fromEntries(readdirSync(sigDir).map((f) => [f, readFileSync(join(sigDir, f), "utf8")]));

  const { file } = APPS[app];
  const latest = buildLatestJson({
    app,
    version: tag.replace(/^v/, ""),
    pubDate: new Date().toISOString(),
    assets,
    signatures,
  });
  const missing = REQUIRED_PLATFORMS.filter((p) => !latest.platforms[p]);
  if (missing.length > 0) {
    console.error(`${file} is missing ${missing.join(", ")}`);
    process.exit(1);
  }
  const others = notOfApp(latest, assets, app);
  if (others.length > 0) {
    console.error(`${file} has what isn't ${APPS[app].productName}'s: ${others.join(", ")}`);
    process.exit(1);
  }
  writeFileSync(join(outDir, file), JSON.stringify(latest, null, 2));
  console.log(`${file} for ${tag}: ${Object.keys(latest.platforms).join(", ")}`);
}
