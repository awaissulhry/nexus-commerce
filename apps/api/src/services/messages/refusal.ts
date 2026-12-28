/**
 * Messages — a press that cannot be done: a code the page acts on and one plain sentence. Services throw it; the route
 * answers `{ error, code, … }` with the status (routes/messages.routes.ts, `answering`).
 */
import { REFUSAL_WORDS, type RefusalCode } from '@nexus/shared/messages'

const STATUS: Partial<Record<RefusalCode, number>> = {
  BAD_INPUT: 400, NOT_FOUND: 404, CHECK: 422, TOO_BIG: 413, FILE_KIND: 415, AI_OFF: 503, AI_FAILED: 502, STORAGE_OFF: 503, BUDGET: 429, NOT_READY: 501,
}

export class MessageRefusal extends Error {
  readonly statusCode: number
  constructor(readonly code: RefusalCode, words?: string, readonly extra: Record<string, unknown> = {}) {
    super(words ?? REFUSAL_WORDS[code])
    this.name = 'MessageRefusal'
    this.statusCode = STATUS[code] ?? 409
  }
}
export const refuse = (code: RefusalCode, words?: string, extra?: Record<string, unknown>): never => { throw new MessageRefusal(code, words, extra) }
