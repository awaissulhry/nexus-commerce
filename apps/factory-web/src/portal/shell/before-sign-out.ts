/**
 * What must go while the person is still signed in: an answer that waits for its Undo. A page hands it in while it stands; signing out waits for it,
 * for a few seconds at most, so a server that does not answer keeps nobody in.
 */
const waiting = new Set<() => Promise<void>>()
const AT_MOST_MS = 5_000

/** Hands it in; the answer takes it back. */
export function beforeSignOut(work: () => Promise<void>): () => void {
  waiting.add(work)
  return () => void waiting.delete(work)
}

export async function finishBeforeSignOut(atMost: number = AT_MOST_MS): Promise<void> {
  if (waiting.size === 0) return
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([Promise.allSettled([...waiting].map((work) => work())), new Promise((resolve) => (timer = setTimeout(resolve, atMost)))])
  clearTimeout(timer)
}
