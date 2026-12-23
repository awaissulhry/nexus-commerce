import { describe, expect, it } from 'vitest'
import { CATALOGUE } from './messages'
import { LOCALES } from './locales'

/**
 * A text on the screen speaks to the person who reads it: never to the people who build the app, and never of a thing that is not
 * there. What the app cannot do is said as it is today, with what to do instead, or not at all.
 */
const FORBIDDEN: ReadonlyArray<{ readonly what: string; readonly pattern: RegExp }> = [
  { what: 'a code of the builders (a gate, a requirement, a step)', pattern: /\bGATE-[A-Z]|\b(?:PRD|SCM|FIN|PLT|MES|QHS|LOG|SAL|SCR)-\d{2,3}\b|\bB-W\d|\bW[0-4][ab]?\b(?= )/ },
  { what: "the builders' notes of a decision", pattern: /Owner answer|Owner decision|the Owner decides|risposta (?:del titolare )?[HQ]\d+|\bH1\b/ },
  { what: 'a help desk nobody has', pattern: /Nexus support|(?:supporto|assistenza) Nexus/i },
  { what: 'a page or a part that is only promised', pattern: /comes? (?:in|with) a later|in a later (?:step|wave|version|job|release)\b(?! of)|\bcomes? (?:later|soon)\b(?=\.?$)|not built yet|is not here yet \(|un'ondata successiva|una versione successiva\.?$|\barriv(?:a|erà|eranno|ano) (?:più avanti|presto)\.?$/i },
]
/** What comes later here is the goods, the sizes, a file of an order or a paper somebody signs, never a part of the app. */
const TRUE_LATER = new Set([
  'file-asks:waits.sizesLater', 'portal-order-page:filesTab.waiting.sizesLater', 'office-packages:way.WITHOUT_text', 'orders-sheet:part.comeLater',
  'floor-issue:pad.onHandOnly', 'order-draft:review.open_one', 'order-draft:review.open_other', 'order-record-flow:mockup.noneSub', 'portal-orders:look.mock.noneHint',
  'planning-exceptions:s.MOVE_LATER', 'portal-packages:page.invoice', 'office-packages:portal.invoice',
  'leaving:took.reason',
])

describe('the words of the app', () => {
  for (const locale of LOCALES) {
    it(`${locale}: no text speaks to the builders or promises a part that is not there`, () => {
      const found: string[] = []
      for (const [catalogue, words] of Object.entries(CATALOGUE[locale])) {
        // The design system's own test pages (/design) are for the builders.
        if (/^ds-|^lists$|^lines-grid$/.test(catalogue)) continue
        for (const [key, text] of Object.entries(words)) {
          if (TRUE_LATER.has(`${catalogue}:${key}`)) continue
          for (const { what, pattern } of FORBIDDEN) if (pattern.test(text)) found.push(`${catalogue}:${key} — ${what}: "${text}"`)
        }
      }
      expect(found).toEqual([])
    })
  }
})
