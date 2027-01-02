// A one-colour PNG, a real picture for a file input.
import { crc32, deflateSync } from "node:zlib";

export function png(size = 64) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
    return out;
  };
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  const line = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, 0x80)]);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(Array(size).fill(line)))), chunk("IEND", Buffer.alloc(0))]);
}

export const picture = { name: "square.png", mimeType: "image/png", buffer: png() };
