import { createHash } from 'node:crypto'
import { newId } from '@nexus/factory-domain/core/ids'
import { madeUpJpeg } from '../../../testing/pictures'

/**
 * owr-f1-wall3 (the floor file walls' test fixtures): an OFFICE-ONLY file of a record — no FLOOR, no floor site — as an office upload or
 * "Use on" leaves it, priced unless said otherwise, with a name and a checksum of its own that no floor answer may ever carry. Written
 * as the database owner (the test's admin connection), on the tenant's R2 account.
 */
type Query = (sql: string, values: unknown[]) => Promise<unknown[]>

export interface OfficeOnlySpec {
  readonly tenantId: string
  readonly companyId: string
  readonly recordType: string
  readonly recordId: string
  readonly kind: 'PHOTO' | 'AUDIO'
  readonly status: 'AVAILABLE' | 'PENDING_UPLOAD'
  readonly category?: string
  readonly priced?: boolean
}

export async function officeOnlyFile(query: Query, spec: OfficeOnlySpec): Promise<{ id: string; name: string; sha: string }> {
  const id = newId()
  const name = `Made-up office price sheet ${id.slice(0, 8)} ${spec.status}.${spec.kind === 'AUDIO' ? 'webm' : 'jpg'}`
  const sha = createHash('sha256').update(`office-only ${id}`).digest('hex')
  const store = ((await query(`SELECT id::text AS id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [spec.tenantId])) as { id: string }[])[0]!.id
  await query(
    `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, visibility, "floorSiteId", "availableAt", priced, category)
     VALUES ($1, $2, $3, $4, $5, $6::"FileKind", $7, $8, 100, $9, $10, $11, $12::"FileStatus", '{OFFICE}'::"FileAudience"[], NULL, CASE WHEN $12 = 'AVAILABLE' THEN now() END, $13, $14::"FileCategory")`,
    [id, spec.tenantId, spec.companyId, spec.recordType, spec.recordId, spec.kind, name, spec.kind === 'AUDIO' ? 'audio/webm' : 'image/jpeg', sha, store, `t/${spec.tenantId}/c/${spec.companyId}/2026/${newId()}`, spec.status, spec.priced ?? true, spec.category ?? null],
  )
  return { id, name, sha }
}

/** A file's row as the walls compare it before and after a refused call. */
export async function fileStateOf(query: Query, fileId: string): Promise<{ status: string; version: number; visibility: string[] }> {
  return ((await query('SELECT status::text AS status, version, visibility::text[] AS visibility FROM "StoredFile" WHERE id = $1', [fileId])) as { status: string; version: number; visibility: string[] }[])[0]!
}

/** The bytes, checksum and announce body of a real upload (the local store checks the checksum on the PUT). */
export function uploadBody(name: string, contentType: string, extra: Record<string, unknown> = {}): { bytes: Buffer; body: Record<string, unknown> } {
  const words = `made-up ${name} ${newId()}`
  const bytes = contentType === 'image/jpeg' ? madeUpJpeg(words) : Buffer.from(words)
  return { bytes, body: { originalName: name, contentType, sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), ...extra } }
}
