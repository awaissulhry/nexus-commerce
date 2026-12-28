'use client'

/** The parts that the supplier's page and the approver's page share: the products with their sizes, and how a page ends. */
import type { CSSProperties, ReactNode } from 'react'
import { Thumbnail, useNarrow } from '@/design-system/components'
import { OutsideSheet } from '../../_outside/OutsideFrame'
import type { PublicCompany, PublicGroup } from './publicTypes'
import { countWords, moneyWords, type PublicLang } from './publicWords'
import s from './publicOrder.module.css'

/** The common frame of the pages outside (`app/_outside`), with the buying company on top. */
export function PublicSheet({ company, aside, lang, children }: { company: PublicCompany | null; aside?: ReactNode; lang?: string; children: ReactNode }) {
  return <OutsideSheet who={company} aside={aside} lang={lang}>{children}</OutsideSheet>
}

export interface LineWords { pieces: string; piece: string; each: string; total: string; yourNumber: string; andSize: string; free: string; notKnown: string }

/** Their numbers in one line: the same for every size, or "S2-AB-" and then the size. Null: they differ, so each size shows its own. */
export function numberWords(cells: ReadonlyArray<{ label: string; theirNumber: string | null }>, sku: string, andSize: string): string | null | undefined {
  const all = [...new Set(cells.map((c) => c.theirNumber))]
  if (all.length === 1) return all[0] && all[0] !== sku ? all[0] : undefined
  const stems = new Set(cells.map((c) => (c.theirNumber?.toLowerCase().endsWith(c.label.toLowerCase()) ? c.theirNumber.slice(0, -c.label.length) : null)))
  const [stem] = stems
  return stems.size === 1 && stem ? `${stem}… ${andSize}` : null
}

/** How many sizes stand side by side in `room` pixels: no count and no price is broken in two, on a phone at most seven, on a wide page sixteen. More of them go on in even parts, so that the total never stands alone. */
export function columnsThatFit(columns: ReadonlyArray<{ label: string; quantity: number; each: string }>, room: number, withPrices = false): number {
  const need = Math.max(...columns.map((c) => Math.max(c.label.length * 6.8, c.quantity.toLocaleString('en-GB').length * 9.2, withPrices ? c.each.length * 6.4 : 0))) + 3
  const most = Math.max(3, Math.min(room < 500 ? 7 : 16, Math.floor(room / need)))
  return Math.ceil(columns.length / Math.ceil(columns.length / most))
}
/** The width of the sheet (at most 640 px) without its two edges and the frame. The order is read in the browser, so the window is there. */
const sheetRoom = () => Math.min(640, typeof window === 'undefined' ? 390 : window.innerWidth) - 34

/** One product colour: its sizes with their pieces, then "390 pieces × $14.20 each". */
export function PublicLine({ group, currency, words, lang }: { group: PublicGroup; currency: string; words: LineWords; lang: PublicLang }) {
  useNarrow() // Drawn again when the phone is turned.
  const cells = group.cells.filter((c) => c.quantity > 0)
  const perSize = group.eachCents == null && cells.some((c) => c.eachCents != null || c.free)
  const number = numberWords(cells, group.sku, words.andSize)
  const notes = cells.filter((c) => c.note)
  // Every size must be seen: more columns than fit go on in a second table under the first.
  const columns = [
    ...cells.map((c) => ({ id: c.sku, label: c.label, quantity: c.quantity, each: c.free ? words.free : c.eachCents == null ? words.notKnown : moneyWords(c.eachCents, currency, lang), number: c.theirNumber ?? '—', all: undefined as string | undefined })),
    { id: 'all', label: words.total, quantity: group.pieces, each: words.each, number: words.yourNumber, all: s.all },
  ]
  const cols = columnsThatFit(columns, sheetRoom(), perSize)
  const parts = Array.from({ length: Math.ceil(columns.length / cols) }, (_, i) => columns.slice(i * cols, (i + 1) * cols))
  return (
    <section className={s.line} aria-label={[group.name, group.colour].filter(Boolean).join(', ')}>
      <div className={s.who}>
        <Thumbnail src={group.photoUrl} alt="" hoverPreview={false} />
        <span>
          <b>{group.name}</b>
          <span className={s.sub}>{group.colour && <>{group.colour} · </>}<span className={s.mono}>{group.sku}</span></span>
          {number && <span className={s.sub}>{words.yourNumber}: <span className={s.mono}>{number}</span></span>}
        </span>
      </div>
      {parts.map((part, i) => (
        <div key={part[0].id} role="table" aria-label={parts.length > 1 ? `${group.name}, ${i + 1} / ${parts.length}` : group.name} className={s.sizes} style={{ '--cols': cols } as CSSProperties}>
          <div role="row" className={s.head}>{part.map((c) => <span role="columnheader" key={c.id}>{c.label}</span>)}</div>
          <div role="row" className={s.counts}>{part.map((c) => <span role="cell" key={c.id} className={c.all}>{countWords(c.quantity, lang)}</span>)}</div>
          {perSize && <div role="row" className={s.small}>{part.map((c) => <span role="cell" key={c.id} className={c.all}>{c.each}</span>)}</div>}
          {number === null && <div role="row" className={s.small}>{part.map((c) => <span role="cell" key={c.id} className={c.all ?? s.mono}>{c.number}</span>)}</div>}
        </div>
      ))}
      <p className={s.price}>
        <span>{countWords(group.pieces, lang)} {group.pieces === 1 ? words.piece : words.pieces}{group.eachCents != null && !group.free && <> × {moneyWords(group.eachCents, currency, lang)} {words.each}</>}</span>
        <b>{group.free ? words.free : group.sumCents == null ? words.notKnown : moneyWords(group.sumCents, currency, lang)}</b>
      </p>
      {notes.length > 0 && <p className={s.lineNote}>{notes.map((c) => <span key={c.sku}><b>{c.label}:</b> {c.note}</span>)}</p>}
    </section>
  )
}

/** Something happened, or nothing can happen: one picture, one sentence, one button. */
export function PublicEnd({ icon, title, words, children }: { icon: ReactNode; title: ReactNode; words?: ReactNode; children?: ReactNode }) {
  return <section className={s.end} role="status">{icon}<h2>{title}</h2>{words && <p>{words}</p>}{children}</section>
}
