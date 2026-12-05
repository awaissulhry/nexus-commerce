import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createTranslator, messagesFor } from '../i18n/messages'

/**
 * owr-s5-words (S5's last look walk, look/S5.md § look-sheet; the lead 2026-12-05) — the "not decided" words of the orders sheet, per
 * place as the prototype says them: the ORDER row's leather summary "Not decided" (prototype sheet.js:82), the piece cell and the leather
 * select's first option "Not decided yet" (sheet.js:98, :117).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (locale: 'en' | 'it') => createTranslator(locale, messagesFor(locale, ['orders-sheet'])['orders-sheet']!)

describe('owr-s5-words: the sheet says "not decided" as the prototype, per place', () => {
  it('the order row reads its own key; the piece cell and the select keep the piece words', () => {
    const cells = read('./view/SheetCells.tsx')
    expect(cells).toContain("materials.map((material) => material ?? t('part.notDecidedOrder'))")
    expect(cells).toContain("{t('part.notDecided')}")
    expect(read('./view/OrdersSheet.tsx')).toContain("t('part.notDecided'))")
  })

  it('the words: "Not decided" on the order row, "Not decided yet" on the piece, in en and it', () => {
    expect(words('en')('part.notDecidedOrder')).toBe('Not decided')
    expect(words('en')('part.notDecided')).toBe('Not decided yet')
    expect(words('it')('part.notDecidedOrder')).toBe('Non deciso')
    expect(words('it')('part.notDecided')).toBe('Non ancora deciso')
  })
})
