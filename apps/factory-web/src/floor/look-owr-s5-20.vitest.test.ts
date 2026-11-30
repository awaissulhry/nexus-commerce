import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator } from '../lib/i18n/messages'
import { dayOf } from '../lib/record-thread/parts/time'
import { BASKET_ID, chatRow, NOW } from './chat/fixtures'
import { chatTitleOf, listRowsOf, type ChatWords } from './chat/model'
import { chatsNamed, listHitsOf } from './chat/search'

/**
 * owr-s5-20 — the floor chat, the tablet, the design sheet (look/S5.md rows named per block). Written, run at the end (Owner rule
 * "checks only at the end"). Made-up codes and names only.
 */

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const CODE = 'BN-NZ-0001J2-2'
const chatWords = (locale: 'en' | 'it' = 'en'): ChatWords => ({ t: createTranslator(locale, catalogueFor(locale, 'floor-chat', 'office')), locale, today: dayOf(NOW) })

describe('step 1 — a basket\'s chat is named by the basket\'s NAME, never its card code (S5-2 (1), S5-3 (1), S5-3b (1))', () => {
  const rows = listRowsOf([chatRow('EVERYBODY'), chatRow('BASKET', { title: CODE })], {}, {}, chatWords())
  const basket = rows.find((row) => row.kind === 'BASKET')!

  it('the list row says "B-0001J2"; "Open the basket" keeps the card code; Floor · everybody keeps its words', () => {
    expect(basket.title).toBe('B-0001J2')
    expect(basket.basket).toMatchObject({ id: BASKET_ID, code: CODE })
    expect(rows.find((row) => row.kind === 'EVERYBODY')!.title).toBe('Floor · everybody')
    expect(chatTitleOf({ kind: 'BASKET', title: CODE }, chatWords().t)).toBe('B-0001J2')
    expect(chatTitleOf({ kind: 'BASKET', title: 'B-0405' }, chatWords().t)).toBe('B-0405')
    expect(chatTitleOf({ kind: 'EVERYBODY', title: null }, chatWords('it').t)).toBe('Reparto · tutti')
  })

  it('the search finds the chat by its name (prototype info.plain), not by the card code; a hit carries the row (its name)', () => {
    expect(chatsNamed(rows, 'B-0001J2').map((row) => row.key)).toEqual([BASKET_ID])
    expect(chatsNamed(rows, 'BN-NZ')).toEqual([])
    const hits = listHitsOf([{ key: BASKET_ID, messageId: 'm-1', text: 'late', face: 'OFFICE', name: null, kind: 'TEXT', at: NOW, file: null, seconds: null }], { q: 'late', kind: 'ALL', from: null }, rows, new Set(), chatWords())
    expect(hits[0]!.row!.title).toBe('B-0001J2')
  })

  it('the chat head, the list row and the hit row all draw the row\'s title (one name)', () => {
    expect(src('./chat/view/Conversation.tsx')).toContain("const title = row?.title ?? (model.key === EVERYBODY ? t('everybody.title') : t('head.chat'))")
    expect(src('./chat/view/FloorChatView.tsx')).toContain("<b className=\"fw-cp-ell\">{hit.row?.title ?? t('head.chat')}</b>")
    expect(src('./chat/model.ts')).toContain('title: chatTitleOf(row, words.t),')
  })
})
