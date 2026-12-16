/**
 * Outbound v2 — the key hints a page prints (lead ruling R3, 2026-12-11; KIT §F "j Next row"): a letter key in lower
 * case, as it is typed, and the tab keys as ONE hint "1–n Tabs" (the form every Outbound page uses). Pure.
 *
 *   keyHintWords(hints, tabKeys)   the page's hints from `useGridShortcuts`, printed the Outbound way
 */

interface Hint { key: string; keyLabel: string; label: string; disabled: boolean }

/** A single letter in lower case; Enter, Esc, "/" and the rest as the DS prints them. */
const keyWord = (label: string): string => (/^[A-Za-z]$/.test(label) ? label.toLowerCase() : label)

/** The hints with lower-case letters; the tab keys (`tabKeys`, in order) folded into one "1–n Tabs" where the first was. */
export function keyHintWords<T extends Hint>(hints: readonly T[], tabKeys: readonly string[] = []): T[] {
  const tabs = new Set(tabKeys)
  const out: T[] = []
  let folded = false
  for (const h of hints) {
    if (tabs.has(h.key)) {
      if (folded) continue
      folded = true
      out.push({ ...h, keyLabel: tabKeys.length > 1 ? `${tabKeys[0]}–${tabKeys[tabKeys.length - 1]}` : tabKeys[0], label: 'Tabs', disabled: false })
      continue
    }
    out.push({ ...h, keyLabel: keyWord(h.keyLabel) })
  }
  return out
}
