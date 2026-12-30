import { createHash } from 'node:crypto'
import { xmlInside, xmlText } from '@nexus/factory-domain/payables/from-file/bytes'
import type { NotRead } from '@nexus/factory-domain/payables/from-file/rules'
import { FatturaPaReadError, readFatturaPa, type ReceivedFatturaPa } from '@nexus/factory-domain/payables/fatturapa'
import { unzipEntry, zipEntries } from '../../../platform/imports/sheet'

/**
 * What a person drops on "From a file…": e-invoices as they are saved or as the accountant sends them, one by one (.xml, .p7m) or many in a ZIP. Each
 * one is opened and read here; one that is no invoice says what it is, and never holds up the others.
 */

/** One press: so many files of any kind, a ZIP's own ones counted, and so much of them once opened. */
export const FILE_LIMITS = Object.freeze({ files: 300, oneBytes: 8 * 1_048_576, sentBytes: 25 * 1_048_576, openedBytes: 80 * 1_048_576 })

export interface FileSent {
  readonly name: string
  /** Base64. */
  readonly content: string
}

export interface FileRead {
  /** The same content is the same file, whatever it is called. */
  readonly key: string
  readonly name: string
  /** The ZIP it came in. */
  readonly zip: string | null
  readonly why: NotRead | null
  readonly xml: Buffer | null
  /** It came in a signed envelope: that one is kept too. */
  readonly signed: Buffer | null
  readonly read: ReceivedFatturaPa | null
}

const isPdf = (bytes: Buffer): boolean => bytes.subarray(0, 5).toString('latin1') === '%PDF-'
const isZip = (bytes: Buffer): boolean => bytes.length >= 4 && (bytes.readUInt32LE(0) === 0x04034b50 || bytes.readUInt32LE(0) === 0x06054b50)
/** What the tax office writes about a file it handed over: IT01234567890_00001_MT_001.xml. */
const NOTICE_NAME = /_(AT|DT|EC|MC|MT|NE|NS|RC|SE)_[A-Za-z0-9]{1,5}\.xml(\.p7m)?$/i
/** What a computer adds to a ZIP by itself. */
const LEFT_BY_A_COMPUTER = /(^|\/)(__MACOSX\/|\.|Thumbs\.db$|desktop\.ini$)/i
const lastOf = (name: string): string => name.split(/[\\/]/).pop() || name
const keyOf = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

function readOne(name: string, zip: string | null, bytes: Buffer): FileRead {
  const not = (why: NotRead): FileRead => ({ key: keyOf(bytes), name, zip, why, xml: null, signed: null, read: null })
  if (bytes.length > FILE_LIMITS.oneBytes) return not('TOO_LARGE')
  if (isPdf(bytes)) return not('PDF')
  const inside = xmlInside(bytes)
  if (!inside) return not('NOT_AN_INVOICE')
  const xml = Buffer.from(inside.xml)
  try {
    return { key: keyOf(xml), name, zip, why: null, xml, signed: inside.signed ? bytes : null, read: readFatturaPa(xmlText(xml)) }
  } catch (error) {
    if (!(error instanceof FatturaPaReadError)) throw error
    return not(NOTICE_NAME.test(name) ? 'NOTICE' : 'NOT_AN_INVOICE')
  }
}

/** Every file that was sent, a ZIP's own ones each by itself, in the order they came. */
export function filesRead(sent: readonly FileSent[]): FileRead[] {
  const out: FileRead[] = []
  let opened = 0
  const room = (bytes: number): NotRead | null => (out.length >= FILE_LIMITS.files ? 'TOO_MANY' : opened + bytes > FILE_LIMITS.openedBytes ? 'TOO_LARGE' : null)
  const refused = (name: string, zip: string | null, why: NotRead): FileRead => ({ key: `${zip ?? ''}/${name}/${why}`, name, zip, why, xml: null, signed: null, read: null })
  for (const file of sent) {
    const name = lastOf(file.name)
    const bytes = Buffer.from(file.content, 'base64')
    if (!isZip(bytes)) {
      const full = room(bytes.length)
      if (full === 'TOO_MANY') return [...out, refused(name, null, full)]
      opened += bytes.length
      out.push(full ? refused(name, null, full) : readOne(name, null, bytes))
      continue
    }
    const entries = zipEntries(bytes)
    if (!entries) {
      out.push(refused(name, null, 'BROKEN'))
      continue
    }
    const inside = entries.filter((entry) => !entry.name.endsWith('/') && !LEFT_BY_A_COMPUTER.test(entry.name))
    if (inside.length === 0) out.push(refused(name, null, 'EMPTY_ZIP'))
    for (const entry of inside) {
      const own = lastOf(entry.name)
      const full = room(entry.unpackedBytes)
      if (full === 'TOO_MANY') return [...out, refused(name, null, full)]
      if (full || entry.unpackedBytes > FILE_LIMITS.oneBytes) {
        out.push(refused(own, name, 'TOO_LARGE'))
        continue
      }
      opened += entry.unpackedBytes
      const content = unzipEntry(bytes, entry)
      out.push(content ? readOne(own, name, content) : refused(own, name, 'BROKEN'))
    }
  }
  return out
}
