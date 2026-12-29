/**
 * Returns — every read and write of its pages (`/api/returns/desk`). An answer is `{ data }` or `{ error, code }`: the error is a
 * sentence to show. A press that must not run twice carries an Idempotency-Key (lib/command-key.ts); the same key gives the first
 * answer again, so a second press after a lost answer never pays twice.
 */
import type { CommandKey } from '@/lib/command-key'
import { getBackendUrl } from '@/lib/backend-url'
import { get, send, upload, type Answer } from '../../../messages/_lib/api'
import { saveFile } from '../../../insights/_lib/api'

export type { Answer }
export const DESK = '/returns/desk'
const id = encodeURIComponent
export const deskOf = (returnId: string, what = ''): string => `${DESK}/${id(returnId)}${what}`
export const read = <T,>(path: string, signal?: AbortSignal): Promise<Answer<T>> => get<T>(path, signal)
export const press = <T,>(path: string, body: unknown = {}, key?: CommandKey): Promise<Answer<T>> => send<T>('POST', path, body, { key })
export const put = <T,>(path: string, body: unknown): Promise<Answer<T>> => send<T>('PUT', path, body)
export const drop = <T,>(path: string, body?: unknown): Promise<Answer<T>> => send<T>('DELETE', path, body)

// The older addresses that stay (the photos, the label, the guarantee, the papers).
const OLD = '/fulfillment/returns'
export const addPhoto = (returnId: string, itemId: string, file: File) => upload<{ url: string; photoUrls: string[] }>(`${OLD}/${id(returnId)}/items/${id(itemId)}/upload-photo`, file)
export const dropPhoto = (returnId: string, itemId: string, url: string) => send<{ photoUrls: string[] }>('DELETE', `${OLD}/${id(returnId)}/items/${id(itemId)}/photos`, { url })
/** The price that the window named goes with the press: a label that became dearer is not bought. */
export const makeLabel = (returnId: string, cents: number | null) => send<{ dryRun?: boolean; labelUrl?: string; trackingNumber?: string }>('POST', `${OLD}/${id(returnId)}/generate-label`, cents === null ? {} : { cents })
export const attachLabel = (returnId: string, label: { url: string; carrier: string; trackingNumber: string }) => send('POST', `${OLD}/${id(returnId)}/label`, label)
export const dropLabel = (returnId: string, onlyHere: boolean) => send('DELETE', `${OLD}/${id(returnId)}/label${onlyHere ? '?onlyHere=1' : ''}`)
export const saveGuarantee = (returnId: string, body: Record<string, unknown>) => send('PATCH', `${OLD}/${id(returnId)}/warranty`, body)
export const giveNumber = (refundId: string) => send<{ creditNoteNumber?: string; alreadyAssigned?: boolean }>('POST', `/fulfillment/refunds/${id(refundId)}/credit-note/assign`, {})
export const withdrawalForm = (returnId: string, number: string) => saveFile(`${OLD}/${id(returnId)}/modulo-recesso.pdf`, `withdrawal-${number}.pdf`)
export const creditNoteXml = (refundId: string) => saveFile(`/fulfillment/refunds/${id(refundId)}/credit-note/xml`, 'credit-note.xml')

/** Reads a file of Returns and saves it; the heads say how many rows it has. */
export async function saveReturnsFile(path: string, name: string): Promise<{ problem: string | null; rows: number | null; cut: boolean }> {
  try {
    const response = await fetch(`${getBackendUrl()}/api${path}`, { cache: 'no-store' })
    if (!response.ok) { const body = (await response.json().catch(() => null)) as { error?: string } | null; return { problem: body?.error ?? 'Nexus could not make the file. Try again.', rows: null, cut: false } }
    const href = URL.createObjectURL(await response.blob())
    const link = document.createElement('a')
    link.href = href
    link.download = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? name
    link.click()
    setTimeout(() => URL.revokeObjectURL(href), 10_000)
    const rows = Number(response.headers.get('x-returns-rows') ?? NaN)
    return { problem: null, rows: Number.isFinite(rows) ? rows : null, cut: response.headers.get('x-returns-cut') === '1' }
  } catch { return { problem: 'Nexus could not be reached. Check your connection and try again.', rows: null, cut: false } }
}
