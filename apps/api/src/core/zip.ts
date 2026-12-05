import { promisify } from "node:util";
import { crc32, deflateRaw } from "node:zlib";

const deflate = promisify(deflateRaw);
/** These are packed already. */
const PACKED = /\.(png|jpe?g|webp|gif|avif|mp[34]|m4a|webm|ogg|zip|docx|xlsx|pptx|woff2?)$/i;
const LIMIT = 0xffff_ffff;

export interface ZipEntry {
  name: string;
  data: () => string | Buffer;
  at?: Date;
}

/** A zip file, made one entry at a time so a big one never sits in memory. */
export async function* zip(entries: Iterable<ZipEntry>): AsyncGenerator<Buffer> {
  const directory: Buffer[] = [];
  const names = new Set<string>();
  let offset = 0;
  for (const entry of entries) {
    const raw = entry.data();
    const data = typeof raw === "string" ? Buffer.from(raw) : raw;
    const packed = PACKED.test(entry.name) || data.length < 64 ? data : await deflate(data);
    const [stem, extension] = [entry.name.replace(/\.[^./]*$/, ""), /\.[^./]*$/.exec(entry.name)?.[0] ?? ""];
    let unique = entry.name;
    for (let n = 2; names.has(unique.toLowerCase()); n++) unique = `${stem} ${n}${extension}`;
    names.add(unique.toLowerCase());
    const name = Buffer.from(unique);
    const at = entry.at ?? new Date();
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0);
    head.writeUInt16LE(0x0800, 2); // names are UTF-8
    head.writeUInt16LE(packed === data ? 0 : 8, 4);
    head.writeUInt16LE((at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1), 6);
    head.writeUInt16LE((Math.max(0, at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(), 8);
    head.writeUInt32LE(crc32(data), 10);
    head.writeUInt32LE(packed.length, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt16LE(name.length, 22);
    const start = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), head, name]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    directory.push(Buffer.concat([Buffer.from("PK\x01\x02\x14\x00", "latin1"), head, tail.subarray(0, 14), name]));
    offset += start.length + packed.length;
    if (offset > LIMIT || names.size > 65_000) throw new Error("There is too much for one zip file");
    yield start;
    yield packed;
  }
  const list = Buffer.concat(directory);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(directory.length, 4);
  end.writeUInt16LE(directory.length, 6);
  end.writeUInt32LE(list.length, 8);
  end.writeUInt32LE(offset, 12);
  yield Buffer.concat([list, Buffer.from("PK\x05\x06", "latin1"), end]);
}
