'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Hand, Shirt } from 'lucide-react'
import { Button, Checkbox, Pill } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import type { ProductRow, StyleRow } from '../../api'
import { decimalText, type Grains } from '../../model'
import type { LooksState } from '../../gallery/gallery-model'
import { productCardOf, revisionWords, type ListWords } from '../list-model'
import { StatusPill } from './StatusPill'

/** The product type's sign on a card whose product has no picture yet. */
function TypeIcon({ type }: { type: StyleRow['productType'] }) {
  return type === 'GLOVES' ? <Hand size={18} aria-hidden /> : <Shirt size={18} aria-hidden />
}

export interface StyleCardsProps {
  rows: readonly ProductRow[] | null
  /** Drawn in place of the cards (a failed read, nothing yet, nothing matching). */
  state?: ReactNode
  selected: readonly string[]
  onSelected: (ids: string[]) => void
  /** The bulk actions while rows are ticked. */
  bulk: ReactNode
  /** owb-pd4 (step 4.1): the agreed price with the price grain, the margin with the margin grain; the main pictures (the looks read). */
  grains: Pick<Grains, 'price' | 'margin'>
  looks?: LooksState
  recordHref: (row: StyleRow) => string
  more: { label: string; onMore: () => void } | null
  /** owb-pd4: "n things before release" of a card (null: no draft, or not read yet) — the ONE count (list-model thingsBeforeRelease). */
  things?: (row: ProductRow) => number | null
}

/**
 * The products list below 720 px — owb-pd-lm1 (look match A1, prototype prodList at phone size): each row of the table becomes ONE card,
 * its box, picture, name (a real link) and code on top, then the table's columns as labelled pairs (Type │ Status, Revision │ Sizes,
 * Protection │ Orders, Agreed price │ Margin; money only with its grain). The chips above it filter, as on a wide screen. owb-pd-wf1
 * (walk W7): no search and no count line above the cards (the card's head has the count), as the prototype's.
 */
export function StyleCards({ rows, state, selected, onSelected, bulk, grains, looks, recordHref, more, things }: StyleCardsProps) {
  const t = useT('products')
  const locale = useLocale()
  const say = (words: ListWords | { text: string }) => ('text' in words ? words.text : t(words.key, words.params))
  const items = rows ?? []
  const toggle = (id: string) => onSelected(selected.includes(id) ? selected.filter((entry) => entry !== id) : [...selected, id])
  return (
    <section className="fw-stc" aria-label={t('list.tableLabel')}>
      {selected.length > 0 && <div className="fw-stc-bulk">{bulk}</div>}
      {state ?? (
        <ul className="fw-stc-list">
          {items.map((row) => {
            // owb-pd4 (step 4.1): the card's words and money from one pure model (list-model productCardOf).
            const card = productCardOf(row, { grains, looks, locale })
            // owr-s4-14b (look SP-1 a, e; design prod.js:15, :37, :52): as the table's Status cell — a draft with nothing open is ONE violet
            // "✓ Ready for release" chip; a draft with things open says how many; no completeness bar, no "n open · first …" line.
            const open = row.status === 'DRAFT' ? (things?.(row) ?? null) : null
            const ready = open === 0
            const on = selected.includes(row.id)
            const revision = revisionWords(row)
            return (
              <li key={row.id} className={on ? 'fw-stc-card is-on' : 'fw-stc-card'}>
                <span className="fw-stc-top">
                  <Checkbox checked={on} onChange={() => toggle(row.id)} aria-label={t('phone.selectOne', { code: row.code })} />
                  <span className="fw-stc-thumb" aria-hidden>
                    {card.picture ? <img className="fw-stc-img" src={card.picture} alt="" loading="lazy" decoding="async" /> : <TypeIcon type={row.productType} />}
                  </span>
                  <span className="fw-st-cell">
                    <Link className="fw-st-rowlink" href={recordHref(row)}>
                      {card.name}
                    </Link>
                    <span className="fw-st-row-sub fw-st-mono">{card.code}</span>
                  </span>
                </span>
                <dl className="fw-stc-kv">
                  <div>
                    <dt>{t('list.col.type')}</dt>
                    <dd>
                      {say(card.type)}
                      <span className="fw-st-row-sub">{say(card.family)}</span>
                    </dd>
                  </div>
                  <div>
                    <dt>{t('list.col.status')}</dt>
                    <dd>
                      <StatusPill status={row.status} ready={ready} label={ready ? t('list.readyToRelease') : t(`status.${row.status}`)} />
                      {open !== null && open > 0 && <span className="fw-st-row-sub">{t('list.things', { count: open })}</span>}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('list.col.revision')}</dt>
                    <dd>{revision.length > 0 ? revision.map(say).join(' · ') : t('list.noRevision')}</dd>
                  </div>
                  <div>
                    <dt>{t('list.col.sizes')}</dt>
                    <dd>{say(card.sizes)}</dd>
                  </div>
                  <div>
                    <dt>{t('list.col.protection')}</dt>
                    <dd>{card.protection ? card.protection.key === 'list.protection.noClass' ? <Pill tone="warning">{say(card.protection)}</Pill> : say(card.protection) : '—'}</dd>
                  </div>
                  <div>
                    <dt>{t('list.col.orders')}</dt>
                    <dd>{card.orders ? card.orders : '—'}</dd>
                  </div>
                  {grains.price && (
                    <div>
                      <dt>{t('list.col.agreed')}</dt>
                      <dd>{card.price ?? t('list.agreed.none')}</dd>
                    </div>
                  )}
                  {grains.margin && (
                    <div>
                      <dt>{t('list.col.margin')}</dt>
                      <dd className="fw-st-strong" title={card.margin?.hint ? t(card.margin.hint) : undefined}>
                        {card.margin ? t('list.margin.pct', { pct: decimalText(card.margin.pct, locale, 1) }) : '—'}
                      </dd>
                    </div>
                  )}
                </dl>
              </li>
            )
          })}
        </ul>
      )}
      {more && !state && (
        <Button size="sm" onClick={more.onMore}>
          {more.label}
        </Button>
      )}
    </section>
  )
}
