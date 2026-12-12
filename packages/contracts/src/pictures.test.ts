// A picture's size as shown, read from its header at attach: each format, a phone photo turned by
// its EXIF orientation, and the headers it gives up on. Every header is made here.
import { describe, expect, test } from "vitest";
import { measure } from "./pictures.ts";

const bytes = (...parts: (number[] | string | Uint8Array)[]): Uint8Array =>
  Uint8Array.from(
    parts.flatMap((part) =>
      typeof part === "string"
        ? Array.from({ length: part.length }, (_, i) => part.charCodeAt(i))
        : Array.from(part),
    ),
  );
const be16 = (n: number): number[] => [(n >> 8) & 0xff, n & 0xff];
const be32 = (n: number): number[] => [...be16(Math.floor(n / 0x10000)), ...be16(n & 0xffff)];
const le16 = (n: number): number[] => [n & 0xff, (n >> 8) & 0xff];
const le24 = (n: number): number[] => [...le16(n & 0xffff), (n >> 16) & 0xff];

/** What `measure` reads of a file of these bytes. */
const sized = (type: string, file: Uint8Array) =>
  measure(type, (at, length) => file.subarray(at, at + length));

const chunk = (name: string, data: number[] = []): number[] =>
  Array.from(bytes(be32(data.length), name, data, [0, 0, 0, 0]));
const png = (width: number, height: number, ...before: number[][]): Uint8Array =>
  bytes(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    chunk("IHDR", [...be32(width), ...be32(height), 8, 2, 0, 0, 0]),
    ...before,
    chunk("IDAT", [1, 2, 3]),
  );

