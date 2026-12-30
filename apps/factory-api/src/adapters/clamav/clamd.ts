import { said, saidAlways } from '@nexus/factory-domain/core/errors'
import { createConnection, type Socket } from 'node:net'
import { ordinaryForm, unreadForm } from '../../platform/files/scan/packed'
import { ScannerBrokeError, ScanNotFinishedError, ScannerUnavailableError, type ScanVerdict, type VirusScanner } from '../../platform/files/scan/port'

/**
 * The ClamAV adapter (PLT-245; B-W2a-42): clamd's own protocol over TCP, with no npm package (node:net only).
 *
 *   zVERSION\0                       → "ClamAV 1.4.1/27450/<signature date>\0": the engine and signature version, kept
 *                                       as the file's scanEngine ("ClamAV 1.4.1/27450"); asked again every 10 minutes
 *   zINSTREAM\0 <len><bytes>… <0000> → "stream: OK\0" (CLEAN) | "stream: <signature> FOUND\0" (INFECTED) |
 *                                       "… ERROR\0" (FAILED: "INSTREAM size limit exceeded" when the file is larger than
 *                                       clamd's StreamMaxLength, an archive it cannot open…)
 * Each chunk is a 4-byte big-endian length and its bytes (64 KiB chunks); a zero length ends the stream.
 *
 * The scanner is platform infrastructure (a ClamAV container in the API's private network, one per environment), not a
 * tenant's integration account: it is called directly from here, like the KMS key provider, without an IntegrationCall
 * row. A connection that is refused, cannot be made in `connectTimeoutMs` or closes without an answer throws
 * ScannerUnavailableError (the file stays held); a scan that does not finish in its time throws ScanNotFinishedError. A file that goes over a limit of
 * the scanner's own (`AlertExceedsMax`, infra/factory/server/compose.yml) is FAILED: it was not read to its end, so it is not clean.
 */

export interface ClamdOptions {
  readonly host: string
  readonly port: number
  /** Default 5 s. */
  readonly connectTimeoutMs?: number
  /** Default 30 s, for one file. */
  readonly scanTimeoutMs?: number
  /** Tests: the clock of the version cache. */
  readonly now?: () => number
}

const CHUNK = 64 * 1024
const VERSION_TTL_MS = 10 * 60_000
const MAX_REPLY = 4096
/** Never clean: a part of it was not read. */
const TOO_MUCH_INSIDE = 'The file holds more than the scanner can read to its end.'
/** Never clean: nobody looked into it. */
const NOT_READ = saidAlways('The file is packed in a form that the scanner cannot read. Pack it again, or send what is in it.', 'Il file è compresso in un modo che il controllo dei virus non legge. Comprimerlo di nuovo, o mandare ciò che c’è dentro.')
const LOCKED = saidAlways('The packed file has a password, so the scanner cannot look into it. Send it without one.', 'Il file compresso ha una password, quindi il controllo dei virus non ci può guardare. Mandarlo senza.')

/** One command on a fresh connection: the reply up to its NUL (or the end of the stream). */
function exchange(options: ClamdOptions, write: (socket: Socket) => void, patienceMs?: number): Promise<string> {
  const connectTimeoutMs = options.connectTimeoutMs ?? 5_000
  const scanTimeoutMs = patienceMs ?? options.scanTimeoutMs ?? 30_000
  return new Promise<string>((resolve, reject) => {
    const socket = createConnection({ host: options.host, port: options.port })
    const chunks: Buffer[] = []
    let size = 0
    let connected = false
    let settled = false
    const done = (error: Error | null, reply?: string) => {
      if (settled) return
      settled = true
      clearTimeout(connectTimer)
      clearTimeout(scanTimer)
      socket.destroy()
      if (error) reject(error)
      else resolve(reply ?? '')
    }
    const connectTimer = setTimeout(() => done(new ScannerUnavailableError(`The virus scanner did not answer within ${connectTimeoutMs} ms.`)), connectTimeoutMs)
    let scanTimer: ReturnType<typeof setTimeout> | undefined
    socket.on('connect', () => {
      connected = true
      clearTimeout(connectTimer)
      scanTimer = setTimeout(() => done(new ScanNotFinishedError(`The scanner did not finish within ${Math.max(1, Math.round(scanTimeoutMs / 1000))} s.`)), scanTimeoutMs)
      try {
        write(socket)
      } catch (error) {
        done(error as Error)
      }
    })
    socket.on('data', (data: Buffer) => {
      chunks.push(data)
      size += data.length
      const all = Buffer.concat(chunks)
      const end = all.indexOf(0)
      if (end >= 0) done(null, all.subarray(0, end).toString('utf8').trim())
      else if (size > MAX_REPLY) done(new ScannerUnavailableError('The virus scanner gave an answer it should not.'))
    })
    socket.on('end', () => done(chunks.length > 0 ? null : new ScannerBrokeError('The virus scanner closed the connection without an answer.'), Buffer.concat(chunks).toString('utf8').replace(/\0+$/, '').trim()))
    socket.on('error', (error: NodeJS.ErrnoException) => {
      const said = `The virus scanner is not reachable (${error.code ?? error.name}).`
      done(connected && chunks.length > 0 ? null : connected ? new ScannerBrokeError(said) : new ScannerUnavailableError(said), Buffer.concat(chunks).toString('utf8').trim())
    })
  })
}

