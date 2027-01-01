'use client'

import Link from 'next/link'
import { Check, Tag } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { PartFailed, PartReading, Quiet, Section } from '../../../../../../lib/record-sections/Kit'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { FirstRead, useFirstReads } from '../../../../../../lib/stand-still/FirstRead'
import { euroWords } from '../../../../../../lib/prices-sheet/decimal-sum'
import { askLineOf, type PriceAsksHook } from '../price-asks'
import { BEFORE_ORDER_NS } from './BeforeOrderBand'

/** More grey rows than this say nothing more. */
const MOST_GREY = 8

/**
 * owr-s2-7 step 2 (R3 § 1 C; prototype rec.js:209 `sec({ title:'Price asks', icon:'tag', tone:'yellow' … })`) — the customer page's
 * "Incoming & price asks" › Price asks: one row per open ask — the tag, "<b>product material</b> · 1 – 50 pieces — what is your price?"
 * (or "asks € 480"), Accept on a wished price (pricelists.manage with the grain) — the head's count, its door "Agreed prices" (Finance ›
 * Agreed prices) and its ⓘ. Empty: "No price is asked."; no price grain: "Prices are not part of your access." (no read was made).
 */
export function PriceAsksSection({ hook, mayAccept, agreedHref, expected = null }: { hook: PriceAsksHook; /** pricelists.manage with the grain. */ mayAccept: boolean; /** Finance › Agreed prices; null: no door (no price grain). */ agreedHref: string | null; /** How many asks the tab's counts say are open: the rows that come. Not known: none, as most customers. */ expected?: number | null }) {
  const b = useT(BEFORE_ORDER_NS)
  const locale = useLocale()
  const model = hook.model
  const asks = model.state === 'ready' ? model.asks : []
  const first = useFirstReads(model.state === 'reading')
  const head = {
    id: 'price-asks',
    title: b('priceAsks.title'),
    icon: <Tag size={16} aria-hidden />,
    tone: 'yellow' as const,
    count: asks.length > 0 ? asks.length : null,
    info: b('priceAsks.info'),
    buttons: agreedHref
      ? [
          <Button key="agreed" asChild size="sm" variant="secondary">
            <Link href={agreedHref}>
              <Tag size={14} aria-hidden /> {b('priceAsks.agreedPrices')}
            </Link>
          </Button>,
        ]
      : [],
  }
  if (model.state === 'withheld') {
    return (
      <Section {...head} buttons={[]} answer={b('priceAsks.noPrices')}>
        {null}
      </Section>
    )
  }
  if (model.state === 'reading') {
    return (
      <Section {...head}>
        {first ? <FirstRead /> : null}
        {expected ? <PartReading rows={Math.min(expected, MOST_GREY)} height={28} /> : <PartReading rows={1} height={20} />}
      </Section>
    )
  }
  if (model.state === 'failed') {
    return (
      <Section {...head}>
        <PartFailed part={b('priceAsks.title')} problem={b('priceAsks.readFailed')} onRetry={hook.onRetry} />
      </Section>
    )
  }
  return (
    <Section {...head} answer={asks.length === 0 ? b('priceAsks.none') : undefined}>
      {asks.length === 0 ? null : (
        <ul className="fw-qt-asks" aria-label={b('priceAsks.title')}>
          {asks.map((ask) => {
            const line = askLineOf(ask)
            return (
              <li key={ask.id} className="fw-qt-ask">
                <Tag size={16} aria-hidden className="fw-qt-ask-i" />
                <span className="fw-qt-ask-t">
                  <strong>{line.name}</strong>
                  {line.step ? <> · {b(line.step.key, line.step.params)}</> : null} —{' '}
                  {line.wish === null ? b('priceAsks.whatPrice') : b('priceAsks.asks', { amount: euroWords(line.wish, locale) })}
                </span>
                {line.acceptable && mayAccept ? (
                  <Button size="sm" heldReason={hook.busy !== null ? b('priceAsks.busy') : null} onClick={() => hook.onAccept(ask)}>
                    <Check size={14} aria-hidden /> {b('priceAsks.accept')}
                  </Button>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
      {hook.said ? (
        <Quiet>
          <span role={hook.said.tone === 'danger' ? 'alert' : 'status'}>{hook.said.text ?? b(hook.said.key)}</span>
        </Quiet>
      ) : null}
    </Section>
  )
}
