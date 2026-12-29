'use client'

import { Banknote, Tag } from 'lucide-react'
import { Note } from '../../note/Note'
import { useT } from '../../i18n/provider'
import { NS, type AgreedDoor } from '../model'

/**
 * owr-s4-3 steps 3.2 / 3.3 — the note above the agreed grids (prototype sheet.js `priceListPage`): the tag, "One price for a product in
 * a material, for each quantity step." in bold, the door's sentence, and the ghost button to the door's other price page (office
 * "Prices by customer", portal "Prices"). owr-s4-13 (look S4 K1): the design's NOTE (lib/note; prototype js/sheet.js:266
 * `<div class="note info">{tag}<div class="body"><span class="b">…</span> … {ghost button, bank}</div></div>`) — ONE paragraph, the door
 * inline after the words; never the DS notice bar. owr-s4-15a (look S4 K1, A1 / A8 / A14): the door's icon is the design's `bank` — a banknote
 * (prototype index.html:65 `i-bank`: a rect 20 × 12 and a circle = lucide Banknote), never a bank building.
 */
export function AgreedNote({ door, pricesHref, readOnly = false }: { door: AgreedDoor; /** The reader neither asks nor says yes. */ readOnly?: boolean; /** The door's other price page; none: the tabs above lead there. */ pricesHref?: string }) {
  const t = useT(NS)
  return (
    <Note tone="info" icon={<Tag />} lead={t('note.title')} {...(pricesHref ? { door: { label: t(`note.prices.${door}`), icon: <Banknote />, href: pricesHref } } : {})}>
      {t(readOnly ? 'note.body.reads' : `note.body.${door}`)}
    </Note>
  )
}
