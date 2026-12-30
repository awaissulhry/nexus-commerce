import { readersOwnWords } from '../../../lib/api/readers-own'
import { z } from 'zod'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { CHECK_CODES, CR_VI_EVIDENCE, CR_VI_METHODS, EVIDENCE_RULES, LOT_DOCUMENT_KINDS, SETTING_SOURCES, type CrViEvidence, type EvidenceRule, type LotDocumentKind } from '@nexus/factory-domain/quality/lab/rules'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { presignedSchema, type Presigned } from '../../../record-panels/api'
import { putToStore, sha256Hex } from '../../../record-panels/store'
import { lotSchema, type Lot } from '../../quality/_shared/lots'
import { LOTS_BAR, type LotFilters, type LotTileCounts } from './model' // N33

/**
 * Every call Tests & substances makes (SCR-054; apps/factory-api modules/quality/lab, B-W1-34): the lot with its results,
 * supplier documents and release checklist, a Cr VI result with its report, a supplier document, the decisions (release
 * and reject with the typed lot code, block, unblock, clear the receiver's hold) and the Cr VI evidence rule (Q14). The
 * shapes mirror the API's contract; unknown fields are ignored. mg/kg values are decimal strings with three decimals.
 * A file never passes through these JSON routes: it is announced, sent straight to the store, and the record/attach call
 * confirms it.
 */

// owr-ov-f2 (BLOCKS F25): `overridable` — an open check the release right passes with a reason (the incoming inspection still open).
export const checkSchema = z.object({ code: z.enum(CHECK_CODES), state: z.enum(['OK', 'OPEN', 'NOT_NEEDED']), words: z.string(), /** The same in Italian; absent: a server from before. */ wordsIt: z.string().optional(), fix: z.string().nullable(), fixIt: z.string().nullable().optional(), overridable: z.boolean().optional(), inspection: z.object({ id: z.string(), number: z.string() }).optional() })
export type LotCheck = z.infer<typeof checkSchema>
export const checklistSchema = z.object({ mode: z.enum(['RELEASE', 'UNBLOCK']), checks: z.array(checkSchema), open: z.array(checkSchema), ready: z.boolean(), words: z.string() })
export type LotChecklist = z.infer<typeof checklistSchema>

const fileRef = z.object({ id: z.string(), originalName: z.string(), status: z.string() }).nullable()

export const resultSchema = z.object({
  id: z.string(),
  lotId: z.string(),
  test: z.string(),
  method: z.string(),
  valueMgKg: z.string().nullable(),
  belowDetectionLimit: z.boolean(),
  detectionLimitMgKg: z.string().nullable(),
  unit: z.string(),
  limitMgKg: z.string(),
  verdict: z.enum(['PASS', 'FAIL']),
  lab: z.string(),
  reportNumber: z.string().nullable(),
  testedOn: z.string(),
  evidence: z.enum(CR_VI_EVIDENCE),
  article: z.string().nullable(),
  periodFrom: z.string().nullable(),
  periodTo: z.string().nullable(),
  fileId: z.string(),
  supersedesId: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: z.string(),
  createdById: z.string().nullable(),
  /** B-W2b-288 (FU2:03): the lab's price (money.cost; absent without the cost grain). */
  cost: z.object({ cents: z.number(), currency: z.string() }).nullable().optional(),
  words: z.string(),
  file: fileRef.optional(),
  superseded: z.boolean().optional(),
})
export type LabResult = z.infer<typeof resultSchema>

export const documentSchema = z.object({
  id: z.string(),
  lotId: z.string(),
  kind: z.enum(LOT_DOCUMENT_KINDS),
  fileId: z.string(),
  validTo: z.string().nullable(),
  status: z.enum(['ACTIVE', 'ARCHIVED']),
  note: z.string().nullable(),
  createdAt: z.string(),
  createdById: z.string().nullable(),
  file: fileRef.optional(),
  inForce: z.boolean().optional(),
})
export type LotDocument = z.infer<typeof documentSchema>

