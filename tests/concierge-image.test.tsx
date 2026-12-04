// The concierge's own image (lib/concierge-image.ts, perch/concierge.tsx; docs/design/concierge.md "Concierge", issue #42):
// the crop kept inside the image, the image drawn so the crop fills the box, what the browser mock takes, and the owl
// while there is no image
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MIN_CROP,
  clampCrop,
  glyphLayout,
  initialCrop,
  kindOf,
  moveCrop,
  refusalAfter,
  refusalOf,
  resizeCrop,
  LIMIT_BYTES,
  type Refusal,
  type RefusalEvent,
} from "../src/lib/concierge-image.ts";
import { CONCIERGE_LOOKS } from "../src/lib/concierge-look.ts";
import { ConciergeGlyph, OwnGlyph, shownConcierge } from "../src/perch/concierge.tsx";

const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-9);

describe("the crop", () => {
  test("at first the largest square, in the center", () => {
    expect(clampCrop(initialCrop(), 400, 200)).toEqual({ x: 0.5, y: 0.5, size: 1 });
  });

  test("kept whole inside the image", () => {
    // 400×200: the square's side is 200 at size 1, so its center can move only sideways
    expect(clampCrop({ x: 0, y: 0, size: 1 }, 400, 200)).toEqual({ x: 0.25, y: 0.5, size: 1 });
    expect(clampCrop({ x: 1, y: 1, size: 0.5 }, 400, 200)).toEqual({ x: 0.875, y: 0.75, size: 0.5 });
    expect(clampCrop({ x: 0.5, y: 0.5, size: 0.01 }, 100, 100).size).toBe(MIN_CROP);
    expect(clampCrop({ x: 0.5, y: 0.5, size: 3 }, 100, 100).size).toBe(1);
    expect(clampCrop({ x: Number.NaN, y: 0.5, size: Number.NaN }, 100, 100)).toEqual({ x: 0.5, y: 0.5, size: 1 });
  });

  test("moved by image pixels, stopping at the edge", () => {
    const c = moveCrop({ x: 0.5, y: 0.5, size: 0.5 }, 50, -10, 400, 200);
    close(c.x, 0.625);
    close(c.y, 0.45);
    expect(moveCrop(c, 10_000, 10_000, 400, 200)).toEqual({ x: 0.875, y: 0.75, size: 0.5 });
  });

  test("resized about its center, then kept inside", () => {
    expect(resizeCrop({ x: 0.5, y: 0.5, size: 1 }, 0.5, 200, 200)).toEqual({ x: 0.5, y: 0.5, size: 0.5 });
    // Grown near the edge: the center moves in so the square stays whole
    expect(resizeCrop({ x: 0.2, y: 0.5, size: 0.25 }, 1, 200, 200)).toEqual({ x: 0.5, y: 0.5, size: 1 });
  });
});

describe("drawing the crop in a box", () => {
  test("the whole square image fills the box", () => {
    expect(glyphLayout({ width: 100, height: 100, crop: initialCrop() }, 52)).toEqual({ width: 52, height: 52, left: -0, top: -0 });
  });

  test("a wide image: the crop's part fills the box at every size", () => {
    const info = { width: 400, height: 200, crop: { x: 0.75, y: 0.5, size: 0.5 } };
    for (const box of [18, 40, 52]) {
      const at = glyphLayout(info, box);
      // The square is 100 image px wide, centred at (300, 100): from x 250 and y 50
      close(at.width, 400 * (box / 100));
      close(at.height, 200 * (box / 100));
      close(at.left, -250 * (box / 100));
      close(at.top, -50 * (box / 100));
    }
  });
});

