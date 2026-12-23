import { overrideField } from '@nexus/factory-domain/core/contracts'
import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { FILE_AUDIENCES, FILE_KINDS, FILE_SCAN_STATUSES, FILE_STATUSES, QUARANTINE_REASONS, RECORD_TYPE } from './rules'
import { PRICED_LOCK } from '@nexus/factory-domain/files/priced' // B-CP-014
import { notMoney } from '@nexus/factory-domain/money/marked' // B-CP-014: `priced` is a lock flag, not an amount

/**
 * The files routes' contracts (plan A1 §3.6). A file is never sent through the API: an upload is announced (POST
 * /files), sent straight to the store with the presigned request in the answer, then confirmed (POST …/complete); a
 * download is a presigned GET that lives 60 seconds. The storage key and the store account stay inside the API.
 * Columns a floor or partner role cannot read (legal hold; the other audience's site or party) are left out of its view.
 */

export const fileView = output({
  id: id(),
  companyId: id().nullable(),
  recordType: z.string(),
  recordId: id(),
  kind: z.enum(FILE_KINDS),
  originalName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  sha256: z.string(),
  status: z.enum(FILE_STATUSES),
  visibility: z.array(z.enum(FILE_AUDIENCES)),
  floorSiteId: id().nullable().optional(),
  partyId: id().nullable().optional(),
  retainUntil: instant().nullable(),
  legalHold: z.boolean().optional(),
  quarantineReason: z.enum(QUARANTINE_REASONS).nullable(),
  /** The virus scan (B-W2a-42): NOT_SCANNED without a scanner; the office also sees the scanner and what it found. */
  scanStatus: z.enum(FILE_SCAN_STATUSES),
  scannedAt: instant().nullable(),
  scanEngine: z.string().nullable().optional(),
  scanFinding: z.string().nullable().optional(),
  availableAt: instant().nullable(),
  deletedAt: instant().nullable(),
  version: z.number().int(),
  createdAt: instant(),
  updatedAt: instant(),
  /**
   * B-W2b-160 (COL-046): the version — its number in the series (1 = the first), when a later version replaced it (then it
   * is read-only), the series' first version (null on the first itself; not for the floor) and, on a copy, the file it
   * was copied from (office only).
   */
  versionNo: z.number().int().optional(),
  supersededAt: instant().nullable().optional(),
  seriesId: id().nullable().optional(),
  sourceFileId: id().nullable().optional(),
  /**
   * B-TH-024: on a copy, where it came from — its source file's record, name and version (the office's list, when the person
   * may open that record; null: not a copy, or a record out of reach).
   */
  origin: output({ fileId: id(), recordType: z.string(), recordId: id(), originalName: z.string(), versionNo: z.number().int() }).nullable().optional(),
  // ---- B-TH-083 (TH-7, N11): measurement sheets are body data
  /** What the file is evidence of (StoredFile.category: CLAIM_PHOTO, ARTWORK …; MEASUREMENTS a measurement sheet); null: not said. */
  category: z.string().nullable().optional(),
  /**
   * MEASUREMENTS: a measurement sheet this office reader may not open (no sales.measurements.view): its name and checksum are
   * left empty — "Measurement sheet — you cannot open it"; the file itself answers 404 to them.
   * B-CP-014: PRICED — a file that shows prices, for a reader who does not see prices: its name and checksum left empty —
   * "Priced document — you cannot open it", counted, never named; the file itself answers 404 to them.
   */
  locked: z.enum(['MEASUREMENTS', PRICED_LOCK]).optional(),
  // ---- end B-TH-083
  /** B-CP-014: the file shows prices (born with its document, ticked at upload, or marked): only people who see prices open it. */
  priced: notMoney(z.boolean()).optional(),
})
export type FileView = z.infer<typeof fileView>

/** B-TH-024: POST /files/:fileId/use-on — carry a file to another record (./use-on.ts). */
export const useOnContract = defineContract({
  params: input({ fileId: id() }),
  body: input({
    recordType: z.string().regex(RECORD_TYPE),
    recordId: id(),
    /** Default office only. Shared outside: only with the target record's own customer or supplier. */
    visibility: z.array(z.enum(FILE_AUDIENCES)).max(FILE_AUDIENCES.length).optional(),
    /** A person's yes to a file the factory has already (409 override/SAME_FILE_KNOWN without it). */
    override: overrideField().optional(),
  }),
  response: { 201: output({ file: fileView }) },
})

