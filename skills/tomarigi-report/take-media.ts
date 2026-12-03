// Takes a report's images, audio and video when it is sent (docs/design/reports.md "Images (R13)", "Audio and video
// (R13)"): copies the local ones, downloads the remote ones and decodes `data:` ones into the report's `media/`, so the
// window shows only copies in the report's folder. Files are written as they come, never held whole in memory
import {
  chmodSync,
  closeSync,
  copyFileSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import {
  classifySource,
  MEDIA_LIMITS,
  mediaSources,
  reportMarkdown,
  sniffImage,
  sniffMedia,
  type MediaEntry,
  type MediaFailure,
  type Sniffed,
} from "../../src/lib/report-media.ts";

export type Limits = typeof MEDIA_LIMITS;
type Loaded = { part: string; bytes: number; sniffed: Sniffed } | { failed: MediaFailure };

export interface Taken {
  entries: MediaEntry[];
  remote: number;
}

const HEAD_BYTES = 64 * 1024;
const tooLarge = (s: Sniffed | undefined): MediaFailure => (s?.kind === "image" ? "too-large-image" : "too-large-media");
const limitOf = (s: Sniffed, limits: Limits) => (s.kind === "image" ? limits.imageBytes : limits.mediaBytes);

function readHead(path: string): Uint8Array {
  const fd = openSync(path, "r");
  try {
    const buf = new Uint8Array(HEAD_BYTES);
    return buf.subarray(0, readSync(fd, buf, 0, HEAD_BYTES, 0));
  } finally {
    closeSync(fd);
  }
}

function loadLocal(path: string, part: string, limits: Limits): Loaded {
  let size: number;
  try {
    const st = statSync(path);
    if (!st.isFile()) return { failed: "missing" };
    size = st.size;
    const sniffed = sniffMedia(readHead(path));
    if (!sniffed) return { failed: "not-media" };
    if (size > limitOf(sniffed, limits)) return { failed: tooLarge(sniffed) };
    copyFileSync(path, part);
    chmodSync(part, 0o600);
    return { part, bytes: size, sniffed };
  } catch {
    return { failed: "missing" };
  }
}

function loadData(base64: boolean, payload: string, part: string, limits: Limits): Loaded {
  let bytes: Uint8Array;
  try {
    bytes = base64 ? new Uint8Array(Buffer.from(payload, "base64")) : new TextEncoder().encode(decodeURIComponent(payload));
  } catch {
    return { failed: "not-media" };
  }
  const sniffed = sniffMedia(bytes.subarray(0, HEAD_BYTES));
  if (!sniffed) return { failed: "not-media" };
  if (bytes.length > limitOf(sniffed, limits)) return { failed: tooLarge(sniffed) };
  writeFileSync(part, bytes, { mode: 0o600 });
  return { part, bytes: bytes.length, sniffed };
}

async function download(url: string, part: string, limits: Limits): Promise<Loaded> {
  const controller = new AbortController();
  const started = Date.now();
  let timedOut = false;
  let isImage = false;
  // Cut at the audio and video time while the kind isn't known; once the first bytes say image, at the image time
  // counted from the start
  let timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, limits.mediaDownloadMs);
  const toImage = () => {
    isImage = true;
    clearTimeout(timer);
    timer = setTimeout(
      () => {
        timedOut = true;
        controller.abort();
      },
      Math.max(0, limits.imageDownloadMs - (Date.now() - started)),
    );
  };
  let fd: number | undefined;
  let tooBig: MediaFailure | undefined;
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: "follow" });
    if (!res.ok || !res.body) {
      controller.abort();
      return { failed: "download-failed" };
    }
    const length = Number(res.headers.get("content-length") ?? NaN);
    if (length > limits.mediaBytes) {
      controller.abort();
      return { failed: "too-large-media" };
    }
    fd = openSync(part, "w", 0o600);
    const head: Uint8Array[] = [];
    let headBytes = 0;
    let total = 0;
    let kindKnown = false;
    for await (const chunk of res.body) {
      if (headBytes < HEAD_BYTES) {
        head.push(chunk);
        headBytes += chunk.length;
      }
      if (!kindKnown && headBytes >= 4096) {
        kindKnown = true;
        if (sniffImage(Buffer.concat(head))) toImage();
      }
      total += chunk.length;
      if (total > (isImage ? limits.imageBytes : limits.mediaBytes) || (isImage && length > limits.imageBytes)) {
        tooBig = isImage ? "too-large-image" : "too-large-media";
        break;
      }
      writeSync(fd, chunk);
    }
    if (tooBig) {
      // Leaving the loop closes the body, so the rest isn't downloaded
      controller.abort();
      return { failed: tooBig };
    }
    const sniffed = sniffMedia(Buffer.concat(head).subarray(0, HEAD_BYTES));
    if (!sniffed) return { failed: "not-media" };
    if (total > limitOf(sniffed, limits)) return { failed: tooLarge(sniffed) };
    return { part, bytes: total, sniffed };
  } catch {
    if (tooBig) return { failed: tooBig };
    if (!timedOut) return { failed: "download-failed" };
    return { failed: isImage ? "timeout-image" : "timeout-media" };
  } finally {
    clearTimeout(timer);
    if (fd !== undefined) closeSync(fd);
  }
}

