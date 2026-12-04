// The concierge's own image (docs/design/concierge.md "Concierge", issue #42): the part shown (crop), how it is drawn at a
// size, and the way to the app's copy. In the app the copy is Rust's (src-tauri/src/concierge_image.rs), served by the
// tomarigi-concierge scheme; in the browser mock it is a Blob in IndexedDB, checked by the same kind and size rules
import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import type { MessageName } from "./i18n";
import { kvGet, kvPut } from "./kv";
import { notifySettingChanged } from "./settings-sync";

/** The square shown: its center as fractions of the image's width and height, its side as a fraction of the shorter side */
export interface Crop {
  x: number;
  y: number;
  size: number;
}

export interface ConciergeImageInfo {
  file: string;
  width: number;
  height: number;
  crop: Crop;
  rev: number;
}

export interface ConciergeImage {
  info: ConciergeImageInfo;
  src: string;
}

/** Told with notifySettingChanged when the image or its crop changes, so the other windows load it again */
export const CONCIERGE_IMAGE_SETTING = "conciergeImage";

export const LIMIT_BYTES = 20 * 1024 * 1024;
/** The smallest side taken: smaller would be a blur at the Garden's size */
export const MIN_SIDE_PX = 16;
/** The smallest square, as a fraction of the shorter side */
export const MIN_CROP = 1 / 8;

// ---- The crop ----

export function initialCrop(): Crop {
  return { x: 0.5, y: 0.5, size: 1 };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The crop kept whole inside the image, its size between MIN_CROP and the shorter side */
export function clampCrop(crop: Crop, width: number, height: number): Crop {
  const size = clamp(Number.isFinite(crop.size) ? crop.size : 1, MIN_CROP, 1);
  const side = size * Math.min(width, height);
  const halfX = side / 2 / width;
  const halfY = side / 2 / height;
  return {
    x: clamp(Number.isFinite(crop.x) ? crop.x : 0.5, halfX, 1 - halfX),
    y: clamp(Number.isFinite(crop.y) ? crop.y : 0.5, halfY, 1 - halfY),
    size,
  };
}

/** Moved by pixels of the image */
export function moveCrop(crop: Crop, dxPx: number, dyPx: number, width: number, height: number): Crop {
  return clampCrop({ ...crop, x: crop.x + dxPx / width, y: crop.y + dyPx / height }, width, height);
}

/** Resized about its center (then kept inside the image) */
export function resizeCrop(crop: Crop, size: number, width: number, height: number): Crop {
  return clampCrop({ ...crop, size }, width, height);
}

/** The whole image's place and size inside a box of `box` px so that the crop fills the box */
export function glyphLayout(info: Pick<ConciergeImageInfo, "width" | "height" | "crop">, box: number) {
  const { width, height } = info;
  const crop = clampCrop(info.crop, width, height);
  const side = crop.size * Math.min(width, height);
  const scale = box / side;
  return {
    width: width * scale,
    height: height * scale,
    left: -(crop.x * width - side / 2) * scale,
    top: -(crop.y * height - side / 2) * scale,
  };
}

// ---- What is taken ----

export type Refusal = "kind" | "svg" | "heic" | "too-large" | "empty" | "unreadable" | "undecodable" | "too-small";

/** What the user or a step did in the setting, for the reason shown under the cards */
export type RefusalEvent =
  | { kind: "look" }
  | { kind: "pick" }
  | { kind: "drop" }
  | { kind: "adjust" }
  | { kind: "refused"; reason: Refusal };

/**
 * The reason shown after an event: only a refusal shows one. Choosing a look (the one already chosen too), opening the
 * picker, dropping or adjusting take the old one away, as it no longer matches what is on screen
 */
export function refusalAfter(_current: Refusal | null, event: RefusalEvent): Refusal | null {
  return event.kind === "refused" ? event.reason : null;
}

export const REFUSAL_TEXT: Record<Refusal, MessageName> = {
  kind: "conciergeImageRefusedKind",
  svg: "conciergeImageRefusedSvg",
  heic: "conciergeImageRefusedHeic",
  "too-large": "conciergeImageRefusedTooLarge",
  empty: "conciergeImageRefusedEmpty",
  unreadable: "conciergeImageRefusedUnreadable",
  undecodable: "conciergeImageRefusedUndecodable",
  "too-small": "conciergeImageRefusedTooSmall",
};

type Kind = "png" | "jpeg" | "gif" | "webp" | "avif" | "bmp" | "heic" | "svg";

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

/** The kind by the first bytes, as Rust's kind_of: used by the browser mock only, as the app checks in Rust */
export function kindOf(head: Uint8Array): Kind | undefined {
  const starts = (bytes: number[]) => bytes.every((v, i) => head[i] === v);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (starts([0xff, 0xd8, 0xff])) return "jpeg";
  if (ascii(head, 0, 6) === "GIF87a" || ascii(head, 0, 6) === "GIF89a") return "gif";
  if (head.length >= 12 && ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 12) === "WEBP") return "webp";
  if (head.length >= 26 && ascii(head, 0, 2) === "BM") return "bmp";
  if (head.length >= 16 && ascii(head, 4, 8) === "ftyp") {
    const size = clamp(((head[0] << 24) | (head[1] << 16) | (head[2] << 8) | head[3]) >>> 0, 16, head.length);
    const brands = [ascii(head, 8, 12)];
    for (let i = 16; i + 4 <= size; i += 4) brands.push(ascii(head, i, i + 4));
    if (brands.some((b) => b === "avif" || b === "avis")) return "avif";
    if (brands.some((b) => ["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"].includes(b))) return "heic";
    return undefined;
  }
  const text = new TextDecoder().decode(head).replace(/^﻿/, "").trimStart();
  if (/^(<\?xml|<svg|<!DOCTYPE svg)/.test(text) && text.includes("<svg")) return "svg";
  return undefined;
}

