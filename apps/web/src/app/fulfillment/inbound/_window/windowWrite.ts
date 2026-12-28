/**
 * ISR v2 IN-6 — how a window tab asks the window to write. The window owns the one flash, the one 409 banner (the
 * server's sentence + "Load the new numbers") and the reload after every write (`windowModel.notesOn`: a write clears
 * the last answer). A tab only says what to send and what to say when it worked.
 */
import type { ExpectedEditOutcome, WindowFlash } from './windowModel'

export interface WriteAsk {
  method: 'POST' | 'PATCH' | 'DELETE'
  path: string
  /** JSON; a FormData goes as it is (a file). Left out: nothing is sent with it. */
  body?: unknown
  /** The flash when it worked (the answer's body is passed in). */
  done: (answer: unknown) => WindowFlash
  /** The flash title when it was refused (not a 409): "The problem was not added". */
  failTitle: string
}

/** saved · conflict (409: the banner shows) · refused (a flash says why; a form keeps what was typed). */
export type WindowSend = (ask: WriteAsk) => Promise<ExpectedEditOutcome>