/** Takes every `![…](…)` of the Markdown into `<folder>/media/`. `reportDir` is the folder of the report file as given,
 * for relative paths. Kept in report order: a file is kept only if it and the ones kept before it are within the
 * totals, so which one is dropped doesn't depend on which download ends first */
export async function takeMedia(
  markdown: string,
  reportDir: string,
  home: string,
  folder: string,
  limits: Limits = MEDIA_LIMITS,
  onRemote?: (count: number) => void,
): Promise<Taken> {
  const sources = mediaSources(reportMarkdown(), markdown);
  const taken: Taken = {
    entries: [],
    remote: sources.filter((s) => classifySource(s, reportDir, home).kind === "remote").length,
  };
  if (sources.length === 0) return taken;
  const dir = join(folder, "media");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  if (taken.remote > 0) onRemote?.(taken.remote);

  const load = (i: number): Promise<Loaded> => {
    const part = join(dir, `${i}.part`);
    const from = classifySource(sources[i], reportDir, home);
    if (from.kind === "local") return Promise.resolve(loadLocal(from.path, part, limits));
    if (from.kind === "data") return Promise.resolve(loadData(from.base64, from.payload, part, limits));
    if (from.kind === "remote") return download(from.url, part, limits);
    return Promise.resolve({ failed: "unsupported" });
  };

  const started: Promise<Loaded>[] = [];
  let images = 0;
  let total = 0;
  let kept = 0;
  for (let i = 0; i < sources.length; i++) {
    while (started.length < Math.min(i + limits.downloads, sources.length)) started.push(load(started.length));
    const src = sources[i];
    const got = await started[i];
    const drop = () => rmSync(join(dir, `${i}.part`), { force: true });
    if ("failed" in got) {
      drop();
      taken.entries.push({ src, failed: got.failed });
      continue;
    }
    const image = got.sniffed.kind === "image";
    const failed: MediaFailure | undefined =
      image && images + got.bytes > limits.imagesTotalBytes
        ? "total-images"
        : total + got.bytes > limits.totalBytes
          ? "total"
          : undefined;
    if (failed) {
      drop();
      taken.entries.push({ src, failed });
      continue;
    }
    if (image) images += got.bytes;
    total += got.bytes;
    kept++;
    const file = `${kept}.${got.sniffed.ext}`;
    taken.entries.push({ src, file, kind: got.sniffed.kind, type: got.sniffed.type, bytes: got.bytes });
    renameSync(got.part, join(dir, file));
  }
  return taken;
}
