import { DOES_NOT_OPEN_PATH } from '@nexus/factory-domain/files/opens'
import { isApiError, issuePath } from '../api/errors'

/**
 * A file that was sent and cannot be opened is refused by the server in words that say what to do. Some fifty places send a file, and each says
 * that it did not go in a line of its own; the server's words are said once more at the foot of the page, for all of them (lib/undo/place.tsx).
 * The client tells it here (lib/api/client.ts).
 */
export type FileRefused = { readonly en: string; readonly it: string }

export function fileRefusedOf(error: unknown): FileRefused | null {
  if (!isApiError(error)) return null
  return error.issues.find((issue) => issuePath(issue) === DOES_NOT_OPEN_PATH)?.words ?? null
}

const listeners = new Set<(words: FileRefused) => void>()

export function onFileRefused(listener: (words: FileRefused) => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** The error as it came; whoever listens on this page hears of a file that was refused. */
export function tellFileRefused<Failure>(error: Failure): Failure {
  const words = listeners.size > 0 ? fileRefusedOf(error) : null
  if (words) for (const listener of listeners) listener(words)
  return error
}
