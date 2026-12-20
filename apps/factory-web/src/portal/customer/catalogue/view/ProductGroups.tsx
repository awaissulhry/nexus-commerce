'use client'

import { StoreImage } from '../../../../lib/store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { Plus, Shirt } from 'lucide-react'
import { Card } from '@nexus/ui/components'
import { Button, Pill } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import type { StyleCard } from '../api'
import { agreedPriceText, cardFaceOf, styleName, typeKey } from '../model'
import { useOrderingWords } from '../../neworder/words'

/**
 * owb-pd-lm8 (look match A8, prototype prod.js prodCatalogue): the customer's Products as two cards — "Your designs" (the products made
 * for this customer) and "The factory's range" (the open range) — each a head (name · count · one line) and its products: a tall picture,
 * the name (it opens the product's page), "Race suit · sizes S–XXL", the price chip (price grain) and "Order it…" (New order with it).
 * owb-pd-lm18 (A8): the card's picture (its own file only), its edge in the product's first colour, "Order it again…" once ordered.
 * owr-s4-14b (item 10, look SP-5 / W67; prototype prod.js:148-149): the name a blue link (base.css:143 `.linkbtn`), "Jacket · sizes 50–54 ·
 * in 2 orders" (this customer's own orders), "Order it again…" at the portal's 44 px (base.css:49 `.d-comfortable --d-control:44px`).
 */
export function ProductGroups({ styles, pictures, currency, seesPrices, addHeld, onOpen, onAdd }: { styles: readonly StyleCard[]; pictures: Readonly<Record<string, string>>; currency: string; seesPrices: boolean; addHeld: string | null; onOpen?: (id: string) => void; onAdd?: (ids: readonly string[]) => void }) {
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
              <ProductCard style={style} pictures={pictures} currency={currency} seesPrices={seesPrices} addHeld={addHeld} onOpen={onOpen} onAdd={onAdd} />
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

function ProductCard({ style, pictures, currency, seesPrices, addHeld, onOpen, onAdd }: { style: StyleCard; pictures: Readonly<Record<string, string>>; currency: string; seesPrices: boolean; addHeld: string | null; onOpen?: (id: string) => void; onAdd?: (ids: readonly string[]) => void }) {
  const t = useT('portal-product')
  const words = useOrderingWords()
  const name = styleName(style, words.locale)
  // owr-s4-33 (plan row 13, 4A; design prod.js:148 `pr ? <span class="flag t-emerald">${priceWord(pr)}</span> : ''`): the agreed price, else none.
  const price = seesPrices ? agreedPriceText(style.agreed, currency, words.price) : null
  const face = cardFaceOf(style, pictures)
  return (
    // The edge is the product's own colour (data from the colour library, a checked six-digit hex), never a design colour.
    <div className="fw-pcat-pcard" style={face.edge ? { ['--fw-pcat-edge' as string]: face.edge } : undefined}>
      <div className="fw-pcat-pcard-top">
        <span className="fw-pcat-pic" aria-hidden>
          {face.picture ? <StoreImage src={face.picture} alt="" loading="lazy" decoding="async" /> : <Shirt size={30} />}
        </span>
        <span className="fw-pcat-pcard-text">
          <button type="button" className="fw-pcat-name" onClick={() => onOpen?.(style.id)}>
            {name}
          </button>
          <span className="fw-pcat-pcard-sub">{[words.t(typeKey(style.productType)), style.range ? t('list.sizes', { range: style.range }) : null, style.orders ? t('list.inOrders', { count: style.orders }) : null].filter(Boolean).join(' · ')}</span>
        </span>
      </div>
      <div className="fw-pcat-pcard-foot">
        {/* owr-s4-f8 (PRODUCTS row 3; prototype prod.js:149): a design the factory works on — the yellow flag, no Order button. */}
        {style.worksOnIt ? (
          <Pill tone="warning">{t('list.worksOnIt')}</Pill>
        ) : (
          <>
            {price ? <Pill tone="success">{price.text}</Pill> : <span />}
            <Button className="fw-pcat-order" heldReason={addHeld} onClick={() => onAdd?.([style.id])}>
              <Plus size={14} aria-hidden /> {t(face.again ? 'list.orderAgain' : 'list.orderIt')}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
