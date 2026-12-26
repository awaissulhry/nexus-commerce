/**
 * Did an old value go back? `POST /advertising/changes/:id/undo` answers 200 also when nothing went back: it is too late, somebody changed
 * it since, it was taken back before. Only `reversed` counts. A page that reads the status alone says "Taken back" over a value that stands. Pure.
 */
interface UndoAnswer { ok?: unknown; reversed?: unknown; reason?: unknown; error?: unknown; message?: unknown; details?: unknown }
const read = (body: unknown): UndoAnswer => (body && typeof body === 'object' ? (body as UndoAnswer) : {})
/** The answer of an undo that put nothing back. */
export const nothingBack = (body: unknown): boolean => read(body).reversed === 0
export const wentBack = (status: number, body: unknown): boolean => status >= 200 && status < 300 && read(body).ok !== false && !nothingBack(body)
/** Why not, as the server says it: for all, or for its first line. */
export function whyNotBack(body: unknown): unknown {
  const b = read(body), line = (Array.isArray(b.details) ? (b.details as Array<{ reason?: unknown } | null>) : []).find((d) => typeof d?.reason === 'string' && d.reason)
  return b.reason ?? b.error ?? b.message ?? line?.reason
}