// ---- B-TH-231: GET /files/:fileId/use-on/targets — the records a file may be carried to (same customer or none; ./use-on.ts).
export const useOnTargetsContract = defineContract({
  params: input({ fileId: id() }),
  querystring: input({ q: z.string().max(200), type: z.string().regex(RECORD_TYPE).max(60).optional() }),
  response: {
    200: output({
      /** Too short to search: nothing was looked up. */
      tooShort: z.boolean(),
      targets: z.array(output({ recordType: z.string(), recordId: id(), number: z.string().nullable(), title: z.string(), subtitle: z.string().nullable(), area: z.string(), partyId: id().nullable() })),
    }),
  },
})
// ---- end B-TH-231

/** A request to make straight to the store: send exactly these headers (they are signed) before `expiresAt`. */
export const presignedView = output({
  method: z.enum(['PUT', 'GET']),
  url: z.string(),
  headers: z.record(z.string(), z.string()),
  expiresAt: instant(),
})

const fileParams = input({ fileId: id() })
const version = () => z.number().int().min(1)
const one = { 200: output({ file: fileView }) }

export const requestUploadContract = defineContract({
  body: input({
    /** The company whose staff see the file; null or left out for tenant-wide master data. */
    companyId: id().nullable().optional(),
    /** The record it belongs to: its model name and id. */
    recordType: z.string().regex(RECORD_TYPE),
    recordId: id(),
    kind: z.enum(FILE_KINDS),
    originalName: z.string().min(1).max(500),
    contentType: z.string().min(1).max(200),
    sizeBytes: z.number().int().min(1),
    /** SHA-256 of the content, 64 lower-case hex digits: the store refuses a body that does not match. */
    sha256: z.string(),
    /** Default office only. OFFICE is always added. */
    visibility: z.array(z.enum(FILE_AUDIENCES)).max(FILE_AUDIENCES.length).optional(),
    /** With FLOOR: the site whose floor sees it (one of the company's sites). */
    floorSiteId: id().nullable().optional(),
    /** With PARTNER or LINK: the party it is shared with. */
    partyId: id().nullable().optional(),
    /** Keep it at least until then (a fiscal archive file: ten years from now, or later). */
    retainUntil: instant().nullable().optional(),
    /** B-TH-083: "This is a measurement sheet" — filed as MEASUREMENTS, opened only with sales.measurements.view (never for a floor). */
    measurementSheet: z.boolean().optional(),
    /** B-CP-014: "This file shows prices" — then only people who see prices open it (never for a floor). */
    priced: notMoney(z.boolean()).optional(),
    /** A person's yes to a file the factory has already (409 override/SAME_FILE_KNOWN without it). */
    override: overrideField().optional(),
  }),
  response: { 201: output({ file: fileView, upload: presignedView }) },
})

export const completeUploadContract = defineContract({ params: fileParams, response: one })

export const listFilesContract = defineContract({
  querystring: input({ recordType: z.string().regex(RECORD_TYPE), recordId: id() }),
  response: { 200: output({ files: z.array(fileView) }) },
})

export const getFileContract = defineContract({ params: fileParams, response: one })

export const downloadContract = defineContract({ params: fileParams, response: { 200: output({ download: presignedView }) } })

export const setVisibilityContract = defineContract({
  params: fileParams,
  body: input({
    visibility: z.array(z.enum(FILE_AUDIENCES)).max(FILE_AUDIENCES.length),
    floorSiteId: id().nullable().optional(),
    partyId: id().nullable().optional(),
    version: version(),
    /** A person's yes to a file the factory has already (409 override/SAME_FILE_KNOWN without it). */
    override: overrideField().optional(),
  }),
  response: one,
})

export const setRetentionContract = defineContract({
  params: fileParams,
  body: input({
    legalHold: z.boolean().optional(),
    /** Only ever later than the current date. */
    retainUntil: instant().optional(),
    /** Why (for the audit log). */
    reason: z.string().trim().min(3).max(500),
    version: version(),
  }),
  response: one,
})

export const deleteFileContract = defineContract({
  params: fileParams,
  querystring: input({ version: z.coerce.number().int().min(1).optional(), reason: z.string().trim().min(3).max(500).optional() }),
  response: one,
})

// ---- B-CP-014: POST /files/:fileId/priced — "Mark as priced" (anyone who reaches the record), or the mark taken off (price holders only).
export const setPricedContract = defineContract({
  params: fileParams,
  body: input({ priced: notMoney(z.boolean()), version: version() }),
  response: one,
})
// ---- end B-CP-014

const tokenQuery = input({ token: z.string().min(16).max(4096) })
/** The local store's upload: the raw body, checked against the token's grant. */
export const localUploadContract = defineContract({ querystring: tokenQuery, response: { 200: output({ status: z.literal('stored') }) } })
/** The local store's download: the raw bytes, as an attachment. */
export const localDownloadContract = defineContract({ querystring: tokenQuery, response: {} })