/** Why a file is refused before it is copied, or undefined when it is taken (the mock's copy of Rust's stage) */
export function refusalOf(name: string, bytes: number, head: Uint8Array): Refusal | undefined {
  if (/\.svgz?$/i.test(name)) return "svg";
  if (bytes === 0) return "empty";
  if (bytes > LIMIT_BYTES) return "too-large";
  const kind = kindOf(head);
  if (kind === "svg") return "svg";
  // The browser can't convert a HEIC as the app does with ImageIO on macOS
  if (kind === "heic") return "heic";
  return kind ? undefined : "kind";
}

// ---- The copy ----

export type Staged = { result: "staged"; src: string } | { result: "refused"; reason: Refusal } | { result: "cancelled" };

type RustStaged = { result: "staged"; file: string; rev: number } | { result: "refused"; reason: Refusal } | { result: "cancelled" };

const SCHEME = "tomarigi-concierge";
const MOCK_KEY = "conciergeImageMock";

const schemeUrl = (file: string, rev: number) => `${convertFileSrc(file, SCHEME)}?rev=${rev}`;

function fromRust(s: RustStaged): Staged {
  return s.result === "staged" ? { result: "staged", src: schemeUrl(s.file, s.rev) } : s;
}

let mockStaged: Blob | undefined;
let mockUrl: string | undefined;

function mockSrc(blob: Blob): string {
  if (mockUrl) URL.revokeObjectURL(mockUrl);
  mockUrl = URL.createObjectURL(blob);
  return mockUrl;
}

/** The image in use, or null when there is none or its copy is gone or broken */
export async function loadConciergeImage(): Promise<ConciergeImage | null> {
  if (isTauri()) {
    const info = await invoke<ConciergeImageInfo | null>("concierge_image_info").catch(() => null);
    return info ? { info, src: schemeUrl(info.file, info.rev) } : null;
  }
  const saved = (await kvGet(MOCK_KEY)) as { blob: Blob; info: ConciergeImageInfo } | undefined;
  return saved?.blob instanceof Blob ? { info: saved.info, src: URL.createObjectURL(saved.blob) } : null;
}

/** The system's file dialog (Rust) */
export async function pickConciergeImage(): Promise<Staged> {
  return fromRust(await invoke<RustStaged>("concierge_image_pick"));
}

/** A drop on the settings window, by its token (the paths stay in Rust) */
export async function dropConciergeImage(token: string): Promise<Staged> {
  return fromRust(await invoke<RustStaged>("concierge_image_drop", { token }));
}

/** The browser mock's pick or drop: a File from an <input> or an HTML drop */
export async function stageMockFile(file: File): Promise<Staged> {
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  const reason = refusalOf(file.name, file.size, head);
  if (reason) return { result: "refused", reason };
  mockStaged = file;
  return { result: "staged", src: mockSrc(file) };
}

/** Makes the staged image the concierge's (or, with nothing staged, changes the crop only) and tells the other windows */
export async function commitConciergeImage(width: number, height: number, crop: Crop): Promise<ConciergeImage | null> {
  let image: ConciergeImage | null;
  if (isTauri()) {
    const info = await invoke<ConciergeImageInfo | null>("concierge_image_commit", { width, height, crop }).catch(() => null);
    image = info ? { info, src: schemeUrl(info.file, info.rev) } : null;
  } else {
    const before = (await kvGet(MOCK_KEY)) as { blob: Blob; info: ConciergeImageInfo } | undefined;
    const blob = mockStaged ?? before?.blob;
    if (!blob) return null;
    const rev = mockStaged ? (before?.info.rev ?? 0) + 1 : (before?.info.rev ?? 1);
    const info: ConciergeImageInfo = { file: "own", width, height, crop, rev };
    mockStaged = undefined;
    await kvPut(MOCK_KEY, { blob, info });
    image = { info, src: URL.createObjectURL(blob) };
  }
  if (image) notifySettingChanged(CONCIERGE_IMAGE_SETTING);
  return image;
}

/** Deletes the staged copy (cancel, or an image the page couldn't draw) */
export async function discardConciergeImage(): Promise<void> {
  if (isTauri()) await invoke("concierge_image_discard").catch(() => {});
  else mockStaged = undefined;
}
