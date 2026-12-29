/** Shared publish-gate wording; extracted unchanged from the studio queue. */
export function gateNote(mode: string | null, channelLabel: string): string | null {
  switch (mode) {
    case 'gated':
      return `Sending to ${channelLabel} is switched off in Nexus, so nothing here can be sent again. Ask the person who runs Nexus to switch it on.`
    case 'dry-run':
      return `${channelLabel} is in test mode: Nexus says "sent", but the real listing does not change.`
    case 'sandbox':
      return `${channelLabel} is connected to its test shop. Updates go there, never to the real listing.`
    /**
     * 🔴 The ONLY mode that earns silence. Publishing is real, a retry does what it says, and there
     * is nothing to warn about.
     */
    case 'live':
      return null
    /**
     * 🔴 An unrecognised mode is NOT the same as `live`, and a shared `default` said it was.
     *
     * This is where the operator most needs telling — the console cannot vouch for what a retry
     * would do under a mode it does not know, and staying quiet reads as "publishing is normal".
     * My own `modeForChannel` two functions up already refuses to guess `'live'` for a channel the
     * server did not describe; falling through to silence here undid that reasoning one step later.
     *
     * ⚠ This warning is the PRECONDITION for opening the union (P2-4): an open union is safe only
     * when every consumer degrades safely, and until this branch existed, a mode the server added
     * tomorrow would have rendered as nothing at all.
     */
    default:
      return mode === null
        ? `Nexus does not know if sending to ${channelLabel} is switched on, so it cannot say if an update would arrive.`
        : `${channelLabel} is in a mode that this page does not know (${mode}), so it cannot say if an update would arrive.`
  }
}
