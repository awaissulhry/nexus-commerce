import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MONEY_PAPERS } from '@nexus/factory-domain/files/priced'
import { MODULE_READ_FILES } from './owned'

/**
 * RULE: every file the API makes says who may see its money. Each call of putGeneratedFile / storeGeneratedFile keeps a file on a record type that is
 *   on MONEY_PAPERS (files/priced: its page's right and figures), or
 *   marked `priced` in the call, or handing on its source's mark (our prices: the price grain), or
 *   read only through its own module (owned.ts MODULE_READ_FILES: that module asks), or
 *   on NO_MONEY below, with why there is no figure in it.
 * A new kind of paper is put in one of the four by whoever writes it.
 */

const SRC = fileURLToPath(new URL('../..', import.meta.url))
const DOMAIN = fileURLToPath(new URL('../../../../../packages/factory-domain/src', import.meta.url))

const NO_MONEY: Readonly<Record<string, string>> = {
  Capa: 'the report of causes and actions for outside',
  Complaint: 'the answer to the customer and its report: what was wrong and what we do',
  DispatchManifest: 'the day’s list for the carrier: parcels and weights',
  EvidencePack: 'the technical file’s papers',
  ExportJob: 'what one person may see, for that person alone (files.ts opensOwnSheet)',
  GoodsReceipt: 'what arrived, and how it is',
  MachineCheckResult: 'the check a law asks of a machine',
  Nonconformance: 'the report for outside: never a cost (quality/ncr/report)',
  Parcel: 'the carrier’s label',
  Party: 'a supplier’s answers about itself; a statement of account is marked priced',
  PpeIssue: 'what a worker received',
  ReturnAuthorisation: 'the label of a return',
  RiskAssessmentVersion: 'the risks of the work and what is done',
  SdiNotification: 'what the tax office’s post said of a send',
  Shipment: 'declarations and the proof of delivery; the customs’ papers and the pack are marked priced',
  StyleRevision: 'the tech pack: no price and no cost on any page (product/techpack/paper)',
  SupplierClaim: 'the letter and its photos: no price, no cost, no value (purchasing/claims/letter)',
  TransferOrder: 'the paper of goods between our own places',
}

/** Calls whose record type is a value: where they are, and why that is right. */
const BY_VALUE: Readonly<Record<string, string>> = {
  'modules/payables/sdi.ts': 'the supplier’s invoice, its file of several, or the post it waits in: all three are money',
  'modules/quality/inspection-docs/versions.ts': 'what an inspection measured, of an inspection or a shipment',
  'platform/branding/picture-upload.ts': 'a logo or a picture of a look',
  'platform/files/files.ts': 'the function itself',
}

interface Kept { readonly file: string; readonly type: string | null; readonly priced: boolean; readonly said: string }

function sources(): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== 'testing' && entry.name !== 'node_modules' && entry.name !== 'golden-flow') walk(path)
      } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) out.set(relative(SRC, path), readFileSync(path, 'utf8'))
    }
  }
  walk(SRC)
  return out
}

/** The text from an opening bracket to its own closing one. */
function bracketed(text: string, from: number): string {
  let depth = 0
  for (let at = from; at < text.length; at += 1) {
    if ('({['.includes(text[at]!)) depth += 1
    else if (')}]'.includes(text[at]!) && --depth === 0) return text.slice(from, at + 1)
  }
  return text.slice(from)
}

function keptFiles(): Kept[] {
  const all = sources()
  /** A constant's own words: in this file, or in the one it is taken from. */
  const named = (file: string, name: string): string | null => {
    const say = new RegExp(`const ${name}(?:: [^=]+)? = '([A-Za-z]+)'`)
    const text = all.get(file)!
    const own = say.exec(text)?.[1]
    if (own) return own
    const other = new RegExp(`const ${name} = ([A-Z_]+)\\n`).exec(text)?.[1]
    if (other) return named(file, other)
    const from = new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from '([^']+)'`).exec(text)?.[1]
    if (!from) return null
    const path = from.startsWith('.') ? join(SRC, dirname(file), from) : join(DOMAIN, from.replace('@nexus/factory-domain/', ''))
    return existsSync(`${path}.ts`) ? (say.exec(readFileSync(`${path}.ts`, 'utf8'))?.[1] ?? null) : null
  }
  const out: Kept[] = []
  for (const [file, text] of all) {
    for (const call of text.matchAll(/(?<!function )\b(?:put|store)GeneratedFile\(/g)) {
      let said = bracketed(text, call.index + call[0].length - 1)
      const base = /\.\.\.(\w+)/.exec(said)?.[1]
      const spread = base ? new RegExp(`const ${base}(?:: [^=]+)? = \\{`).exec(text) : null
      if (spread) said += bracketed(text, spread.index + spread[0].length - 1)
      const value = /\brecordType(?:: ([\w.']+))?/.exec(said)?.[1]
      const type = value === undefined ? null : value.startsWith("'") ? value.replaceAll("'", '') : /^[A-Z_]+$/.test(value) ? named(file, value) : null
      out.push({ file, type, priced: /\bpriced(?::\s*(?!false\b)|\s*[,}])/.test(said.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')), said: value ?? said.replace(/\s+/g, ' ').slice(0, 90) })
    }
  }
  return out
}

describe('every file the API makes says who may see its money', () => {
  const kept = keptFiles()

  it('each kind is money, priced, its module’s own, or has no figure in it', () => {
    expect(kept.length).toBeGreaterThan(30)
    const placed = (one: Kept) => one.priced || (one.type !== null && (one.type in MONEY_PAPERS || one.type in MODULE_READ_FILES || one.type in NO_MONEY))
    expect([...new Set(kept.filter((one) => one.type !== null && !placed(one)).map((one) => `${one.type} (${one.file})`))].sort()).toEqual([])
    expect([...new Set(kept.filter((one) => one.type === null && !one.priced && !(one.file in BY_VALUE)).map((one) => `${one.file}: ${one.said}`))].sort()).toEqual([])
  })

  it('nothing stands on a list for no reason', () => {
    const types = new Set(kept.map((one) => one.type))
    expect(Object.keys(NO_MONEY).filter((type) => !types.has(type) || type in MONEY_PAPERS)).toEqual([])
    expect(Object.keys(BY_VALUE).filter((file) => !kept.some((one) => one.file === file && one.type === null))).toEqual([])
  })
})
