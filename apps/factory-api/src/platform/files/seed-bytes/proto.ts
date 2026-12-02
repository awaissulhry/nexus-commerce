import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { CommandCaller } from '../../../core/command'
import { GatewayRefusal } from '../../gateway/gateway'
import type { FilesRuntime } from '../service'
import { putFileWithCopies, type PutCopies } from './seed-bytes'

/**
 * owr-b-48 — the DATA PACK's file bytes (design/data-like-prototype-2026-12-02 BUILD-BRIEF § 1; `npm run seed:proto-files -w
 * @nexus/factory-api`, after `seed:proto`). Each lane commits its files under `packages/factory-db/seed-proto/files/<lane>/…` and ONE
 * manifest `files/manifest-<lane>.json`: rows { key, path, originalName, contentType, sizeBytes, sha256, px | pages | durationSeconds }.
 * The lane's pack file wrote the StoredFile row with the id `seedUuid('proto', key)` (the caller passes the ids).
 *
 * For the pack's rows ONLY: the file on disk must have the manifest's size and SHA-256, and so must the row — anything else is refused
 * (nothing is put for that file, the run stops). Then the bytes go to the store and, for a picture, the stripped copy and small preview,
 * made by the app's own job — the same steps as the seed's files (seed-bytes.ts putFileWithCopies). A row the pack did not write yet
 * (its file has not run) is named and skipped.
 */

export const protoManifestRow = z.object({
  key: z.string().min(1),
  path: z.string().min(1),
  originalName: z.string().min(1),
  contentType: z.string().min(1),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  px: z.object({ width: z.number().int(), height: z.number().int() }).optional(),
  pages: z.number().int().optional(),
  durationSeconds: z.number().optional(),
})
export type ProtoManifestRow = z.infer<typeof protoManifestRow>

export interface ProtoManifest {
  readonly lane: string
  readonly rows: readonly ProtoManifestRow[]
}

/** Every `files/manifest-<lane>.json` of the pack's folder, checked; the lanes in name order. */
export function readProtoManifests(filesDir: string): ProtoManifest[] {
  if (!existsSync(filesDir)) return []
  return readdirSync(filesDir)
    .filter((name) => /^manifest-[a-z0-9-]+\.json$/.test(name))
    .sort()
    .map((name) => {
      const parsed = z.array(protoManifestRow).safeParse(JSON.parse(readFileSync(join(filesDir, name), 'utf8')))
      if (!parsed.success) throw new Error(`seed-proto/files/${name}: ${parsed.error.issues[0]?.message ?? 'not a manifest'}`)
      const keys = new Set<string>()
      for (const row of parsed.data) {
        if (keys.has(row.key)) throw new Error(`seed-proto/files/${name}: the key ${row.key} twice`)
        keys.add(row.key)
        if (row.path.includes('..') || row.path.startsWith('/')) throw new Error(`seed-proto/files/${name}: ${row.path} is not a path inside files/`)
      }
      return { lane: name.slice('manifest-'.length, -'.json'.length), rows: parsed.data }
    })
}

export interface ProtoFilesOutcome extends PutCopies {
  readonly written: number
  /** Manifest rows whose StoredFile row the pack has not written yet (their file has not run): named, skipped. */
  readonly noRow: readonly string[]
}

const sha256Of = (body: Uint8Array): string => createHash('sha256').update(body).digest('hex')

/** Puts the bytes of the pack's files (one tenant: the caller's). `idOf(key)` = `seedUuid('proto', key)`. */
export async function putProtoFileBytes(
  runtime: FilesRuntime,
  caller: CommandCaller,
  input: { readonly filesDir: string; readonly manifests: readonly ProtoManifest[]; readonly idOf: (key: string) => string },
  options: { readonly sleep?: (ms: number) => Promise<void>; readonly maxTries?: number } = {},
): Promise<ProtoFilesOutcome> {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const maxTries = options.maxTries ?? 600
  const patiently = async <T>(call: () => Promise<T>): Promise<T> => {
    for (let tries = 1; ; tries += 1) {
      try {
        return await call()
      } catch (error) {
        if (!(error instanceof GatewayRefusal) || error.reason !== 'rate_limited' || tries >= maxTries) throw error
        await sleep(Math.max(250, error.retryAfterMs ?? 1000))
      }
    }
  }
  const total = { written: 0, thumbnails: 0, smallPreviews: 0, made: 0, noCopy: 0 }
  const noRow: string[] = []
  for (const manifest of input.manifests) {
    for (const entry of manifest.rows) {
      const id = input.idOf(entry.key)
      const row = await caller.withClient((client) =>
        client.storedFile.findUnique({ where: { id }, select: { id: true, originalName: true, contentType: true, sizeBytes: true, sha256: true, storeAccountId: true, storageKey: true, thumbnailKey: true } }),
      )
      if (!row) {
        noRow.push(`${manifest.lane}:${entry.key}`)
        continue
      }
      const body = readFileSync(join(input.filesDir, entry.path))
      const sha256 = sha256Of(body)
      const where = `${manifest.lane}:${entry.key} (${entry.path})`
      if (body.byteLength !== entry.sizeBytes || sha256 !== entry.sha256) throw new Error(`seed:proto-files: ${where}: the file is not the manifest's (size ${body.byteLength} / ${entry.sizeBytes}, sha256 ${sha256.slice(0, 12)}… / ${entry.sha256.slice(0, 12)}…) — generate it again`)
      if (Number(row.sizeBytes) !== entry.sizeBytes || row.sha256 !== entry.sha256 || row.contentType !== entry.contentType) {
        throw new Error(`seed:proto-files: ${where}: the StoredFile row ${id} does not name these bytes (size, sha256 or type differs) — the pack file and the manifest disagree`)
      }
      const put = await putFileWithCopies(runtime, caller, row, body, patiently)
      total.written += 1
      total.thumbnails += put.thumbnails
      total.smallPreviews += put.smallPreviews
      total.made += put.made
      total.noCopy += put.noCopy
    }
  }
  return { ...total, noRow }
}
