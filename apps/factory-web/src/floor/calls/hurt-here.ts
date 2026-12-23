/**
 * Help could not open, so its red button and the number stand on the page the person is on (./view/HurtHere). Until when (pure).
 */
export interface HurtHereAsked {
  /** The device could neither keep nor send the press. */
  readonly failed: boolean
  /** My own open calls that were there when I asked for Help: they are no answer to it. None after a press: whatever call is open then is its answer. */
  readonly known: readonly string[]
}

export function hurtStands(now: {
  readonly asked: HurtHereAsked | null
  /** A page did not open: the person reads that they stay here. */
  readonly moveHeld: boolean
  readonly online: boolean
  /** A press waits on this device. */
  readonly waits: boolean
  readonly own: readonly { readonly id: string }[]
}): boolean {
  const { asked, moveHeld, online, waits, own } = now
  if (asked === null && !moveHeld) return false
  if (!online || waits || asked?.failed) return true
  // The network is back and the call is out: its own line says the rest. A call of before says nothing of what the person needs now.
  return !own.some((call) => !(asked?.known ?? []).includes(call.id))
}
