import { overrideField } from '@nexus/factory-domain/core/contracts'
import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { fileView, presignedView } from '../contract'
import { FILE_AUDIENCES } from '../rules'

/**
 * The versions routes' contracts (COL-046, PLT-216; B-W2b-160). A new version is announced like an upload (its bytes go
 * straight to the store with the presigned PUT, then POST /files/:id/complete confirms it); its record, company and kind
 * are its series'. Sharing left out: the current version's.
 */

const fileParams = input({ fileId: id() })

export const requestVersionContract = defineContract({
  params: fileParams,
  body: input({
    originalName: z.string().min(1).max(500),
    contentType: z.string().min(1).max(200),
    sizeBytes: z.number().int().min(1),
    /** SHA-256 of the content, 64 lower-case hex digits. */
    sha256: z.string(),
    /** Default: the current version's sharing. OFFICE is always added. */
    visibility: z.array(z.enum(FILE_AUDIENCES)).max(FILE_AUDIENCES.length).optional(),
    floorSiteId: id().nullable().optional(),
    partyId: id().nullable().optional(),
    /** A person's yes to a file the factory has already (409 override/SAME_FILE_KNOWN without it). */
    override: overrideField().optional(),
  }),
  response: { 201: output({ file: fileView, upload: presignedView }) },
})

/** A version in its series: `current` = AVAILABLE and not superseded (the one in force). */
export const versionView = fileView.extend({ current: z.boolean() })

export const listVersionsContract = defineContract({ params: fileParams, response: { 200: output({ versions: z.array(versionView) }) } })

export const restoreVersionContract = defineContract({ params: fileParams, body: input({ override: overrideField().optional() }).nullish(), response: { 201: output({ file: fileView }) } })

// ── B-OF-010 / B-OF-011 (order files tab): delete a whole document (every version, with a reason); rename (the current version copied
// as the next one under the new name). Each sends the version of the file it names.
export const deleteDocumentContract = defineContract({
  params: fileParams,
  body: input({ version: z.number().int().min(1), reason: z.string().trim().min(3).max(500) }),
  response: { 200: output({ file: fileView, removed: z.number().int() }) },
})
export const renameFileContract = defineContract({
  params: fileParams,
  body: input({ version: z.number().int().min(1), name: z.string().trim().min(1).max(500) }),
  response: { 201: output({ file: fileView }) },
})
// ── end B-OF-010 / B-OF-011
