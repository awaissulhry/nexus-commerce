/**
 * ISR v2 IN-8 (lead ruling on I27) — the phone line card has no visible scan box: a Bluetooth scanner (a keyboard
 * wedge) still scans there. The timing is the DS floor reader (`createWedgeReader`: keys ≤ 50 ms apart on average, one
 * pause up to 3×); this adds the phone's rules: at least 4 characters, Enter ends it, and nothing is read while a text
 * field, a text area or a select has focus or a dialog is open. A scan goes to the SAME scan handler as the scan box.
 * Pure: no DOM, no timers.
 */
import { createWedgeReader, type WedgeStep } from '@/design-system/floor'

export const PHONE_WEDGE = { maxKeyGapMs: 50, minLength: 4, terminators: ['Enter'] } as const

/** Where the focus is, as the listener sees it. */
export interface WedgeFocus {
  /** `tagName` of the focused element, upper case ('INPUT', 'BODY', 'BUTTON'…); null = nothing. */
  tag: string | null
  editable?: boolean
  /** The focused element (or the page) sits in an open dialog. */
  inDialog?: boolean
}

/** The listener reads keys only when no field has focus and no dialog is open. */
export function wedgeListens(f: WedgeFocus): boolean {
  if (f.inDialog || f.editable) return false
  return !(f.tag === 'INPUT' || f.tag === 'TEXTAREA' || f.tag === 'SELECT')
}

export interface PhoneWedge {
  /** A key at `at` ms with the focus as it is now. `scan` = hand `code` to the scan handler and swallow the Enter. */
  key(key: string, at: number, focus: WedgeFocus): WedgeStep
  reset(): void
}

export function createPhoneWedge(): PhoneWedge {
  const reader = createWedgeReader({ ...PHONE_WEDGE, terminators: [...PHONE_WEDGE.terminators] })
  return {
    key(key, at, focus) {
      if (!wedgeListens(focus)) {
        reader.reset()
        return { kind: 'ignore' }
      }
      return reader.key(key, at)
    },
    reset: () => reader.reset(),
  }
}
