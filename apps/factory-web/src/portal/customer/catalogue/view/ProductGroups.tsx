'use client'

import { StoreImage } from '../../../../lib/store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { useState } from 'react'
import Link from 'next/link'
import { Plus, RotateCcw, Search, Shirt } from 'lucide-react'
import { Card } from '@nexus/ui/components'
import { Button, Input, Pill } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import type { StyleCard } from '../api'
import { agreedPriceText, cardFaceOf, kindsOf, productsFound, sizesWords, styleName, typeKey } from '../model'
import { useOrderingWords } from '../../neworder/words'

/**
 * owb-pd-lm8 (look match A8, prototype prod.js prodCatalogue): the customer's Products as two cards — "Your designs" (the products made
 * for this customer) and "The factory's range" (the open range) — each a head (name · count · one line) and its products: a tall picture,
 * the name (it opens the product's page), "Race suit · sizes S–XXL", the price chip (price grain) and "Order it…" (New order with it).
 * owb-pd-lm18 (A8): the card's picture (its own file only), its edge in the product's first colour, "Order it again…" once ordered.
 * owr-s4-14b (item 10, look SP-5 / W67; prototype prod.js:148-149): the name a blue link (base.css:143 `.linkbtn`), "Jacket · sizes 50–54 ·
 * in 2 orders" (this customer's own orders), "Order it again…" at the portal's 44 px (base.css:49 `.d-comfortable --d-control:44px`).
 */
export interface ProductGroupsProps {
  readonly styles: readonly StyleCard[]
  readonly pictures: Readonly<Record<string, string>>
  readonly currency: string
  readonly seesPrices: boolean
  readonly addHeld: string | null
  /** Why a design the factory works on cannot be ordered by this person (a draft is enough for it), or null. */
  readonly draftHeld?: string | null
  /** The person may order: "Order again" copies the last order. Else every product starts a draft ("Order it…"). */
  readonly copies?: boolean
  /** The product whose order is being made now. */
  readonly busy?: string | null
  readonly prefix: string
  /** The words an address asks for (`?q=`). */
  readonly startWith?: string
  readonly onOpen?: (id: string) => void
  readonly onOrder?: (style: StyleCard) => void
}

export function ProductGroups({ styles, startWith = '', ...card }: ProductGroupsProps) {
  const t = useT('portal-product')
  const words = useOrderingWords()
  const [q, setQ] = useState(startWith)
  const [kind, setKind] = useState<string | null>(null)
  const kinds = kindsOf(styles)
  const found = productsFound(styles, { q, kind }, { locale: words.locale, kindWord: (type) => words.t(typeKey(type)) })
  const asked = q.trim() !== '' || kind !== null
  const mine = found.filter((style) => style.ownLabel)
  const range = found.filter((style) => !style.ownLabel)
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
              <ProductCard style={style} {...card} />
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
      {styles.length > 3 ? (
        <div className="fw-pcat-find" role="search">
          <Input size="sm" type="search" leadingIcon={<Search size={14} aria-hidden />} value={q} placeholder={t('find.short')} aria-label={t('find.label')} onChange={(event) => setQ(event.target.value)} />
          {kinds.map((type) => (
            <Button key={type} size="sm" variant="secondary" aria-pressed={kind === type} className={kind === type ? 'is-on' : undefined} onClick={() => setKind(kind === type ? null : type)}>
              {words.t(typeKey(type))}
            </Button>
          ))}
        </div>
      ) : null}
      {asked && found.length === 0 ? (
        <p className="fw-pcat-none" role="status">
          <Shirt size={16} aria-hidden /> {t('find.none')}
          <Button size="sm" variant="quiet" onClick={() => (setQ(''), setKind(null))}>
            {t('find.all')}
          </Button>
        </p>
      ) : (
        <>
          {asked && mine.length === 0 ? null : group('yours', t('list.yours'), t('list.yoursSub'), mine)}
          {asked && range.length === 0 ? null : group('range', t('list.range'), t('list.rangeSub'), range)}
        </>
      )}
    </div>
  )
}

function ProductCard({ style, pictures, currency, seesPrices, addHeld, draftHeld = null, copies = true, busy = null, prefix, onOpen, onOrder }: Omit<ProductGroupsProps, 'styles' | 'startWith'> & { readonly style: StyleCard }) {
  const t = useT('portal-product')
  const words = useOrderingWords()
  const name = styleName(style, words.locale)
  // owr-s4-33 (plan row 13, 4A; design prod.js:148 `pr ? <span class="flag t-emerald">${priceWord(pr)}</span> : ''`): the agreed price, else none.
  const price = seesPrices ? agreedPriceText(style.agreed, currency, words.price) : null
  const face = cardFaceOf(style, pictures)
  const last = style.last ?? null
  // One press copies the last order: only where there is one to copy.
  const again = last !== null && !style.worksOnIt && copies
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
          <span className="fw-pcat-pcard-sub">{[words.t(typeKey(style.productType)), style.range ? t(...sizesWords(style.range)) : null, style.orders ? t('list.inOrders', { count: style.orders }) : null].filter(Boolean).join(' · ')}</span>
          {last ? (
            <Link className="fw-pcat-pcard-last" href={`${prefix}/orders/${encodeURIComponent(last.orderId)}`}>
              {t('list.last', { order: last.yourNumber?.words[words.locale] ?? t('list.anOrder'), day: words.day(last.day), count: last.pieces })}
            </Link>
          ) : null}
        </span>
      </div>
      <div className="fw-pcat-pcard-foot">
        {style.waitsFor ? <Pill tone="warning">{t(style.waitsFor === 'PRICE' ? 'list.waitsPrice' : 'list.worksOnIt')}</Pill> : price ? <Pill tone="success">{price.text}</Pill> : <span />}
        <Button className="fw-pcat-order" variant={again ? 'primary' : 'secondary'} heldReason={busy === style.id ? t('again.busy') : style.worksOnIt || !copies ? draftHeld : addHeld} onClick={() => onOrder?.(style)}>
          {again ? <RotateCcw size={14} aria-hidden /> : <Plus size={14} aria-hidden />} {t(again ? 'list.orderAgain' : 'list.orderIt')}
        </Button>
      </div>
    </div>
  )
}
