/**
 * Some things live only as long as their page: a report without a name (it is kept nowhere, so that nobody reads it on the device), and the photos of a
 * report that the office has not got yet. The page says so. But the bar at the foot takes the page away with one tap, and a danger that somebody reported
 * was gone without a word. So that tap asks first: stay here, or leave and lose it.
 *
 *   asks      the person's own taps that take the page away (moves.ts `push`, signing out, "report another"). Not Help: the way to it is never held
 *   went      it reached the office while the question stood there: nothing is lost any more, and the person goes where they wanted to
 */
/** `returnPhoto`: a photo of a return that is recorded already (tasks/returns-in). */
export type LostByLeaving = 'report' | 'photo' | 'returnPhoto'

export interface LeaveSnapshot {
  readonly lost: LostByLeaving
  readonly go: () => void
}

export class LeavePage {
  private lost: LostByLeaving | null = null
  private asked: LeaveSnapshot | null = null
  private readonly listeners = new Set<() => void>()

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  readonly getSnapshot = (): LeaveSnapshot | null => this.asked

  /** What the page alone holds now; null: nothing. */
  readonly holds = (lost: LostByLeaving | null): void => {
    this.lost = lost
    const go = lost === null ? this.asked?.go : undefined
    if (lost === null) this.say(null)
    go?.()
  }

  /** The page is gone, or what it held was thrown away on purpose. */
  readonly release = (): void => {
    this.lost = null
    this.say(null)
  }

  /** The person's own tap would take the page away. True: they are asked, and `go` waits for the answer. */
  readonly asks = (go: () => void): boolean => {
    if (this.lost === null) return false
    this.say({ lost: this.lost, go })
    return true
  }

  readonly stay = (): void => this.say(null)
  readonly leave = (): void => {
    const go = this.asked?.go
    this.release()
    go?.()
  }

  private say(asked: LeaveSnapshot | null): void {
    if (this.asked === asked) return
    this.asked = asked
    for (const listener of this.listeners) listener()
  }
}