export const ruleSchema = z.object({ crViEvidenceRule: z.enum(EVIDENCE_RULES), source: z.enum(SETTING_SOURCES), words: z.string() })
export type LotRule = z.infer<typeof ruleSchema>

export const lotDetailSchema = z.object({
  lot: lotSchema,
  rule: ruleSchema,
  results: z.array(resultSchema),
  documents: z.array(documentSchema),
  checklist: checklistSchema,
  leatherMissing: z.array(z.string()).optional(),
  onlyReleaser: z.boolean().optional(),
  /** They took it in and nobody else may release it: MAY, they do; SWITCH, the Owner may switch that on (lib/alone). */
  alone: z.enum(['MAY', 'SWITCH']).nullish(),
  /** A part that protects its rider: always a second person's. */
  protects: z.boolean().optional(),
  // TH-6 part B (B-TH-267): the lot's supplier by name — its Lot thread's party. Optional: an older API answer has none (notes only).
  supplier: z.object({ id: z.string(), name: z.string() }).nullable().optional(),
})
export type LotDetail = z.infer<typeof lotDetailSchema>

export const workOrderUseSchema = z.object({
  workOrderId: z.string(),
  number: z.string().nullable(),
  batchNumber: z.string().nullable(),
  status: z.string().nullable(),
  issued: z.string(),
  returned: z.string(),
  atWorkOrder: z.string(),
})
export type WorkOrderUse = z.infer<typeof workOrderUseSchema>

export const registerAnswerSchema = z.object({ opened: z.boolean(), entryId: z.string().nullable(), reference: z.string().nullable(), shippedGoods: z.boolean().nullable(), words: z.string(), wordsIt: z.string().optional() }).transform(readersOwnWords)
export type RegisterAnswer = z.infer<typeof registerAnswerSchema>

export const recordAnswerSchema = z.object({
  result: resultSchema,
  effect: z.string(),
  lot: lotSchema,
  checklist: checklistSchema,
  // FR-1f: `otherCustomers` — it also went to work orders of customers the person does not reach (never named). Optional: an older API.
  trace: z.object({ law: z.string(), workOrders: z.array(workOrderUseSchema), register: registerAnswerSchema.nullable(), otherCustomers: z.boolean().optional() }).nullable(),
})
export type RecordAnswer = z.infer<typeof recordAnswerSchema>

export const settingsSchema = z.object({
  companyId: z.string().nullable(),
  crViEvidenceRule: z.enum(EVIDENCE_RULES),
  source: z.enum(SETTING_SOURCES),
  words: z.string(),
  default: z.enum(EVIDENCE_RULES),
  legalLimitMgKg: z.string(),
  law: z.string(),
  version: z.number(),
  updatedAt: z.string().nullable(),
  updatedById: z.string().nullable(),
})
export type LabSettings = z.infer<typeof settingsSchema>

const decidedSchema = z.object({ lot: lotSchema, checklist: checklistSchema })
export type Decided = z.infer<typeof decidedSchema> & { trace?: { workOrders: WorkOrderUse[]; otherCustomers?: boolean | undefined /* FR-1f */ } }

const enc = encodeURIComponent
const lotPath = (lotId: string) => `/quality/lots/${enc(lotId)}`

/** GET /quality/lots/:lotId: the lot, the rule in force, its results, documents and the release checklist for the viewer. */
export function getLot(api: ApiClient, lotId: string, signal?: AbortSignal): Promise<LotDetail> {
  return api.get(lotPath(lotId), { schema: lotDetailSchema, signal })
}

/** GET /quality/settings: the Cr VI evidence rule in force for the company (or tenant-wide without one). */
export async function getSettings(api: ApiClient, companyId: string | null, signal?: AbortSignal): Promise<LabSettings> {
  const answer = await api.get('/quality/settings', { query: companyId ? { companyId } : {}, schema: z.object({ settings: settingsSchema }), signal })
  return answer.settings
}

