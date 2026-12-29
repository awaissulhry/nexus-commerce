/**
 * A report of an accident that the office has not got yet, or a photo of one, goes by itself whatever page is open, but only while its person is signed in
 * (tasks/incident/unsent.ts). Who signs out leaves it behind until they sign in here again. So "Sign out" asks first: stay, or go and leave it here.
 *
 *   asks      the person's own "Sign out", and the end of a crew. Nothing else asks: no page takes a report away any more, and the sign-out of a tablet that
 *             nobody touched says it in its warning
 *   went      it reached the office while the question stood there: the question goes, and they stay signed in. A report without a name and the sign-out of its
 *             person in the same second would say who it was
 */
/** `returnPhoto`: a photo of a return that is recorded already (tasks/returns-in/waiting-photos.ts). */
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

  /** What a sign-out would leave behind now; null: nothing, or somebody else is signed in: then the question was not theirs. */
  readonly holds = (lost: LostByLeaving | null): void => {
    this.lost = lost
    if (lost === null) this.say(null)
  }

  /** The person's own tap would sign them out. True: they are asked, and `go` waits for the answer. */
  readonly asks = (go: () => void): boolean => {
    if (this.lost === null) return false
    this.say({ lost: this.lost, go })
    return true
  }

  readonly stay = (): void => this.say(null)
  readonly leave = (): void => {
    const go = this.asked?.go
    this.holds(null)
    go?.()
  }

  private say(asked: LeaveSnapshot | null): void {
    if (this.asked === asked) return
    this.asked = asked
    for (const listener of this.listeners) listener()
  }
}
