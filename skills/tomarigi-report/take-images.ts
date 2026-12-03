// Takes a report's images when it is sent (docs/design/reports.md "Images (R13)"): copies the local ones, downloads the
// remote ones and decodes `data:` ones, so the window shows only copies in the report's folder
import { readFileSync, statSync } from "node:fs";
import {
  classifySource,
  EXTENSION,
  IMAGE_LIMITS,
  imageSources,
  MIME,
  reportMarkdown,
  sniffImage,
  type ImageEntry,
  type ImageFailure,
} from "../../src/lib/report-images.ts";

export type Limits = typeof IMAGE_LIMITS;
type Loaded = { bytes: Uint8Array } | { failed: ImageFailure };

export interface Taken {
  entries: ImageEntry[];
  files: { name: string; bytes: Uint8Array }[];
  remote: number;
}

function loadLocal(path: string, limits: Limits): Loaded {
  let size: number;
  try {
    const st = statSync(path);
    if (!st.isFile()) return { failed: "missing" };
    size = st.size;
  } catch {
    return { failed: "missing" };
  }
  if (size > limits.imageBytes) return { failed: "too-large" };
  try {
    return { bytes: new Uint8Array(readFileSync(path)) };
  } catch {
    return { failed: "missing" };
  }
}

function loadData(base64: boolean, payload: string, limits: Limits): Loaded {
  let bytes: Uint8Array;
  try {
    bytes = base64 ? new Uint8Array(Buffer.from(payload, "base64")) : new TextEncoder().encode(decodeURIComponent(payload));
  } catch {
    return { failed: "not-image" };
  }
  return bytes.length > limits.imageBytes ? { failed: "too-large" } : { bytes };
}

async function download(url: string, limits: Limits): Promise<Loaded> {
  const controller = new AbortController();
  let timedOut = false;
  // Covers the whole download, connecting to the last byte
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, limits.downloadMs);
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: "follow" });
    if (!res.ok || !res.body) {
      controller.abort();
      return { failed: "download-failed" };
    }
    const length = Number(res.headers.get("content-length") ?? NaN);
    if (length > limits.imageBytes) {
      controller.abort();
      return { failed: "too-large" };
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    for await (const chunk of res.body) {
      total += chunk.length;
      if (total > limits.imageBytes) {
        controller.abort();
        return { failed: "too-large" };
      }
      chunks.push(chunk);
    }
    return { bytes: Buffer.concat(chunks) };
  } catch {
    return { failed: timedOut ? "timeout" : "download-failed" };
  } finally {
    clearTimeout(timer);
  }
}

/** Takes every image of the Markdown. `reportDir` is the folder of the report file as given, for relative paths. Kept in
 * report order: an image is kept only if it and the ones kept before it are within the total, so which one is dropped
 * doesn't depend on which download ends first */
export async function takeImages(
  markdown: string,
  reportDir: string,
  home: string,
  limits: Limits = IMAGE_LIMITS,
  onRemote?: (count: number) => void,
): Promise<Taken> {
  const sources = imageSources(reportMarkdown(), markdown);
  const load = (src: string): Promise<Loaded> => {
    const from = classifySource(src, reportDir, home);
    if (from.kind === "local") return Promise.resolve(loadLocal(from.path, limits));
    if (from.kind === "data") return Promise.resolve(loadData(from.base64, from.payload, limits));
    if (from.kind === "remote") return download(from.url, limits);
    return Promise.resolve({ failed: "unsupported" });
  };

  const started: Promise<Loaded>[] = [];
  const startUpTo = (n: number) => {
    while (started.length < Math.min(n, sources.length)) started.push(load(sources[started.length]));
  };
  const taken: Taken = {
    entries: [],
    files: [],
    remote: sources.filter((s) => classifySource(s, reportDir, home).kind === "remote").length,
  };
  if (taken.remote > 0) onRemote?.(taken.remote);
  let total = 0;
  for (let i = 0; i < sources.length; i++) {
    startUpTo(i + limits.downloads);
    const src = sources[i];
    const got = await started[i];
    started[i] = Promise.resolve({ failed: "missing" }); // let the bytes go once kept
    if ("failed" in got) {
      taken.entries.push({ src, failed: got.failed });
      continue;
    }
    const kind = sniffImage(got.bytes);
    if (!kind) {
      taken.entries.push({ src, failed: "not-image" });
      continue;
    }
    if (total + got.bytes.length > limits.totalBytes) {
      taken.entries.push({ src, failed: "total" });
      continue;
    }
    total += got.bytes.length;
    const file = `${taken.files.length + 1}.${EXTENSION[kind]}`;
    taken.files.push({ name: file, bytes: got.bytes });
    taken.entries.push({ src, file, type: MIME[kind], bytes: got.bytes.length });
  }
  return taken;
}