/** PUT /quality/settings: loosening needs the reason, then the step-up (the caller's guard). */
export async function saveSettings(api: ApiClient, input: { companyId: string | null; rule: EvidenceRule; version: number; reason: string | null }): Promise<LabSettings> {
  const answer = await api.request('PUT', '/quality/settings', {
    body: { companyId: input.companyId, crViEvidenceRule: input.rule, version: input.version, reason: input.reason },
    schema: z.object({ settings: settingsSchema, previousRule: z.enum(EVIDENCE_RULES) }),
    idempotencyKey: newIdempotencyKey(),
  })
  return answer.settings
}

/** The report's or document's file as the API announces it. */
export interface PickedFile {
  readonly name: string
  readonly contentType: string
  readonly size: number
  readonly bytes: ArrayBuffer
}

/** Reads a chosen file (its bytes are hashed and sent to the store). */
export async function pickedFile(file: File): Promise<PickedFile> {
  return { name: file.name, contentType: file.type || 'application/pdf', size: file.size, bytes: await file.arrayBuffer() }
}

const announced = z.object({ file: z.object({ id: z.string() }).passthrough(), upload: presignedSchema })

/** Announces the file on the lot (POST …/results/report or …/documents/upload), sends it to the store; the file's id. */
async function upload(api: ApiClient, path: string, file: PickedFile): Promise<string> {
  const sha256 = await sha256Hex(file.bytes)
  const answer = await api.post(path, {
    body: { originalName: file.name, contentType: file.contentType, sizeBytes: file.size, sha256 },
    schema: announced,
    idempotencyKey: newIdempotencyKey(),
  })
  await putToStore(answer.upload as Presigned, file.bytes)
  return answer.file.id
}

export interface ResultInput {
  readonly method: string
  readonly valueMgKg: string | null
  readonly belowDetectionLimit: boolean
  readonly detectionLimitMgKg: string | null
  readonly lab: string
  readonly reportNumber: string | null
  readonly testedOn: string
  readonly evidence: CrViEvidence
  readonly article: string | null
  readonly periodFrom: string | null
  readonly periodTo: string | null
  readonly note: string | null
  /** B-W2b-288 (FU2:03): the lab's price (money.cost), or none. */
  readonly cost?: { readonly cents: number; readonly currency: string } | null
}

/** Announces the report, sends it, then records the result on the lot (the record call confirms the file). */
export async function recordResult(api: ApiClient, lotId: string, version: number, input: ResultInput, file: PickedFile): Promise<RecordAnswer> {
  const fileId = await upload(api, `${lotPath(lotId)}/results/report`, file)
  return api.post(`${lotPath(lotId)}/results`, {
    body: {
      version,
      test: 'CR_VI',
      method: input.method,
      ...(input.belowDetectionLimit ? { belowDetectionLimit: true, detectionLimitMgKg: input.detectionLimitMgKg } : { valueMgKg: input.valueMgKg }),
      lab: input.lab,
      reportNumber: input.reportNumber,
      testedOn: input.testedOn,
      evidence: input.evidence,
      ...(input.evidence === 'SUPPLIER_REPORT' ? { article: input.article, periodFrom: input.periodFrom, periodTo: input.periodTo } : {}),
      note: input.note,
      fileId,
      // B-W2b-288 (FU2:03): sent only when typed (the API refuses it without the cost grain).
      ...(input.cost ? { cost: input.cost } : {}),
    },
    schema: recordAnswerSchema,
    idempotencyKey: newIdempotencyKey(),
  })
}

export interface DocumentInput {
  readonly kind: LotDocumentKind
  readonly validTo: string | null
  readonly note: string | null
}

