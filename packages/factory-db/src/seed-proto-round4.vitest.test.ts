import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ALLOWED } from '../seed-proto/counts'
import { seedUuid } from './seeding'

/**
 * owr-s1-pack4 (the data pack's ROUND 4; the lead 2026-12-04 from S1's portal re-walk): (1) every round-1 design and measurement page has
 * its second version WITHOUT the office series (s2.mjs --round4, S2's yes): the same names and types, new bytes on disk as the manifest
 * says, and round 1's own files untouched; 70-round4 supersedes the old page and moves an order's picture only in the first write (the
 * one rule-2 bend); (2) Dina is Seed Racing's Factory designer only when none is named: counts.ts allows that one row's four columns.
 * The real writes run in the READY's trial (a copy of the look copy, the pack twice, counts --pack-list and --second-run).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url))
const manifest = (lane: string) => JSON.parse(read(`../seed-proto/files/manifest-${lane}.json`).toString('utf8')) as { key: string; path: string; originalName: string; contentType: string; sizeBytes: number; sha256: string }[]
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

describe('round 4 (1): the pages’ second versions, without the office series', () => {
  const round1 = manifest('s2')
  const round4 = manifest('s2-r4')

  it('one second version for every round-1 page (16 design + 7 measurement), never for the approval’s frozen copy; same name and type', () => {
    const pages = round1.filter((row) => row.key !== 'page:0107:3:approval')
    expect(round4.map((row) => row.key).sort()).toEqual(pages.map((row) => `${row.key}:v2`).sort())
    expect(round4).toHaveLength(23)
    for (const row of round4) {
      const old = round1.find((one) => `${one.key}:v2` === row.key)!
      expect([row.originalName, row.contentType], row.key).toEqual([old.originalName, old.contentType])
      expect(row.sha256, row.key).not.toBe(old.sha256) // new bytes: the band names no office number
      expect(row.path.startsWith('s2-r4/'), row.key).toBe(true)
    }
  })

  it('the bytes on disk are the manifest’s (seed:proto-files checks the same), round 1’s files untouched', () => {
    for (const row of [...round4, ...round1.filter((one) => one.key !== 'page:0107:3:approval')]) {
      const bytes = read(`../seed-proto/files/${row.path}`)
      expect([bytes.byteLength, sha256(bytes)], row.key).toEqual([row.sizeBytes, row.sha256])
    }
  })

  it('the generator: --round4 draws the line only (no office series) and writes only the new folder and manifest', () => {
    const source = read('../scripts/proto-files/s2.mjs').toString('utf8')
    expect(source).toContain("T(70, 82, 26, ROUND4 ? lineLabel(item, index) : `${codeOf(order)} · ${lineLabel(item, index)}`, 700)")
    expect(source).toContain('ROUND4 ? `Measurements · ${lineLabel(item, index)}`')
    expect(source).toContain('ROUND4 ? `${lineLabel(item, index)} · design page`')
    expect(source).toContain("ROUND4 ? 'manifest-s2-r4.json' : 'manifest-s2.json'")
  })

  it('70-round4: the version names its series; the old page superseded and a picture moved ONLY when the version is made (rule 2’s one bend)', () => {
    const pack = read('../seed-proto/70-round4.ts').toString('utf8')
    expect(pack).toContain('more: { category: old.category, seriesId: old.id, versionNo: 2 }')
    expect(pack).toMatch(/if \(made\) return \/\/ rule 2: found → nothing written again\n[\s\S]*supersededAt: at[\s\S]*pictureFileId: newId/)
    expect(pack).toContain('visibility: old.visibility') // the floor mark (and a measurement page's none) as the old page had it
  })
})

describe('round 4 (2): Dina, Seed Racing’s Factory designer — only when none is named', () => {
  it('counts.ts allows that ONE row’s four columns (rule 9’s third Owner row, the Owner’s choice)', () => {
    expect(ALLOWED.PortalSettings).toEqual({ columns: ['factoryDesignerId', 'factoryDesignerSetAt', 'version', 'updatedAt'], where: { column: 'partyId', value: seedUuid('seed', 'party:P1') } })
  })

  it('70-round4 writes it only where no designer is named', () => {
    expect(read('../seed-proto/70-round4.ts').toString('utf8')).toContain('where: { id: seedRacing, partyId: seedRacing, factoryDesignerId: null }')
  })
})
