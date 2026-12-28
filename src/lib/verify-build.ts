import { getIdentifier } from "@tauri-apps/api/app";

// The verification build (bun run build:verify) changes the background color so it can be told apart from the everyday build at a glance.
// tint=0 skips it, for screenshots that should show the everyday look
export function markVerifyBuild(params: URLSearchParams): void {
  getIdentifier()
    .then((id) => {
      if (id.endsWith(".verify") && params.get("tint") !== "0") document.documentElement.dataset.build = "verify";
    })
    .catch(() => {}); // do nothing outside Tauri, e.g. static serving with ?mock=1
}
