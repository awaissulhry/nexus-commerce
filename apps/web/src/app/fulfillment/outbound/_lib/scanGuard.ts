/**
 * Outbound — a scanner is a keyboard: "ZZ-PAN-S" and Enter. While no field has the focus, every letter of a code was a key
 * of the page, and "P" of the pack station packs the parcel and BUYS its label. This keeps the two apart:
 *
 *   - a single-letter key runs only when nothing else was typed for a pause before and after it (`KEY_PAUSE_MS`);
 *     Shift says nothing: a scanner holds it for every capital letter;
 *   - letters that follow each other faster belong together, and none of them is a key;
 *   - Enter behind them ends the scan: it never presses the button that has the focus.
 *
 * Pure: no DOM, no timers. `useScanGuard.ts` binds it. What is a scan is said by the design system's reader.
 */
import { createWedgeReader, WEDGE_PAUSE_FACTOR } from '@/design-system/floor'

/** Longer than the slowest scanner's pause between two letters, short for a person who presses one key. */
export const KEY_PAUSE_MS = 250

export interface GuardStep {
  /** This key belongs to the letters before it: no other listener may have it, and a key that waits does not run. */
  together: boolean
  /** The whole code, on the Enter that ends it. */
  code: string | null
}

export interface ScanGuard {
  /** A key pressed at `at` ms while no text field has the focus. */
  key(key: string, at: number): GuardStep
  /** The focus went into a field or a window opened: forget the letters. */
  reset(): void
}

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock'])

export function createScanGuard(pauseMs: number = KEY_PAUSE_MS): ScanGuard {
  const reader = createWedgeReader({ maxKeyGapMs: pauseMs / WEDGE_PAUSE_FACTOR, terminators: ['Enter'] })
  let last: number | null = null
  const reset = () => { last = null; reader.reset() }
  return {
    key(key, at) {
      if (MODIFIERS.has(key)) return { together: false, code: null }
      const together = last !== null && at - last < pauseMs
      const step = reader.key(key, at)
      last = key.length === 1 ? at : null
      return { together: together && (key.length === 1 || key === 'Enter'), code: step.kind === 'scan' ? step.code : null }
    },
    reset,
  }
}
