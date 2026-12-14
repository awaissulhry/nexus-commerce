/**
 * Outbound v2 (P1 §1a, ruling R-7) — the ONE key hint of a grid page, in words: "Keys: / Search · j Next row · …".
 * Framework-free so the tests read it in Node. A hint is a key as printed and what it does; a page may add hints that
 * are not single keys ("1–4 Tabs", "Shift+click ticks a range").
 */

export interface KeyHint {
  /** The key as printed: "/", "j", "Enter", "1–4", "Shift+click". */
  keyLabel: string
  label: string
  /** The key is held now (`gridShortcutHints`): it is left out, never listed as working. */
  disabled?: boolean
}

/** "Keys: <key> <label> · …" for the keys that work now; empty when there is none. */
export function keyHintWords(hints: readonly KeyHint[]): string {
  const working = hints.filter(h => !h.disabled)
  return working.length ? `Keys: ${working.map(h => `${h.keyLabel} ${h.label}`).join(' · ')}` : ''
}

/** The sheet `?`: pinned by a click, else shown on hover or focus unless Esc / a second click closed it since. */
export function keyHintShown(s: { hover: boolean; focus: boolean; pinned: boolean; dismissed: boolean }): boolean {
  return s.pinned || (!s.dismissed && (s.hover || s.focus))
}
