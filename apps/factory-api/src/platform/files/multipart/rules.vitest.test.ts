import type { FastifyRequest } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { DomainError } from '@nexus/factory-domain/core/errors'
import { useScanner } from '../scan/service'
import { spaceOf, useSpace } from '../space'
import { assertOutsideUploadsOpen, outsideDoorShut, outsideUploadsWords, outsideUploadsWordsIn, UPLOADS_CLOSED_ISSUE, type SettingsReader } from './outside'
import { largeMaxOf, largeUploadProblems, missingParts, partCountOf, partSizeOf, partsDoneOf, PART_SIZE_DEFAULT } from './rules'

const MIB = 1_048_576
const SHA = 'ab'.repeat(32)

describe('uploads in parts (COL-052)', () => {
  it('cuts a file into parts of the part size, the last one the rest', () => {
    expect(partCountOf(17 * MIB, 8 * MIB)).toBe(3)
    expect([1, 2, 3].map((n) => partSizeOf(n, 17 * MIB, 8 * MIB))).toEqual([8 * MIB, 8 * MIB, MIB])
    expect(partCountOf(8 * MIB, 8 * MIB)).toBe(1)
    expect(partSizeOf(1, 3, 5 * MIB)).toBe(3)
  })

  it('says which parts are still missing, in order', () => {
    expect(missingParts([{ partNumber: 3 }, { partNumber: 1 }], 4)).toEqual([2, 4])
    expect(missingParts([], 2)).toEqual([1, 2])
    expect(partsDoneOf([{ partNumber: 1, etag: '"a"', sizeBytes: 5 }, { nope: true }, 'x'])).toEqual([{ partNumber: 1, etag: '"a"', sizeBytes: 5 }])
  })

  it('takes a large tech pack or a pattern within the kind and tenant limits, never a fiscal archive file', () => {
    const ok = { kind: 'DOCUMENT' as const, contentType: 'application/pdf', sizeBytes: 150 * MIB, sha256: SHA, partSizeBytes: PART_SIZE_DEFAULT }
    expect(largeUploadProblems(ok)).toEqual([])
    expect(largeUploadProblems({ ...ok, contentType: 'application/dxf' })).toEqual([])
    expect(largeUploadProblems({ ...ok, kind: 'PHOTO', contentType: 'application/dxf' })[0]!.path).toBe('body/contentType')
    expect(largeUploadProblems({ ...ok, sizeBytes: largeMaxOf('DOCUMENT') + 1 })[0]!.message).toBe('A DOCUMENT file sent in parts holds 1 byte to 200 MiB.')
    expect(largeUploadProblems({ ...ok, kind: 'FISCAL_ARCHIVE' })).toEqual([{ path: 'body/kind', message: 'A FISCAL_ARCHIVE file is not sent in parts.', words: { en: 'A FISCAL_ARCHIVE file is not sent in parts.', it: 'Un file di questo tipo non si manda a pezzi.' } }])
    expect(largeUploadProblems({ ...ok, partSizeBytes: 4 * MIB })[0]!.path).toBe('body/partSizeBytes')
    expect(largeUploadProblems({ ...ok, sha256: 'AB' })[0]!.path).toBe('body/sha256')
  })
})

describe('uploads from outside need a scanner that works, and the yes of the Owner (FV1:02)', () => {
  /** A tenant whose Owner allowed files from outside, or not; `asked`: whether anybody read it. */
  const settings = (allowed: boolean) => {
    const seen = { asked: 0 }
    return { seen, db: { securitySettings: { findFirst: async () => (seen.asked++, { outsideFiles: allowed }) } } as unknown as SettingsReader }
  }
  const clamav = { kind: 'clamav' as const, scan: async () => ({ verdict: 'CLEAN' as const, engine: 'ClamAV made-up' }) }
  afterEach(() => {
    useScanner(undefined)
    useSpace(undefined)
  })

  it('closes portal and link uploads in every environment but local and test, a new name too', () => {
    for (const environment of ['production', 'staging', 'own-server', 'some-new-environment']) {
      expect([null, 'fake' as const].map((scanner) => outsideDoorShut(environment, scanner, true)), environment).toEqual(['SCANNER', 'SCANNER'])
      expect([true, false].map((allowed) => outsideDoorShut(environment, 'clamav', allowed)), environment).toEqual([null, 'OWNER'])
    }
    for (const environment of ['local', 'test', undefined]) expect([outsideDoorShut(environment, null, false), outsideDoorShut(environment, 'fake', false)]).toEqual([null, null])
  })

  // Glitch hunt C5–C8 (2026-12-07): a portal screen says the gate in the person's language, and knows a refused upload by its issue.
  it('the customer reads one sentence in their language, whatever the reason; the office reads the reason', async () => {
    const it = 'Per ora qui non si possono aggiungere foto o file. Mandateli al vostro contatto in fabbrica.'
    const en = 'Photos and files cannot be added here yet. Please send them to your contact at the factory.'
    const said = async (allowed: boolean) => {
      const { db, seen } = settings(allowed)
      return [await outsideUploadsWordsIn(db, 'it', 'own-server'), await outsideUploadsWordsIn(db, 'en', 'own-server'), await outsideUploadsWords(db, 'own-server'), seen.asked]
    }
    useScanner(null)
    // Nobody's yes opens a door without a scanner, so it is not even read.
    expect(await said(true)).toEqual([it, en, expect.stringContaining('the virus scanner is not running here yet'), 0])
    useScanner(clamav)
    expect(await said(false)).toEqual([it, en, expect.stringContaining('the Owner allows them on the page Settings'), 3])
    expect(await said(true)).toEqual([null, null, null, 3])
    expect(await outsideUploadsWordsIn(settings(false).db, 'it', 'local')).toBeNull()
  })

  it('a disk that is nearly full shuts them too, and the office reads why; what is left is said in whole GB', async () => {
    const GB = 1024 ** 3
    expect([spaceOf(30 * GB, 100 * GB), spaceOf(19.9 * GB, 100 * GB), spaceOf(9 * GB, 100 * GB), spaceOf(4 * GB, 10 * GB), spaceOf(0, 0)]).toEqual([
      { freeGb: 30, totalGb: 100, state: 'ok' },
      { freeGb: 19, totalGb: 100, state: 'filling' },
      { freeGb: 9, totalGb: 100, state: 'full' },
      { freeGb: 4, totalGb: 10, state: 'full' },
      { freeGb: 0, totalGb: 0, state: 'full' },
    ])
    useScanner(clamav)
    useSpace(spaceOf(19 * GB, 100 * GB))
    expect(await outsideUploadsWords(settings(true).db, 'own-server')).toBeNull()
    useSpace(spaceOf(9 * GB, 100 * GB))
    expect(await outsideUploadsWords(settings(true).db, 'own-server')).toContain('the disk of the server is nearly full')
    expect(await outsideUploadsWordsIn(settings(true).db, 'en', 'own-server')).toContain('cannot be added here yet')
    expect(await outsideUploadsWords(settings(true).db, 'local')).toBeNull()
  })

  it('a refused upload carries the issue refusal/UPLOADS_CLOSED (503 not_ready)', async () => {
    useScanner(null)
    const thrown = await assertOutsideUploadsOpen({} as FastifyRequest, 'a-tenant', 'own-server').then(
      () => null,
      (error: unknown) => error,
    )
    expect(thrown).toBeInstanceOf(DomainError)
    expect((thrown as DomainError).code).toBe('not_ready')
    expect((thrown as DomainError).issues).toMatchObject([{ path: UPLOADS_CLOSED_ISSUE, message: expect.stringContaining('cannot be added here yet') }])
  })
})