describe("what the browser mock takes (the app checks the same in Rust)", () => {
  const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(32).fill(0)]);
  const text = (s: string) => new TextEncoder().encode(s);
  const ftyp = (major: string, ...compatible: string[]) =>
    new Uint8Array([0, 0, 0, 16 + 4 * compatible.length, ...text("ftyp"), ...text(major), 0, 0, 0, 0, ...compatible.flatMap((c) => [...text(c)]), ...new Array(16).fill(0)]);

  test("kinds by the first bytes", () => {
    expect(kindOf(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("png");
    expect(kindOf(bytes(0xff, 0xd8, 0xff))).toBe("jpeg");
    expect(kindOf(new Uint8Array([...text("GIF89a"), 1, 0]))).toBe("gif");
    expect(kindOf(new Uint8Array([...text("RIFF"), 0, 0, 0, 0, ...text("WEBPVP8 ")]))).toBe("webp");
    expect(kindOf(ftyp("mif1", "avif"))).toBe("avif");
    expect(kindOf(ftyp("heic", "mif1"))).toBe("heic");
    expect(kindOf(ftyp("isom", "mp41"))).toBeUndefined();
    expect(kindOf(text("<?xml version='1.0'?><svg/>"))).toBe("svg");
    expect(kindOf(text("plain text"))).toBeUndefined();
  });

  test("refused with the reason", () => {
    const png = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    expect(refusalOf("a.png", 100, png)).toBeUndefined();
    expect(refusalOf("a.svg", 100, png)).toBe("svg");
    expect(refusalOf("a.img", 100, text("<svg/>"))).toBe("svg");
    expect(refusalOf("a.png", 0, png)).toBe("empty");
    expect(refusalOf("a.png", LIMIT_BYTES + 1, png)).toBe("too-large");
    expect(refusalOf("a.png", 100, text("not an image"))).toBe("kind");
    expect(refusalOf("a.heic", 100, ftyp("heic"))).toBe("heic");
  });
});

describe("the reason under the cards (issue #42)", () => {
  test("only a refusal shows one; choosing a look, picking, dropping or adjusting takes it away", () => {
    const rows: [Refusal | null, RefusalEvent, Refusal | null][] = [
      ["kind", { kind: "look" }, null],
      ["too-small", { kind: "look" }, null],
      ["svg", { kind: "pick" }, null],
      ["svg", { kind: "drop" }, null],
      ["undecodable", { kind: "adjust" }, null],
      [null, { kind: "look" }, null],
      [null, { kind: "refused", reason: "heic" }, "heic"],
      ["kind", { kind: "refused", reason: "too-large" }, "too-large"],
    ];
    for (const [current, event, after] of rows) expect(refusalAfter(current, event)).toBe(after);
  });
});

describe("ConciergeGlyph", () => {
  test("own is one of the looks; with no image it draws the owl", () => {
    expect(CONCIERGE_LOOKS).toContain("own");
    const own = renderToStaticMarkup(<ConciergeGlyph look="own" size={40} />);
    const owl = renderToStaticMarkup(<ConciergeGlyph look="owl" size={40} />);
    expect(own).toBe(owl);
  });

  test("the own image: the whole image in a square box, moved so the crop fills it", () => {
    const html = renderToStaticMarkup(
      <OwnGlyph image={{ src: "x://own.gif", info: { width: 400, height: 200, crop: { x: 0.75, y: 0.5, size: 0.5 } } }} size={20} />,
    );
    expect(html).toContain('class="bird-glyph concierge-glyph concierge-glyph-own"');
    expect(html).toContain("width:20px;height:20px");
    expect(html).toContain('src="x://own.gif"');
    expect(html).toContain("width:80px;height:40px;left:-50px;top:-10px");
  });

  test("what is drawn is decided in one place: the own image while it is there and draws, else the owl", () => {
    const image = { src: "x://own.gif", info: { width: 1, height: 1, crop: { x: 0.5, y: 0.5, size: 1 } } };
    const owl = shownConcierge("owl", null, null);
    expect(shownConcierge("own", image, null)).toEqual({ own: image });
    expect(shownConcierge("own", image, "x://older.gif")).toEqual({ own: image });
    expect(shownConcierge("own", image, "x://own.gif")).toEqual(owl);
    expect(shownConcierge("own", null, null)).toEqual(owl);
    expect(shownConcierge("owl", image, null)).toEqual(owl);
    expect(shownConcierge("penguin", image, null)).not.toEqual(owl);
  });
});