const segment = (marker: number, data: number[] | Uint8Array): number[] => [
  0xff,
  marker,
  ...be16(data.length + 2),
  ...Array.from(data),
];
const sof = (width: number, height: number): number[] =>
  segment(0xc0, [8, ...be16(height), ...be16(width), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
/** A TIFF block whose first IFD holds the orientation, in either byte order. */
const tiff = (orientation: number, little: boolean): number[] => {
  const u16 = little ? le16 : be16;
  const u32 = (n: number) => (little ? [...le16(n), 0, 0] : [0, 0, ...be16(n)]);
  return [
    ...(little ? [0x49, 0x49] : [0x4d, 0x4d]),
    ...u16(42),
    ...u32(8),
    ...u16(1),
    ...u16(0x0112),
    ...u16(3),
    ...u32(1),
    ...u16(orientation),
    0,
    0,
    ...u32(0),
  ];
};
/** A JPEG's APP1 EXIF block of that TIFF block. */
const exif = (orientation: number, little: boolean): number[] =>
  segment(0xe1, bytes("Exif\0\0", tiff(orientation, little)));
/** A TIFF block whose first IFD holds no orientation, as a macOS screenshot's: upright. */
const UNTURNED = [0x4d, 0x4d, ...be16(42), ...be32(8), ...be16(0), ...be32(0)];
const jpeg = (...segments: number[][]): Uint8Array =>
  bytes([0xff, 0xd8], ...segments, [0xff, 0xda, 0, 2]);
const JFIF = segment(0xe0, bytes("JFIF\0", [1, 1, 0, 0, 1, 0, 1, 0, 0]));

const webp = (kind: string, data: number[]): Uint8Array =>
  bytes("RIFF", [0, 0, 0, 0], "WEBP", kind, [0, 0, 0, 0], data);

describe("[A1.5.attachments.measure] a picture's size as shown, from its header", () => {
  test("each format gives the size a browser shows it at", () => {
    expect(sized("image/png", png(1280, 720))).toEqual({ width: 1280, height: 720 });
    expect(sized("image/jpeg", jpeg(JFIF, sof(800, 600)))).toEqual({ width: 800, height: 600 });
    expect(sized("image/gif", bytes("GIF89a", le16(320), le16(200)))).toEqual({
      width: 320,
      height: 200,
    });
    // Lossy: a key frame's start code, then 14 bits a side.
    expect(
      sized("image/webp", webp("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(640), ...le16(480)])),
    ).toEqual({ width: 640, height: 480 });
    // Lossless: 14 bits each of the width and the height less one, after its signature.
    const bits = (400 - 1) | ((300 - 1) << 14);
    expect(
      sized("image/webp", webp("VP8L", [0x2f, ...le16(bits & 0xffff), ...le16(bits >>> 16)])),
    ).toEqual({ width: 400, height: 300 });
    // Extended: the canvas, each side less one in 24 bits.
    expect(
      sized("image/webp", webp("VP8X", [0x10, 0, 0, 0, ...le24(1919), ...le24(1079)])),
    ).toEqual({ width: 1920, height: 1080 });
  });

  test("a phone photo turned by its EXIF orientation is as wide as it stands, in either byte order", () => {
    for (const little of [true, false]) {
      // Taken with the phone upright: 4032 × 3024 stored, turned a quarter to stand.
      expect(sized("image/jpeg", jpeg(exif(6, little), sof(4032, 3024)))).toEqual({
        width: 3024,
        height: 4032,
      });
      // Upside down is turned half: its sides stay.
      expect(sized("image/jpeg", jpeg(exif(3, little), sof(4032, 3024)))).toEqual({
        width: 4032,
        height: 3024,
      });
    }
  });

  test("a PNG with EXIF keeps its size while its orientation keeps its sides", () => {
    // A macOS screenshot's EXIF names no orientation.
    expect(sized("image/png", png(2880, 1800, chunk("eXIf", UNTURNED)))).toEqual({
      width: 2880,
      height: 1800,
    });
    for (const little of [true, false]) {
      for (const orientation of [1, 2, 3, 4]) {
        expect(
          sized("image/png", png(1280, 720, chunk("eXIf", tiff(orientation, little)))),
        ).toEqual({ width: 1280, height: 720 });
      }
      // A quarter turn: browsers differ on whether they apply it.
      for (const orientation of [5, 6, 7, 8]) {
        expect(
          sized("image/png", png(1280, 720, chunk("eXIf", tiff(orientation, little)))),
        ).toBeUndefined();
      }
    }
  });

  test("a header it cannot be sure of gives no size", () => {
    // Cut short in the frame's header, and in the EXIF block.
    expect(sized("image/jpeg", jpeg(JFIF, sof(800, 600)).subarray(0, 24))).toBeUndefined();
    expect(sized("image/jpeg", jpeg(exif(6, true), sof(800, 600)).subarray(0, 24))).toBeUndefined();
    expect(sized("image/png", png(1280, 720).subarray(0, 20))).toBeUndefined();
    expect(sized("image/gif", bytes("GIF89a", le16(320)))).toBeUndefined();
    // The image data before any frame, an orientation that is no orientation, and a block that
    // says EXIF but holds none.
    expect(sized("image/jpeg", jpeg(JFIF))).toBeUndefined();
    expect(sized("image/jpeg", jpeg(exif(9, true), sof(800, 600)))).toBeUndefined();
    expect(
      sized("image/jpeg", jpeg(segment(0xe1, bytes("Exif\0\0XX")), sof(8, 6))),
    ).toBeUndefined();
    // A side of nothing.
    expect(sized("image/png", png(0, 720))).toBeUndefined();
    // A PNG whose EXIF cannot be read, also one that starts as a JPEG's does, and a WebP that
    // carries EXIF.
    expect(sized("image/png", png(1280, 720, chunk("eXIf", [0x4d, 0x4d])))).toBeUndefined();
    expect(
      sized("image/png", png(1280, 720, chunk("eXIf", Array.from(bytes("Exif\0\0", UNTURNED))))),
    ).toBeUndefined();
    expect(
      sized("image/webp", webp("VP8X", [0x08, 0, 0, 0, ...le24(1919), ...le24(1079)])),
    ).toBeUndefined();
    // Any other file.
    expect(sized("application/octet-stream", png(1280, 720))).toBeUndefined();
  });
});
