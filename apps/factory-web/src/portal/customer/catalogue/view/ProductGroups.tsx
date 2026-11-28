'use client'

import { Plus, Shirt } from 'lucide-react'
import { Card } from '@nexus/ui/components'
import { Button, Pill } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import type { StyleCard } from '../api'
import { styleName, typeKey } from '../model'
import { useOrderingWords } from '../../neworder/words'

/**
 * owb-pd-lm8 (look match A8, prototype prod.js prodCatalogue): the customer's Products as two cards — "Your designs" (the products made
 * for this customer) and "The factory's range" (the open range) — each a head (name · count · one line) and its products: a tall picture,
 * the name (it opens the product's page), "Race suit · sizes S–XXL", the price chip (price grain) and "Order it…" (New order with it).
 */
export function ProductGroups({ styles, currency, seesPrices, addHeld, onOpen, onAdd }: { styles: readonly StyleCard[]; currency: string; seesPrices: boolean; addHeld: string | null; onOpen?: (id: string) => void; onAdd?: (ids: readonly string[]) => void }) {
  const t = useT('portal-product')
  const mine = styles.filter((style) => style.ownLabel)
  const range = styles.filter((style) => !style.ownLabel)
  const group = (id: string, title: string, sub: string, list: readonly StyleCard[]) => (
    <Card padded className="fw-pcat-group" aria-labelledby={`fw-pcat-${id}`}>
      <div className="fw-pcat-group-head">
        <h2 id={`fw-pcat-${id}`} className="fw-pcat-group-title">
          {title}
        </h2>
        <Pill tone="neutral">{list.length}</Pill>
        <span className="fw-pcat-group-sub">{sub}</span>
      </div>
      {list.length > 0 ? (
        <ul className="fw-pcat-pgrid">
          {list.map((style) => (
            <li key={style.id}>
              <ProductCard style={style} currency={currency} seesPrices={seesPrices} addHeld={addHeld} onOpen={onOpen} onAdd={onAdd} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="fw-pcat-none">
          <Shirt size={16} aria-hidden /> {t('list.none')}
        </p>
      )}
    </Card>
  )
  return (
    <div className="fw-pcat-groups">
      {group('yours', t('list.yours'), t('list.yoursSub'), mine)}
      {group('range', t('list.range'), t('list.rangeSub'), range)}
    </div>
  )
}

function ProductCard({ style, currency, seesPrices, addHeld, onOpen, onAdd }: { style: StyleCard; currency: string; seesPrices: boolean; addHeld: string | null; onOpen?: (id: string) => void; onAdd?: (ids: readonly string[]) => void }) {
  const t = useT('portal-product')
  const words = useOrderingWords()
  const name = styleName(style, words.locale)
  const price = seesPrices ? words.price(style.priceFrom, currency) : null
  return (
    <div className="fw-pcat-pcard">
      <div className="fw-pcat-pcard-top">
        <span className="fw-pcat-pic" aria-hidden>
          <Shirt size={30} />
        </span>
        <span className="fw-pcat-pcard-text">
          <button type="button" className="fw-pcat-name" onClick={() => onOpen?.(style.id)}>
            {name}
          </button>
          <span className="fw-pcat-pcard-sub">{[words.t(typeKey(style.productType)), style.range ? t('list.sizes', { range: style.range }) : null].filter(Boolean).join(' · ')}</span>
        </span>
      </div>
      <div className="fw-pcat-pcard-foot">
        {price ? <Pill tone="success">{t('list.from', { price })}</Pill> : <span />}
        <Button size="sm" heldReason={addHeld} onClick={() => onAdd?.([style.id])}>
          <Plus size={14} aria-hidden /> {t('list.orderIt')}
        </Button>
      </div>
    </div>
  )
}