/** Announces a supplier document, sends it, then attaches it to the lot (the attach call confirms the file). */
export async function attachDocument(api: ApiClient, lotId: string, input: DocumentInput, file: PickedFile): Promise<{ documents: LotDocument[]; checklist: LotChecklist }> {
  const fileId = await upload(api, `${lotPath(lotId)}/documents/upload`, file)
  return api.post(`${lotPath(lotId)}/documents`, {
    body: { fileId, kind: input.kind, validTo: input.validTo, note: input.note },
    schema: z.object({ documents: z.array(documentSchema), checklist: checklistSchema }),
    idempotencyKey: newIdempotencyKey(),
  })
}

export type LotDecision = 'release' | 'reject' | 'block' | 'unblock' | 'clearHold'

const DECISION_PATH: Record<LotDecision, string> = { release: 'release', reject: 'reject', block: 'block', unblock: 'unblock', clearHold: 'hold/clear' }

/** A decision on the lot with its version: release and reject take the typed code; the others the reason. */
export async function decideLot(api: ApiClient, lotId: string, decision: LotDecision, body: { version: number; confirmCode?: string; reason?: string; note?: string | null; override?: OverrideInput }): Promise<Decided> {
  // owr-ov-f2 (BLOCKS F25): a release or unblock under concession carries the override (the reason, its code).
  const passed = body.override && (decision === 'release' || decision === 'unblock') ? { override: body.override } : {}
  const payload =
    decision === 'release'
      ? { version: body.version, confirmCode: body.confirmCode ?? '', note: body.note ?? null, ...passed }
      : decision === 'reject'
        ? { version: body.version, confirmCode: body.confirmCode ?? '', reason: body.reason ?? '' }
        : { version: body.version, reason: body.reason ?? '', ...passed }
  return api.post(`${lotPath(lotId)}/${DECISION_PATH[decision]}`, {
    body: payload,
    schema: decidedSchema.extend({ trace: z.object({ workOrders: z.array(workOrderUseSchema), otherCustomers: z.boolean().optional() /* FR-1f */ }).optional() }),
    idempotencyKey: newIdempotencyKey(),
  })
}

/** GET /files/<id>/download: a presigned GET that lives 60 seconds (the report or document, as an attachment). */
export async function downloadAddress(api: ApiClient, fileId: string): Promise<string> {
  const answer = await api.get(`/files/${enc(fileId)}/download`, { schema: z.object({ download: presignedSchema }) })
  const url = answer.download.url
  return url.startsWith('/') && !url.startsWith('//') ? `/api${url}` : url
}

export { CR_VI_METHODS, type Lot }

// ---- N33: the lots list, page by page, and its tiles ----------------------------------------------------------------------------

const lotPage = z.object({ lots: z.array(lotSchema), nextCursor: z.string().nullable() })
const BESIDE = ['onHold', 'waiting', 'failed'] as const
const words = (q: string) => (q.trim() ? { q: q.trim().slice(0, 60) } : {})

/** GET /quality/lots: the rows of a view under the filter bar and the search, newest received first. */
export const listLotTests = (api: ApiClient, filters: LotFilters, cursor: string | null = null, limit = 50, signal?: AbortSignal) => {
  const f = LOTS_BAR.term(filters)
  const beside = BESIDE.find((view) => view === filters.view)
  return api.get('/quality/lots', { query: { ...(beside ? { view: beside } : {}), ...(f ? { f } : {}), ...words(filters.q), ...(cursor ? { cursor } : {}), limit }, schema: lotPage, signal })
}

/** GET /quality/lots/counts: the tiles, under the bar (but for its status: each tile picks its own) and the search. */
export const countLotTests = (api: ApiClient, filters: LotFilters, signal?: AbortSignal): Promise<LotTileCounts> => {
  const f = LOTS_BAR.counts(filters)
  return api.get('/quality/lots/counts', { query: { ...(f ? { f } : {}), ...words(filters.q) }, schema: z.object({ onHold: z.number(), waiting: z.number(), failed: z.number(), released: z.number() }), signal })
}
