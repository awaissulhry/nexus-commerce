/**
 * The pad where a badge chooses its worker's first PIN stands on a tablet everybody uses: it belongs to the one badge that was scanned, and
 * not for long. Without React, so its two rules are tested as they are.
 */

/** Nobody touches the pad for this long: it goes back to the badge, so the next person never finds somebody else's. */
export const FIRST_PIN_IDLE_MS = 30_000

/** Each scan is a turn. An answer that comes back for an older one is dropped: on a slow line it would open that person's pad for the next. */
export function scanTurns() {
  let now = 0
  return {
    begin: (): number => (now += 1),
    isNow: (turn: number): boolean => turn === now,
  }
}

/**
 * Where somebody stands once their first PIN is stored: the pad of every day. It says why when the sign-in itself is refused, and takes the PIN again;
 * the pad that chooses would ask on, silent.
 */
export const afterFirstPin = (name: string | null) => ({ kind: 'pin', forName: name, afterFirst: true }) as const
/** The pads that go back to the badge by themselves: they stand for ONE person's badge on a tablet everybody uses. */
export const goesBackAlone = (step: { readonly kind: string; readonly first?: unknown; readonly afterFirst?: true }): boolean => (step.kind === 'change' && step.first !== undefined) || step.afterFirst === true

const TOUCHES = ['pointerdown', 'keydown'] as const
/** Calls `away` once when nobody touched the screen for `idleMs`; the answer ends the watch. */
export function whenLeftAlone(screen: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>, away: () => void, idleMs: number = FIRST_PIN_IDLE_MS): () => void {
  let timer = setTimeout(away, idleMs)
  const touched = () => {
    clearTimeout(timer)
    timer = setTimeout(away, idleMs)
  }
  for (const touch of TOUCHES) screen.addEventListener(touch, touched)
  return () => {
    clearTimeout(timer)
    for (const touch of TOUCHES) screen.removeEventListener(touch, touched)
  }
}
