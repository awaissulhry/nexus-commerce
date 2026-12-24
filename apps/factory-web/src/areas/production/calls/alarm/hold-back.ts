/** "It is over" goes after this: so long it can be taken back here. The server has no way back from the end of a call, and until then everybody is still called. */
export const OVER_AFTER_MS = 10_000

/** Right after the line came, or moved, a press on it was meant for what stood there before. */
export const STILL_MS = 1_000

/** Does `act` after `ms`, unless what it gives back is called before. */
export function holdBack(act: () => void, ms: number): () => void {
  const timer = setTimeout(act, ms)
  return () => clearTimeout(timer)
}
