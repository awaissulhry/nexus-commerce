import { undoSecondsLeft } from '@nexus/factory-domain/inventory/stock-now/acts'
import { serverClock } from '../../../core/time'

/** The answer of a press with the seconds its Undo still has now: also when the same press is answered again later. */
export function withUndoLeft<T extends { readonly undoUntil: string }>({ undoUntil, ...answer }: T): Omit<T, 'undoUntil'> & { readonly undoSeconds: number } {
  return { ...answer, undoSeconds: undoSecondsLeft(undoUntil, serverClock.now()) }
}
