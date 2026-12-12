// The pictures TTasks shows (PNG, JPEG, GIF and WebP), known by their first bytes, and the size
// each is shown at, read from its header. Storage reads the size when a picture is attached, and
// the page reads it from the bytes it holds of a picture being written, so a picture has its box
// before its bytes arrive. A size it cannot be sure of is none: the picture then gets a fixed frame.
//
// A browser turns a JPEG by its EXIF orientation, so a JPEG's size is read after it. Browsers
// differ on whether they turn a PNG by its EXIF, so a PNG keeps its size only for an orientation
// that keeps its sides (1 to 4, as every macOS screenshot has). A WebP that carries EXIF has none.

/** The size a picture is shown at, in pixels. */
export interface Pixels {
  readonly width: number;
  readonly height: number;
}

/** Up to `length` bytes of the file from `at`: fewer at its end. */
export type ReadAt = (at: number, length: number) => Uint8Array;

/** The largest side a row keeps: what a PNG's header can say. */
const MAX_SIDE = 2 ** 31 - 1;

/** The most segments or chunks read before the picture's size: past them it has none. */
const MAX_STEPS = 256;

/** The most bytes of a picture's EXIF read for its orientation. */
const EXIF_BYTES = 64 * 1024;

const u16be = (b: Uint8Array, at: number): number => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const u16le = (b: Uint8Array, at: number): number => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const u24le = (b: Uint8Array, at: number): number => u16le(b, at) | ((b[at + 2] ?? 0) << 16);
const u32be = (b: Uint8Array, at: number): number => u16be(b, at) * 0x10000 + u16be(b, at + 2);
const u32le = (b: Uint8Array, at: number): number => u16le(b, at) + u16le(b, at + 2) * 0x10000;
const ascii = (b: Uint8Array, at: number, text: string): boolean =>
  b.length >= at + text.length &&
  Array.from({ length: text.length }, (_, i) => text.charCodeAt(i)).every(
    (code, i) => b[at + i] === code,
  );

/** The media types of the pictures shown, by their first bytes. */
const PICTURES: readonly { readonly type: string; readonly test: (head: Uint8Array) => boolean }[] =
  [
    {
      type: "image/png",
      test: (h) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => h[i] === b),
    },
    { type: "image/jpeg", test: (h) => h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff },
    { type: "image/gif", test: (h) => ascii(h, 0, "GIF87a") || ascii(h, 0, "GIF89a") },
    { type: "image/webp", test: (h) => ascii(h, 0, "RIFF") && ascii(h, 8, "WEBP") },
  ];

/** Whether `type` is one of the pictures shown. SVG and HEIC are files. */
export const isPictureType = (type: string): boolean => PICTURES.some((p) => p.type === type);

/** The bytes a picture's type is known by. */
export const TYPE_BYTES = 16;

/** A picture's media type by its first TYPE_BYTES bytes, or none for any other file. */
export const pictureType = (head: Uint8Array): string | undefined =>
  PICTURES.find((p) => p.test(head))?.type;

const pixels = (width: number, height: number): Pixels | undefined =>
  width >= 1 && height >= 1 && width <= MAX_SIDE && height <= MAX_SIDE
    ? { width, height }
    : undefined;

/** The size a picture of `type` is shown at, or none when its header does not say it for sure. */
export function measure(type: string, read: ReadAt): Pixels | undefined {
  switch (type) {
    case "image/png":
      return png(read);
    case "image/jpeg":
      return jpeg(read);
    case "image/gif": {
      const head = read(0, 10);
      return head.length < 10 ? undefined : pixels(u16le(head, 6), u16le(head, 8));
    }
    case "image/webp":
      return webp(read(0, 30));
    default:
      return undefined;
  }
}

/** IHDR's size, unless an eXIf chunk before the image data may swap its sides. */
function png(read: ReadAt): Pixels | undefined {
  const head = read(8, 16);
  if (head.length < 16 || !ascii(head, 4, "IHDR")) return undefined;
  const size = pixels(u32be(head, 8), u32be(head, 12));
  let at = 8 + 12 + u32be(head, 0);
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const chunk = read(at, 8);
    if (chunk.length < 8) return undefined;
    if (ascii(chunk, 4, "IDAT")) return size;
    const length = u32be(chunk, 0);
    if (ascii(chunk, 4, "eXIf")) {
      const orientation = exifOrientation(read(at + 8, Math.min(length, EXIF_BYTES)));
      if (orientation === undefined || orientation >= 5) return undefined;
    }
    at += 12 + length;
  }
  return undefined;
}

/** The frame's size from the first SOF marker, turned by the EXIF orientation before it. */
function jpeg(read: ReadAt): Pixels | undefined {
  let at = 2;
  let turned = false;
  let exifSeen = false;
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const head = read(at, 4);
    if (head.length < 2 || head[0] !== 0xff) return undefined;
    const marker = head[1] ?? 0;
    // Fill bytes before a marker.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // Markers without a length.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    // The image data or its end before any frame: no size.
    if (marker === 0xda || marker === 0xd9 || head.length < 4) return undefined;
    const length = u16be(head, 2);
    if (length < 2) return undefined;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const frame = read(at + 5, 4);
      if (frame.length < 4) return undefined;
      const height = u16be(frame, 0);
      const width = u16be(frame, 2);
      return turned ? pixels(height, width) : pixels(width, height);
    }
    if (marker === 0xe1 && !exifSeen) {
      const body = read(at + 4, Math.min(length - 2, EXIF_BYTES));
      if (ascii(body, 0, "Exif\0\0")) {
        exifSeen = true;
        const orientation = exifOrientation(body.subarray(6));
        if (orientation === undefined) return undefined;
        turned = orientation >= 5;
      }
    }
    at += 2 + length;
  }
  return undefined;
}

/** The orientation (1 to 8) in a TIFF block's first IFD: 1 without one, none when unreadable. */
function exifOrientation(tiff: Uint8Array): number | undefined {
  const little = ascii(tiff, 0, "II");
  if (!little && !ascii(tiff, 0, "MM")) return undefined;
  const u16 = little ? u16le : u16be;
  const u32 = little ? u32le : u32be;
  if (tiff.length < 8 || u16(tiff, 2) !== 42) return undefined;
  const ifd = u32(tiff, 4);
  if (ifd + 2 > tiff.length) return undefined;
  const count = u16(tiff, ifd);
  for (let i = 0; i < count; i += 1) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.length) return undefined;
    if (u16(tiff, entry) !== 0x0112) continue;
    const value = u16(tiff, entry + 8);
    return u16(tiff, entry + 2) === 3 && value >= 1 && value <= 8 ? value : undefined;
  }
  return 1;
}

/** The canvas of a simple lossy, lossless or extended WebP; none for one that carries EXIF. */
function webp(head: Uint8Array): Pixels | undefined {
  if (ascii(head, 12, "VP8 ")) {
    if (head.length < 30 || head[23] !== 0x9d || head[24] !== 0x01 || head[25] !== 0x2a) {
      return undefined;
    }
    return pixels(u16le(head, 26) & 0x3fff, u16le(head, 28) & 0x3fff);
  }
  if (ascii(head, 12, "VP8L")) {
    if (head.length < 25 || head[20] !== 0x2f) return undefined;
    const bits = u32le(head, 21);
    return pixels((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  if (ascii(head, 12, "VP8X")) {
    if (head.length < 30 || ((head[20] ?? 0) & 0x08) !== 0) return undefined;
    return pixels(u24le(head, 24) + 1, u24le(head, 27) + 1);
  }
  return undefined;
}
