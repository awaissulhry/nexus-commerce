/**
 * Outbound v2 (P1 §1a, ruling R-7) — the ONE key hint of a grid page, in words: "Keys: / Search · j Next row · …".
 * Framework-free so the tests read it in Node. A hint is a key as printed and what it does; a page may add hints that
 * are not single keys ("1–4 Tabs", "Shift+click ticks a range").
 */

export interface KeyHint {
  /** The key as printed: "/", "j", "Enter", "1–4", "Shift+click". */
  keyLabel: string
  label: string
}

/** "Keys: <key> <label> · …"; empty when there is no hint. */
export function keyHintWords(hints: readonly KeyHint[]): string {
  return hints.length ? `Keys: ${hints.map(h => `${h.keyLabel} ${h.label}`).join(' · ')}` : ''
}
