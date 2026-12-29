import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { EICAR } from '../../platform/files/scan/fake'
import { largestInside, MOST_INSIDE } from '../../platform/files/scan/packed'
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

/** A packed file whose list says that it holds parts of these sizes; the parts themselves are left out. */
function packed(sizes: readonly number[], comment = ''): Buffer {
  const entries = sizes.map((size, n) => {
    const name = `part-${n}.xml`
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt32LE(size, 24)
    entry.writeUInt16LE(name.length, 28)
    return Buffer.concat([entry, Buffer.from(name)])
  })
  const list = Buffer.concat(entries)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(sizes.length, 10)
  end.writeUInt32LE(list.length, 12)
  end.writeUInt32LE(4, 16)
  end.writeUInt16LE(comment.length, 20)
  return Buffer.concat([Buffer.from('PK\u0003\u0004'), list, end, Buffer.from(comment)])
}

describe('a packed file with a part that the scanner reads only in part', () => {
  it('is never clean, though the scanner says so; an ordinary document is', async () => {
    const clamd = await fakeClamd()
    const scanner = clamdScanner({ host: '127.0.0.1', port: clamd.port })
    expect(await scanner.scan(packed([900, MOST_INSIDE, 12]))).toEqual({ verdict: 'CLEAN', engine: 'ClamAV 1.4.1/27450' })
    expect(await scanner.scan(packed([900, MOST_INSIDE + 1, 12]))).toEqual({ verdict: 'FAILED', engine: 'ClamAV 1.4.1/27450', finding: 'The file holds more than the scanner can read to its end.' })
  })

  it('reads the list of any packed file, also behind a comment, and leaves the others to the scanner', () => {
    expect([largestInside(packed([5, 70, 6])), largestInside(packed([8], 'a comment of its maker')), largestInside(packed([0xffffffff])), largestInside(packed([]))]).toEqual([70, 8, 0xffffffff, 0])
    expect([Buffer.alloc(0), Buffer.from('%PDF-1.7 plain'), Buffer.alloc(200_000), packed([5]).subarray(8), Buffer.concat([packed([5]).subarray(0, 20), packed([5]).subarray(-22)])].map(largestInside)).toEqual([null, null, null, null, null])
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
    expect(verdictOf('Can\'t allocate memory ERROR', 'e')).toMatchObject({ verdict: 'FAILED', finding: expect.stringContaining('allocate memory') })
  })
})
