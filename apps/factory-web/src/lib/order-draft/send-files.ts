import { newIdempotencyKey } from '../api/client'
import { askTwice } from '../api/sure'
import { contentTypeOf } from '../record-thread/attachments/model'
import { putToStore, sha256Hex } from '../../record-panels/store'
import { heldProblem } from '../request-compose/files'
import type { OrderDraftPort } from './api-port'
import { draftFileCount, DRAFT_FILES_MAX } from './model'
import type { DraftFile, DraftFilePart, DraftRecord } from './schema'
import type { UploadRow } from './view/files'

type FilesPort = Pick<OrderDraftPort, 'announceFile' | 'completeFile'>
const typeOf = (file: File): string => contentTypeOf(file).split(';')[0]!.trim().toLowerCase()

/** ONE file onto a draft (or one of its lines): announced, its bytes PUT to the store, completed; its answer says what the store made of it. */
export async function putDraftFile(port: FilesPort, requestId: string, file: File, place: { readonly part: DraftFilePart; readonly lineId?: string | null; readonly name?: string }, key: string = newIdempotencyKey()): Promise<DraftFile> {
  const contentType = typeOf(file)
  const bytes = await file.arrayBuffer()
  const { file: announced, upload } = await port.announceFile(requestId, { part: place.part, ...(place.lineId ? { lineId: place.lineId } : {}), originalName: place.name ?? file.name, contentType, sizeBytes: file.size, sha256: await sha256Hex(bytes) }, key)
  await putToStore(upload, new Blob([bytes], { type: contentType }))
  return askTwice((completeKey) => port.completeFile(requestId, announced.id, completeKey), announced.id)
}

/**
 * F-CP-151 (B-CP-072; D14) — files onto a draft or one of its lines, one after the other: each is checked as the API will (kinds and sizes,
 * never a page or a script), then goes up (held for the virus scan where one runs). One that does not go never stops the others: its row
 * says why. The host reads the draft again after it (a file moves no version of the draft).
 */
export async function sendDraftFiles(input: {
  readonly port: FilesPort
  readonly request: DraftRecord['request']
  readonly part: DraftFilePart
  readonly lineId: string | null
  readonly files: readonly File[]
  /** What goes up now, and what did not go. */
  readonly onRows: (change: (rows: UploadRow[]) => UploadRow[]) => void
  readonly words: { readonly full: string; readonly problem: (key: string, params?: Readonly<Record<string, string | number>>) => string; readonly failure: (error: unknown) => string }
}): Promise<void> {
  const { port, request, part, lineId, onRows, words } = input
  let room = DRAFT_FILES_MAX - draftFileCount(request)
  for (const file of input.files) {
    const key = newIdempotencyKey()
    const row = { key, part, lineId, name: file.name }
    const found = room <= 0 ? null : heldProblem({ name: file.name, type: typeOf(file), size: file.size })
    const why = room <= 0 ? words.full : found ? words.problem(found.key, found.params) : null
    if (why !== null) {
      onRows((rows) => [...rows, { ...row, state: 'failed', failure: why }])
      continue
    }
    room -= 1
    onRows((rows) => [...rows, { ...row, state: 'uploading' }])
    try {
      const sent = await putDraftFile(port, request.id, file, { part, lineId }, key)
      // It went, and it is not there: it did not arrive whole, or it is not safe. One that the virus check still looks at is on its way.
      const bad = sent.held === false && sent.status !== 'AVAILABLE'
      onRows((rows) => (bad ? rows.map((entry) => (entry.key === key ? { ...entry, state: 'failed' as const, failure: words.problem('files.problem.bad') } : entry)) : rows.filter((entry) => entry.key !== key)))
    } catch (error) {
      onRows((rows) => rows.map((entry) => (entry.key === key ? { ...entry, state: 'failed' as const, failure: words.failure(error) } : entry)))
    }
  }
}
