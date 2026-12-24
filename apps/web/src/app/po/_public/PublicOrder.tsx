'use client'

/** The parts that the supplier's page and the approver's page share: the sheet, its head, the products with their sizes. */
import type { CSSProperties, ReactNode } from 'react'
import { Thumbnail, useNarrow } from '@/design-system/components'
import { centsWords } from '../../fulfillment/_lib/money'
import type { PublicCompany, PublicGroup } from './publicTypes'
import s from './publicOrder.module.css'

export function PublicSheet({ company, aside, lang, children }: { company: PublicCompany | null; aside?: ReactNode; lang?: string; children: ReactNode }) {
  return (
    <div className={s.screen} lang={lang}>
      <div className={s.sheet}>
        <header className={s.top}>
          <span className={s.shop}>
            {company?.logoUrl
              /* eslint-disable-next-line @next/next/no-img-element -- the business's own logo, from its own address */
              ? <img src={company.logoUrl} alt="" className={s.logoPicture} />
              : company?.name ? <span className={s.logo} aria-hidden>{company.name.slice(0, 1).toUpperCase()}</span> : null}
            {company?.name && <b>{company.name}</b>}
          </span>
          {aside}
        </header>
        {children}
      </div>
    </div>
  )
}

export interface LineWords { pieces: string; each: string; total: string; yourNumber: string; andSize: string }

/** Their numbers in one line: the same for every size, or "S2-AB-" and then the size. Null: they differ, so each size shows its own. */
export function numberWords(cells: ReadonlyArray<{ label: string; theirNumber: string | null }>, sku: string, andSize: string): string | null | undefined {
  const all = [...new Set(cells.map((c) => c.theirNumber))]
  if (all.length === 1) return all[0] && all[0] !== sku ? all[0] : undefined
  const stems = new Set(cells.map((c) => (c.theirNumber?.toLowerCase().endsWith(c.label.toLowerCase()) ? c.theirNumber.slice(0, -c.label.length) : null)))
  const [stem] = stems
  return stems.size === 1 && stem ? `${stem}… ${andSize}` : null
}

/** One product colour: its sizes with their pieces, then "390 pieces × $14.20 each". */
export function PublicLine({ group, currency, words }: { group: PublicGroup; currency: string; words: LineWords }) {
  const narrow = useNarrow()
  const cells = group.cells.filter((c) => c.quantity > 0)
  const perSize = group.eachCents == null && cells.some((c) => c.eachCents != null)
  const number = numberWords(cells, group.sku, words.andSize)
  const notes = cells.filter((c) => c.note)
  // Every size must be seen: on a phone more than seven columns go on in a second table under the first.
  const columns = [
    ...cells.map((c) => ({ id: c.sku, label: c.label, quantity: c.quantity, each: c.eachCents == null ? '—' : centsWords(c.eachCents, currency), number: c.theirNumber ?? '—', all: undefined as string | undefined })),
    { id: 'all', label: words.total, quantity: group.pieces, each: words.each, number: words.yourNumber, all: s.all },
  ]
  const most = narrow ? 7 : 16
  const cols = Math.min(columns.length, most)
  const parts = Array.from({ length: Math.ceil(columns.length / most) }, (_, i) => columns.slice(i * most, (i + 1) * most))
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
          <div role="row" className={s.counts}>{part.map((c) => <span role="cell" key={c.id} className={c.all}>{c.quantity.toLocaleString('en-GB')}</span>)}</div>
          {perSize && <div role="row" className={s.small}>{part.map((c) => <span role="cell" key={c.id} className={c.all}>{c.each}</span>)}</div>}
          {number === null && <div role="row" className={s.small}>{part.map((c) => <span role="cell" key={c.id} className={c.all ?? s.mono}>{c.number}</span>)}</div>}
        </div>
      ))}
      <p className={s.price}>
        <span>{group.pieces.toLocaleString('en-GB')} {words.pieces}{group.eachCents != null && <> × {centsWords(group.eachCents, currency)} {words.each}</>}</span>
        {group.sumCents != null && <b>{centsWords(group.sumCents, currency)}</b>}
      </p>
      {notes.length > 0 && <p className={s.lineNote}>{notes.map((c) => <span key={c.sku}><b>{c.label}:</b> {c.note}</span>)}</p>}
    </section>
  )
}

/** Something happened, or nothing can happen: one picture, one sentence, one button. */
export function PublicEnd({ icon, title, words, children }: { icon: ReactNode; title: ReactNode; words?: ReactNode; children?: ReactNode }) {
  return <section className={s.end} role="status">{icon}<h2>{title}</h2>{words && <p>{words}</p>}{children}</section>
}
