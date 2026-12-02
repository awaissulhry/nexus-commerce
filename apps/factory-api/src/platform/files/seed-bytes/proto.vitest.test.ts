import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { CommandCaller } from '../../../core/command'
import type { FilesRuntime } from '../service'
import { putProtoFileBytes, readProtoManifests, type ProtoManifest } from './proto'

/**
 * owr-b-48 — the data pack's file bytes (proto.ts), without a database or a store: the manifests are checked, a file must be the
 * manifest's AND its row's (size, SHA-256, type) or the run stops, a row the pack has not written yet is named and skipped, and the
 * bytes go to the row's storage key. A PDF here (no picture job); the picture steps are the seed's own (seed-bytes.ts putFileWithCopies,
 * proved on PostgreSQL by seed-bytes.pg.vitest.test.ts).
 */

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const sha = (body: Buffer) => createHash('sha256').update(body).digest('hex')
const BODY = Buffer.from('%PDF-1.4\n% made-up test data\n%%EOF\n')

function folder(manifest: unknown, files: Record<string, Buffer> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'proto-files-'))
  dirs.push(dir)
  writeFileSync(join(dir, 'manifest-s2.json'), JSON.stringify(manifest))
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), body)
  }
  return dir
}

const entry = { key: 'page:0100:1', path: 's2/page-0100-1.pdf', originalName: 'Race suit 2027 - page 1.pdf', contentType: 'application/pdf', sizeBytes: BODY.byteLength, sha256: sha(BODY), pages: 1 }

function fakes(row: Record<string, unknown> | null) {
  const puts: { key: string; sha256: string }[] = []
  const runtime = { storage: { put: async (_c: unknown, _a: unknown, target: { key: string; sha256: string }) => void puts.push({ key: target.key, sha256: target.sha256 }) } } as unknown as FilesRuntime
  const caller = { withClient: async (work: (client: unknown) => Promise<unknown>) => work({ storedFile: { findUnique: async () => row } }) } as unknown as CommandCaller
  return { runtime, caller, puts }
}
const rowOf = (over: Record<string, unknown> = {}) => ({ id: 'f-1', originalName: entry.originalName, contentType: 'application/pdf', sizeBytes: BigInt(BODY.byteLength), sha256: sha(BODY), storeAccountId: 'acc', storageKey: 't/files/f-1', thumbnailKey: null, ...over })

describe('owr-b-48: the pack\'s manifests', () => {
  it('reads files/manifest-<lane>.json in lane order; no folder → none', () => {
    expect(readProtoManifests(join(tmpdir(), 'no-such-proto-folder'))).toEqual([])
    expect(readProtoManifests(folder([entry]))).toEqual([{ lane: 's2', rows: [entry] }])
  })

  it('refuses a key twice, a path outside files/, a row that is not a manifest row', () => {
    expect(() => readProtoManifests(folder([entry, entry]))).toThrow(/the key page:0100:1 twice/)
    expect(() => readProtoManifests(folder([{ ...entry, path: '../x.pdf' }]))).toThrow(/is not a path inside files/)
    expect(() => readProtoManifests(folder([{ ...entry, sha256: 'nope' }]))).toThrow(/manifest-s2.json/)
  })
})

describe('owr-b-48: the pack\'s file bytes', () => {
  const run = (dir: string, row: Record<string, unknown> | null) => {
    const f = fakes(row)
    const manifests: ProtoManifest[] = readProtoManifests(dir)
    return { f, done: putProtoFileBytes(f.runtime, f.caller, { filesDir: dir, manifests, idOf: (key) => `id-of-${key}` }) }
  }

  it('the bytes go to the row\'s storage key when the file is the manifest\'s and the row\'s', async () => {
    const { f, done } = run(folder([entry], { [entry.path]: BODY }), rowOf())
    await expect(done).resolves.toMatchObject({ written: 1, noRow: [] })
    expect(f.puts).toEqual([{ key: 't/files/f-1', sha256: sha(BODY) }])
  })

  it('a row the pack has not written yet: named, skipped, nothing put', async () => {
    const { f, done } = run(folder([entry], { [entry.path]: BODY }), null)
    await expect(done).resolves.toMatchObject({ written: 0, noRow: ['s2:page:0100:1'] })
    expect(f.puts).toEqual([])
  })

  it('a file that is not the manifest\'s, or a row that names other bytes: the run stops, nothing put', async () => {
    const other = run(folder([entry], { [entry.path]: Buffer.from('other bytes') }), rowOf())
    await expect(other.done).rejects.toThrow(/the file is not the manifest's/)
    expect(other.f.puts).toEqual([])
    const wrongRow = run(folder([entry], { [entry.path]: BODY }), rowOf({ sha256: 'f'.repeat(64) }))
    await expect(wrongRow.done).rejects.toThrow(/does not name these bytes/)
    expect(wrongRow.f.puts).toEqual([])
  })
})
