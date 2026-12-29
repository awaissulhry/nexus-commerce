import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { EICAR } from '../../platform/files/scan/fake'
import { unreadForm } from '../../platform/files/scan/packed'
import { ScannerBrokeError, ScanNotFinishedError, ScannerUnavailableError } from '../../platform/files/scan/port'
import { clamdScanner, engineOf, instreamFrames, listOf, verdictOf } from './clamd'

/**
 * The ClamAV adapter against a made-up clamd on a loopback port (the protocol as clamd speaks it: z-commands ending in
 * NUL, INSTREAM chunks with a 4-byte big-endian length, a zero length at the end, a NUL-ended reply). No real scanner,
 * no network beyond 127.0.0.1.
 */

interface FakeClamd {
  readonly port: number
  readonly streams: Buffer[]
  versions: number
  close(): Promise<void>
}

const servers: Server[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise<void>((resolve) => server.close(() => resolve()))
})

/** A clamd that answers VERSION and INSTREAM; `mode` makes it slow, silent or strict about size. */
async function fakeClamd(mode: 'normal' | 'silent' | 'slow' | 'hangup' | 'ends' | { maxBytes: number } = 'normal'): Promise<FakeClamd> {
  const state = { streams: [] as Buffer[], versions: 0 }
  const server = createServer((socket: Socket) => {
    let buffer = Buffer.alloc(0)
    let command: string | null = null
    const body: Buffer[] = []
    let received = 0
    socket.on('error', () => undefined)
    socket.on('data', (data) => {
      buffer = Buffer.concat([buffer, data])
      if (command === null) {
        const end = buffer.indexOf(0)
        if (end < 0) return
        command = buffer.subarray(0, end).toString('latin1')
        buffer = buffer.subarray(end + 1)
        if (mode === 'silent') return
        if (mode === 'hangup') return void socket.destroy()
        if (command === 'zVERSION') {
          state.versions++
          return void socket.end('ClamAV 1.4.1/27450/Thu Oct 29 08:00:00 2026\0')
        }
      }
      if (mode === 'ends') return void socket.destroy()
      if (command !== 'zINSTREAM' || mode === 'slow') return
      while (buffer.length >= 4) {
        const length = buffer.readUInt32BE(0)
        if (length === 0) {
          const file = Buffer.concat(body)
          state.streams.push(file)
          return void socket.end(file.includes(Buffer.from(EICAR, 'latin1')) ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0')
        }
        if (buffer.length < 4 + length) return
        body.push(buffer.subarray(4, 4 + length))
        received += length
        buffer = buffer.subarray(4 + length)
        if (typeof mode === 'object' && received > mode.maxBytes) return void socket.end('INSTREAM size limit exceeded. ERROR\0')
      }
    })
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  return {
    port: (server.address() as AddressInfo).port,
    streams: state.streams,
    get versions() {
      return state.versions
    },
    set versions(value) {
      state.versions = value
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

describe('clamd INSTREAM', () => {
  it('sends the file in chunks and reads CLEAN, with the engine from VERSION', async () => {
    const clamd = await fakeClamd()
    const scanner = clamdScanner({ host: '127.0.0.1', port: clamd.port })
    const bytes = Buffer.alloc(200_000, 7)
    expect(await scanner.scan(bytes)).toEqual({ verdict: 'CLEAN', engine: 'ClamAV 1.4.1/27450' })
    expect(clamd.streams[0]!.equals(bytes)).toBe(true)
  })

  it('reads INFECTED with the signature name', async () => {
    const clamd = await fakeClamd()
    const scanner = clamdScanner({ host: '127.0.0.1', port: clamd.port })
    expect(await scanner.scan(Buffer.from(EICAR, 'latin1'))).toEqual({ verdict: 'INFECTED', engine: 'ClamAV 1.4.1/27450', finding: 'Eicar-Test-Signature' })
  })

  it('reads a size refusal as FAILED, in words', async () => {
    const clamd = await fakeClamd({ maxBytes: 100_000 })
    const scanner = clamdScanner({ host: '127.0.0.1', port: clamd.port })
    expect(await scanner.scan(Buffer.alloc(300_000, 1))).toEqual({ verdict: 'FAILED', engine: 'ClamAV 1.4.1/27450', finding: 'The file is larger than the scanner takes.' })
  })

  it('asks the version once per 10 minutes', async () => {
    const clamd = await fakeClamd()
    let now = 0
    const scanner = clamdScanner({ host: '127.0.0.1', port: clamd.port, now: () => now })
    await scanner.scan(Buffer.from('a'))
    await scanner.scan(Buffer.from('b'))
    now += 10 * 60_000
    await scanner.scan(Buffer.from('c'))
    expect(clamd.versions).toBe(2)
    // When its list was made is asked afresh: a new one may be there.
    expect(await scanner.listMadeAt!()).toEqual(new Date('2026-10-29T08:00:00Z'))
    expect(clamd.versions).toBe(3)
  })

  it('a scanner that is not there is unavailable, never clean', async () => {
    const clamd = await fakeClamd()
    await clamd.close()
    servers.length = 0
    const scanner = clamdScanner({ host: '127.0.0.1', port: clamd.port, connectTimeoutMs: 500 })
    await expect(scanner.scan(Buffer.from('a'))).rejects.toBeInstanceOf(ScannerUnavailableError)
  })

  it('a scanner that hangs up without an answer is unavailable', async () => {
    const clamd = await fakeClamd('hangup')
    const scanner = clamdScanner({ host: '127.0.0.1', port: clamd.port })
    await expect(scanner.scan(Buffer.from('a'))).rejects.toBeInstanceOf(ScannerUnavailableError)
    // It said its version and ended with the file in its hands: that is told apart.
    const ends = await fakeClamd('ends')
    await expect(clamdScanner({ host: '127.0.0.1', port: ends.port }).scan(Buffer.from('a'))).rejects.toBeInstanceOf(ScannerBrokeError)
    await expect(scanner.scan(Buffer.from('a'))).rejects.not.toBeInstanceOf(ScannerBrokeError)
  })

  it('a scan that does not finish in its time says so, also in a time of its own; a scanner that does not even say its version is unavailable', async () => {
    const slow = await fakeClamd('slow')
    const scanner = clamdScanner({ host: '127.0.0.1', port: slow.port, scanTimeoutMs: 200 })
    await expect(scanner.scan(Buffer.from('a'))).rejects.toThrow(new ScanNotFinishedError('The scanner did not finish within 1 s.'))
    await expect(clamdScanner({ host: '127.0.0.1', port: slow.port }).scan(Buffer.from('a'), 200)).rejects.toBeInstanceOf(ScanNotFinishedError)
    const silent = await fakeClamd('silent')
    await expect(clamdScanner({ host: '127.0.0.1', port: silent.port, scanTimeoutMs: 200 }).scan(Buffer.from('a'))).rejects.toBeInstanceOf(ScannerUnavailableError)
  })
})

/** One part of a packed file: its own head, or the line of the list about it. */
function head(kind: 'part' | 'entry', { method = 8, size = 68, version = 20 } = {}): Buffer {
  const [length, needs, how, sizes] = kind === 'part' ? [30, 4, 8, 18] : [46, 6, 10, 20]
  const bytes = Buffer.alloc(length)
  bytes.write(kind === 'part' ? 'PK\u0003\u0004' : 'PK\u0001\u0002', 'latin1')
  bytes.writeUInt16LE(version, needs)
  bytes.writeUInt16LE(method, how)
  bytes.writeUInt32LE(size, sizes)
  bytes.writeUInt32LE(size, sizes + 4)
  return bytes
}
function longEnd(): Buffer {
  const bytes = Buffer.alloc(56)
  bytes.write('PK\u0006\u0006', 'latin1')
  bytes.writeUInt32LE(44, 4)
  return bytes
}

describe('a packed file in a form that the scanner does not read', () => {
  const LONG = 0xffffffff
  it('is never clean; an ordinary one is', async () => {
    const clamd = await fakeClamd()
    const scanner = clamdScanner({ host: '127.0.0.1', port: clamd.port })
    expect(await scanner.scan(Buffer.concat([head('part'), head('entry')]))).toEqual({ verdict: 'CLEAN', engine: 'ClamAV 1.4.1/27450' })
    expect(await scanner.scan(head('part', { size: LONG, version: 45 }))).toMatchObject({ verdict: 'FAILED', finding: expect.stringContaining('cannot read') })
  })

  it('one in the long form goes to the scanner in the ordinary form, so that it is truly read', async () => {
    const clamd = await fakeClamd()
    const scanner = clamdScanner({ host: '127.0.0.1', port: clamd.port })
    // One stored part, as a program writes it that always uses the long form.
    const made = (text: Buffer) => {
      const size = Buffer.alloc(16)
      size.writeBigUInt64LE(BigInt(text.length), 0)
      size.writeBigUInt64LE(BigInt(text.length), 8)
      const part = head('part', { method: 0, size: 0xffffffff, version: 45 })
      part.writeUInt16LE(1, 26)
      part.writeUInt16LE(20, 28)
      const line = head('entry', { method: 0, size: text.length, version: 45 })
      line.writeUInt16LE(1, 28)
      const end = Buffer.alloc(22)
      end.write('PK\u0005\u0006', 'latin1')
      end.writeUInt16LE(1, 8)
      end.writeUInt16LE(1, 10)
      end.writeUInt32LE(47, 12)
      end.writeUInt32LE(51 + text.length, 16)
      return Buffer.concat([part, Buffer.from('a'), Buffer.from([1, 0, 16, 0]), size, text, line, Buffer.from('a'), end])
    }
    // As it came, for what stands around the parts; then in the ordinary form, for what is packed.
    const file = made(Buffer.from('plain letters'))
    expect(await scanner.scan(file)).toMatchObject({ verdict: 'CLEAN' })
    expect(clamd.streams.map((stream) => stream.length)).toEqual([file.length, file.length - 20])
    expect(await scanner.scan(made(Buffer.from(EICAR, 'latin1')))).toMatchObject({ verdict: 'INFECTED' })
  })

  it('is known by its long sizes, its long end or its packer, wherever in the file that stands', () => {
    const before = Buffer.from('letters before it')
    for (const form of [head('part', { size: LONG }), head('entry', { size: LONG }), head('part', { method: 14, version: 63 }), head('entry', { method: 95, version: 63 }), longEnd()]) expect(unreadForm(Buffer.concat([before, form, before]))).toBe(true)
    for (const method of [0, 8, 9, 12]) expect(unreadForm(Buffer.concat([head('part', { method }), head('entry', { method })]))).toBe(false)
  })

  it('leaves every other file to the scanner, also one that ends in the middle', () => {
    const chance = Buffer.alloc(40, 0x91)
    chance.write('PK\u0003\u0004', 'latin1')
    expect([Buffer.alloc(0), Buffer.from('%PDF-1.7 plain'), Buffer.alloc(200_000), chance, head('part', { size: LONG }).subarray(0, 20), longEnd().subarray(0, 30)].map(unreadForm)).toEqual([false, false, false, false, false, false])
  })
})

describe('the protocol pieces', () => {
  it('frames a file: the command, 64 KiB chunks with their length, a zero length', () => {
    const frames = instreamFrames(Buffer.alloc(70_000, 2))
    expect(frames[0]!.toString('latin1')).toBe('zINSTREAM\0')
    expect(frames[1]!.readUInt32BE(0)).toBe(65_536)
    expect(frames[2]!.length).toBe(65_536)
    expect(frames[3]!.readUInt32BE(0)).toBe(70_000 - 65_536)
    expect(frames.at(-1)!.equals(Buffer.alloc(4))).toBe(true)
  })

  it('reads the replies', () => {
    expect(engineOf('ClamAV 1.4.1/27450/Thu Oct 29 08:00:00 2026')).toBe('ClamAV 1.4.1/27450')
    expect(engineOf('ClamAV 1.4.1')).toBe('ClamAV 1.4.1')
    expect(['ClamAV 1.4.1/27450/Thu Oct 29 08:00:00 2026', 'ClamAV 1.4.7/28210/Tue Dec  1 06:26:32 2026', 'ClamAV 1.4.1', 'ClamAV 1.4.1/27450/soon'].map((reply) => listOf(reply)?.toISOString() ?? null)).toEqual(['2026-10-29T08:00:00.000Z', '2026-12-01T06:26:32.000Z', null, null])
    expect(verdictOf('stream: OK', 'e')).toEqual({ verdict: 'CLEAN', engine: 'e' })
    expect(verdictOf('stream: Win.Test.EICAR_HDB-1 FOUND', 'e')).toEqual({ verdict: 'INFECTED', engine: 'e', finding: 'Win.Test.EICAR_HDB-1' })
    // Over a limit of the scanner's own: not read to its end, so neither clean nor a virus.
    expect(verdictOf('stream: Heuristics.Limits.Exceeded.MaxFileSize FOUND', 'e')).toEqual({ verdict: 'FAILED', engine: 'e', finding: 'The file holds more than the scanner can read to its end.' })
    // A packed file with a password: nobody could look into it.
    expect(verdictOf('stream: Heuristics.Encrypted.Zip FOUND', 'e')).toMatchObject({ verdict: 'FAILED', finding: expect.stringContaining('has a password') })
    expect(verdictOf('Can\'t allocate memory ERROR', 'e')).toMatchObject({ verdict: 'FAILED', finding: expect.stringContaining('allocate memory') })
  })
})
