'use client'

import { Lock, Tag } from 'lucide-react'
import { Note } from '../../note/Note'
import { useT } from '../../i18n/provider'
import { NS, type PricesDoor } from '../model'

/**
 * owr-s4-4 steps 4.2 / 4.3 — the note above the Prices sheet (prototype sheet.js `pricesPage`): the lock, "Only people who may see prices
 * open this page." in bold, the door's sentence, and the ghost button "Agreed prices 2027" to the door's agreed prices page (the year of
 * today: the agreed prices are read for the day's year, lead answer 6). owr-s4-13 (look S4 K1): the design's NOTE (lib/note; prototype
 * js/sheet.js:235 `<div class="note info">{lock}<div class="body"><span class="b">…</span> … {ghost button, tag}</div></div>`) — ONE
 * paragraph, the door inline after the words; never the DS notice bar (a left bar, the bold line on its own, an outlined button).
 */
export function PricesNote({ door, agreedHref, year, readOnly = false }: { door: PricesDoor; /** The person types no price here. */ readOnly?: boolean; /** The door's agreed prices; none: the tabs above lead there. */ agreedHref?: string; year?: number }) {
  const t = useT(NS)
  return (
    <Note tone="info" icon={<Lock />} lead={t('note.title')} {...(agreedHref && year ? { door: { label: t('note.agreed', { year }), icon: <Tag />, href: agreedHref } } : {})}>
      {t(readOnly ? 'note.body.reads' : `note.body.${door}`)}
    </Note>
  )
}
