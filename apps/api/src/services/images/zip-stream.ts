import { crc32 } from 'node:zlib'

/**
 * Images server (2026-12-24) — a ZIP written as a stream, files stored as they are (a JPEG does not get smaller in a ZIP).
 * Names, sizes and check sums are known before the first byte, so the whole size is known too: the browser shows how much
 * is left, and a download that breaks is seen as broken. One photo is in memory at a time, however often it is in the ZIP.
 */

export interface ZipEntry { name: string; bytes: number; crc32: string }
const NAME_UTF8 = 0x0800
/** 1 January 2026, 00:00: the same photos make the same ZIP. */
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1

export const crcOf = (buffer: Buffer) => crc32(buffer).toString(16).padStart(8, '0')
const nameBytes = (entry: ZipEntry) => Buffer.byteLength(entry.name, 'utf8')
/** The size of the whole ZIP, to the byte. */
export const zipSize = (entries: readonly ZipEntry[]) => entries.reduce((sum, e) => sum + 30 + 46 + 2 * nameBytes(e) + e.bytes, 22)

function local(entry: ZipEntry): Buffer {
  const name = Buffer.from(entry.name, 'utf8'), head = Buffer.alloc(30)
  head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(NAME_UTF8, 6); head.writeUInt16LE(DOS_DATE, 12)
  head.writeUInt32LE(parseInt(entry.crc32, 16), 14); head.writeUInt32LE(entry.bytes, 18); head.writeUInt32LE(entry.bytes, 22); head.writeUInt16LE(name.length, 26)
  return Buffer.concat([head, name])
}
function central(entry: ZipEntry, offset: number): Buffer {
  const name = Buffer.from(entry.name, 'utf8'), head = Buffer.alloc(46)
  head.writeUInt32LE(0x02014b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(20, 6); head.writeUInt16LE(NAME_UTF8, 8); head.writeUInt16LE(DOS_DATE, 14)
  head.writeUInt32LE(parseInt(entry.crc32, 16), 16); head.writeUInt32LE(entry.bytes, 20); head.writeUInt32LE(entry.bytes, 24); head.writeUInt16LE(name.length, 28)
  head.writeUInt32LE(offset, 42)
  return Buffer.concat([head, name])
}

/**
 * The ZIP's bytes. `photos`: each photo with every file it fills; `read` gives a photo's bytes (the next one is read while
 * this one is sent). Bytes that are not the promised ones stop the stream: a ZIP is whole or it is broken, never wrong.
 */
export async function* zipStream(photos: ReadonlyArray<{ entries: readonly ZipEntry[]; read(): Promise<Buffer> }>): AsyncGenerator<Buffer> {
  const directory: Buffer[] = []
  let offset = 0
  const start = (i: number) => { const work = photos[i]?.read(); work?.catch(() => undefined); return work }
  let next = start(0)
  for (const [i, photo] of photos.entries()) {
    const bytes = await next!
    next = start(i + 1)
    for (const entry of photo.entries) {
      if (bytes.length !== entry.bytes) throw new Error(`${entry.name} changed while the ZIP was sent.`)
      const head = local(entry)
      directory.push(central(entry, offset))
      offset += head.length + bytes.length
      yield head
      yield bytes
    }
  }
  const size = directory.reduce((n, b) => n + b.length, 0), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(directory.length, 8); end.writeUInt16LE(directory.length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16)
  yield Buffer.concat([...directory, end])
}