/** The engine from a VERSION reply: "ClamAV 1.4.1/27450/Wed Oct 29 08:00:00 2026" → "ClamAV 1.4.1/27450". */
export function engineOf(reply: string): string {
  const parts = reply.trim().split('/')
  const engine = parts.length >= 2 ? `${parts[0]}/${parts[1]}` : parts[0] ?? ''
  return engine.trim().slice(0, 80) || 'ClamAV'
}

/** When its list of viruses was made, from the same reply (the container's clock is UTC); null when it names none. */
export function listOf(reply: string): Date | null {
  const at = Date.parse(`${reply.trim().split('/')[2]?.replace(/\s+/g, ' ') ?? ''} UTC`)
  return Number.isNaN(at) ? null : new Date(at)
}

/** What an INSTREAM reply says about the file. */
export function verdictOf(reply: string, engine: string): ScanVerdict {
  const text = reply.trim()
  if (/^stream: OK$/i.test(text)) return { verdict: 'CLEAN', engine }
  const found = /^stream: (.+) FOUND$/i.exec(text)
  if (found && /^Heuristics\.Limits\.Exceeded/i.test(found[1]!)) return { verdict: 'FAILED', engine, finding: TOO_MUCH_INSIDE }
  if (found && /^Heuristics\.Encrypted\./i.test(found[1]!)) return { verdict: 'FAILED', engine, finding: LOCKED }
  if (found) return { verdict: 'INFECTED', engine, finding: found[1]!.trim().slice(0, 200) }
  if (/size limit exceeded/i.test(text)) return { verdict: 'FAILED', engine, finding: said('The file is larger than the scanner takes.', 'Il file è troppo grande per il controllo dei virus.') }
  return { verdict: 'FAILED', engine, finding: `The scanner could not read this file (${text.replace(/\s*ERROR$/i, '').slice(0, 160) || 'no answer'}).` }
}

/** The stream of a file: `zINSTREAM\0`, the chunks, the zero length. */
export function instreamFrames(bytes: Uint8Array): Buffer[] {
  const frames: Buffer[] = [Buffer.from('zINSTREAM\0', 'latin1')]
  for (let at = 0; at < bytes.byteLength; at += CHUNK) {
    const chunk = bytes.subarray(at, Math.min(at + CHUNK, bytes.byteLength))
    const length = Buffer.alloc(4)
    length.writeUInt32BE(chunk.byteLength, 0)
    frames.push(length, Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength))
  }
  frames.push(Buffer.alloc(4))
  return frames
}

export function clamdScanner(options: ClamdOptions): VirusScanner {
  const now = options.now ?? Date.now
  let version: { engine: string; list: Date | null; at: number } | null = null
  const said = async (patienceMs?: number, afresh = false): Promise<{ engine: string; list: Date | null }> => {
    if (!afresh && version && now() - version.at < VERSION_TTL_MS) return version
    try {
      const reply = await exchange(options, (socket) => socket.write('zVERSION\0'), patienceMs)
      version = { engine: engineOf(reply), list: listOf(reply), at: now() }
    } catch (error) {
      // It has no file yet, so no file is why.
      throw error instanceof ScannerUnavailableError && !(error instanceof ScannerBrokeError) ? error : new ScannerUnavailableError('The virus scanner did not say its version.')
    }
    return version
  }
  return {
    kind: 'clamav',
    // Asked afresh each time: the doors for files from outside wait for a new list (platform/files/scan/watch.ts).
    listMadeAt: async (patienceMs) => (await said(patienceMs, true)).list,
    async scan(bytes, patienceMs) {
      const { engine: name } = await said(patienceMs)
      const ordinary = unreadForm(bytes) ? ordinaryForm(bytes) : null
      if (unreadForm(ordinary ?? bytes)) return { verdict: 'FAILED', engine: name, finding: NOT_READ }
      const ask = async (what: Uint8Array): Promise<ScanVerdict> =>
        verdictOf(
          await exchange(
            options,
            (socket) => {
              for (const frame of instreamFrames(what)) socket.write(frame)
            },
            patienceMs,
          ),
          name,
        )
      // In the ordinary form what is packed is seen; as it came, everything around it.
      const asItCame = await ask(bytes)
      return ordinary && asItCame.verdict === 'CLEAN' ? ask(ordinary) : asItCame
    },
  }
}
