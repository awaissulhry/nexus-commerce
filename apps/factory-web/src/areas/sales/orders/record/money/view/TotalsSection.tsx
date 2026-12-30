'use client'

import { useState, type ReactNode } from 'react'
import { sectionMarkOf } from '../../marks' // owb-of-lm2: the design's section marks
import { useSearchParams } from 'next/navigation'
import { MetricStrip, type MenuItemDef } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives' // owr-s2-16b: the head's "How it adds up"
import { List } from 'lucide-react' // owr-s2-16b (prototype ic('list'))
import { useFlowWords } from '../../flow-words' // owr-s2-16b
import { planOf } from '../plan' // owr-s2-16b: the payment steps left (the design's answer)
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { TabLink } from '../../../../../../lib/tab-link/TabLink'
import { tabHref } from '../../../../../_shared/record-frame/address'
import { money } from '../../../../quotes/model'
import type { Order } from '../../../api'
import type { OrderRecordActions, OrderRecordModel } from '../../record-model'
import { LineMenuButton } from '../../view/LineMenu'
import { PartFailed, Section } from '../../../../../../lib/record-sections/Kit' // F-OM-101 (L6): the Production kit, in place
import { stillToPayOf, totalsOf, wordsTotalsOf, type TotalsDoor, type WordsTotals } from '../totals' // owr-b-77 (F17 W14): + the words face
import { Facts, Fold, GapRow } from './parts' // F-CM-k1: the shared parts (a gap, the fold, the facts)
import { useSay, type Say } from './say'
import type { Translate } from '../../../../../../lib/i18n/messages' // owr-s2-37a step 4
import '../../view/overview/flow-parts.css' // owr-b-77 (F17 W14): the design's kv (fw-flow-kv)

/** A hash link: the browser scrolls to the section (and its address names it). */
function HashLink({ href, className, children }: { href: string; className?: string; children?: ReactNode }) {
  return (
    <a href={href} className={className}>
      {children}
    </a>
  )
}

/**
 * F-OM-102 (order MONEY tab, 10-design §4) — section 1, Totals (#totals): four tiles (Order total · VAT incl. · Invoiced › · Paid ›
 * "of which deposits" · Still to pay — the price grain only, the server's figures only), the state line "Settled · nothing left" /
 * "Not settled yet · N things left" with each gap's door (Shipments ›, Invoices ↓, Payments ↓), "How it adds up" folded, the facts
 * (Deposit in paid words, Payment terms, Margin now › with the margin grain, Cost now with the cost grain) and ⋯ Close unsettled…
 * (the band's own dialog; orders.close). A failed settlement read is its own line with Try again; the rest still draws.
 */
export function TotalsSection({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const locale = useLocale()
  const say = useSay(order.currency)
  const search = useSearchParams()?.toString() ?? ''
  const [adding, setAdding] = useState(false)
  const recordHref = `${model.prefix}/sales/orders/${order.id}`
  const settlementPart = model.can.viewInvoices ? model.settlement : null
  const totals = totalsOf({ order, settlement: settlementPart?.value ?? null, can: model.can, marginNow: model.margin?.part?.value?.estimateMarginPct ?? null, costNow: model.margin?.part?.value?.estimateCost ?? null, today: model.today })
  const title = t('moneyTab.totals.title')
  const f = useFlowWords() // owr-s2-16b
  // owr-s2-16b (look round 2 S2-15; prototype rec.js:656-660 moneyTab "Totals"): on the design face the head holds "How it adds up" (price
  // readers) and the ONE ⓘ; the answer is the design's sentence ("Not settled yet. 2 payment steps left." / "Settled. Nothing is left to
  // pay."); the four tiles stay; what is left, how it adds up and the facts open under "How it adds up". The ⋯ only while it holds
  // Close unsettled… (a working door). owr-b-77 (F17 W14): a reader without the price grain reads P's four rows in words (WordsKv).
  const design = !!model.flow
  const fold = design && !!totals.tiles
  const schedule = design ? (model.schedule?.value ?? null) : null
  const planned = schedule ? planOf({ order, schedule, settlement: settlementPart?.value ?? null, can: model.can, stepCan: model.scheduleSteps?.can ?? null, today: model.today, stillToPay: stillToPayOf(order, settlementPart?.value ?? null) }) : null
  const stepsLeft = planned ? planned.rows.filter((row) => !row.done).length : null
  // owr-b-77 (F17 W14; P rec.js:661): on the design face a reader without the price grain reads Totals as P's four rows in words (Price ·
  // Invoice · Paid · Still to pay; a row it cannot know is left out) — no "What is left", no Deposit / Payment terms facts (our extra parts).
  const words = design && !model.can.price ? wordsTotalsOf({ order, settlement: settlementPart?.value ?? null, rows: planned?.rows ?? null }) : null
  const answer: ReactNode =
    design && totals.answer.key === 'moneyTab.totals.left' && stepsLeft !== null && stepsLeft > 0 ? (
      <>
        <strong>{f('owr.money.notSettled')}</strong> {f('owr.money.stepsLeft', { count: stepsLeft })}
      </>
    ) : design && totals.settled ? (
      <>
        <strong>{f('owr.money.settled')}</strong> {f('owr.money.nothingLeft')}
      </>
    ) : words && totals.answer.key === 'moneyTab.totals.left' ? (
      // owr-b-77 (F17 W14): no payment step left yet not settled (goods to ship or invoice) — the words face draws no "What is left", so
      // the answer counts nothing it does not show.
      <strong>{f('owr.money.notSettled')}</strong>
    ) : (
      say(totals.answer)
    )
  const doorOf = (door: TotalsDoor): ReactNode =>
    door === 'shipments' ? (
      <TabLink className="fw-pt-link" href={tabHref(recordHref, 'shipments', search)}>
        {t('moneyTab.totals.door.shipments')}
      </TabLink>
    ) : (
      <a className="fw-pt-link" href={`#${door}`}>
        {t(`moneyTab.totals.door.${door}`)}
      </a>
    )
  const items: MenuItemDef[] = [
    ...totalsCloseItems(totals.close, { t, say, actions }),
    {
      id: 'link',
      label: t('moneyTab.menu.copyLinkTotals'),
      onSelect: () => void navigator.clipboard?.writeText(new URL(`${tabHref(recordHref, 'money', search)}#totals`, window.location.href).toString()),
    },
  ]
  const info = (
    <>
      <p>{t('moneyTab.totals.info')}</p>
      <p>{t('moneyTab.totals.keys')}</p>
    </>
  )
  // F-OM-fx3 (W-05): What is left only when it holds something (a gap, the settled row, How it adds up).
  const left = !!totals.settledRow || totals.gaps.length > 0 || !!totals.adds
  // F-OM-fx5w (N10): no tile and no gap with a door (a reader without invoices.view): nothing reaches the right edge of a half — What is
  // left takes the whole width and the facts spread along it (money.css `is-nd`), never an empty right half.
  const doorless = !totals.tiles && !totals.gaps.some((gap) => !!gap.door)
  // A settlement read that failed (invoices.view): one line with its own Try again, where the tiles would be.
  const failed = settlementPart?.problem ? <PartFailed part={t('moneyTab.totals.part')} problem={settlementPart.problem} onRetry={() => actions?.onRetryPart?.('settlement')} /> : null
  return (
    <Section id="totals"
      {...sectionMarkOf(model.flow, 'totals')}
      title={title}
      answer={answer}
      buttons={
        fold && (left || totals.facts.length > 0)
          ? [
              <Button key="adds" size="sm" aria-pressed={adding} aria-expanded={adding} onClick={() => setAdding((now) => !now)}>
                <List size={13} aria-hidden /> {f('owr.money.addsUp')}
              </Button>,
            ]
          : undefined
      }
      /* owr-s2-37a step 4 (look round 6 S2-15: no "⋯" on the money cards): on the design face Close unsettled… is in the tab's ONE More menu. */
      more={!design ? <LineMenuButton label={t('moneyTab.totals.more')} items={items} /> : undefined}
      info={info}
    >
      {words ? (
        <>
          {failed}
          <WordsKv words={words} />
        </>
      ) : (
      <div className={`fw-om-tt${totals.tiles ? '' : ' is-np'}${left && (!fold || adding) ? '' : ' is-nr' /* F-OM-fx3 (W-05); owr-s2-16b: folded on the design face */}${doorless ? ' is-nd' /* F-OM-fx5w (N10) */ : ''}`}>
        {failed ? <div className="fw-om-tt-t">{failed}</div> : null}
        {totals.tiles && !failed ? (
          <div className="fw-om-tt-t">
            <MetricStrip
              minTileWidth={140}
              linkAs={HashLink}
              metrics={totals.tiles.map((tile) => ({ label: say(tile.label), value: money(tile.amount, order.currency, locale), hint: tile.hint ? say(tile.hint) : undefined, ...(tile.door ? { href: `#${tile.door}` } : {}) }))}
            />
          </div>
        ) : null}
        {/* F-OM-fx3 (W-05): an empty part is one line (the head's answer), never a heading over nothing. */}
        {left && (!fold || adding) ? (
        <div className="fw-om-tt-r">
          {totals.settledRow || totals.gaps.length > 0 ? <h3 className="fw-pt-h3">{totals.settled ? t('moneyTab.totals.nothingLeft') : t('moneyTab.totals.whatIsLeft', { count: totals.gaps.length })}</h3> : null}
          {totals.settledRow ? (
            <GapRow ok words={say(totals.settledRow)} />
          ) : (
            totals.gaps.map((gap) => <GapRow key={gap.code} words={say(gap.words)} extra={gap.extra ? say(gap.extra) : undefined} door={gap.door ? doorOf(gap.door) : undefined} />)
          )}
          {totals.adds ? (
            <>
              {fold ? null : <Fold open={adding} onToggle={() => setAdding((now) => !now)} label={t('moneyTab.totals.adds.title')} hint={t('moneyTab.totals.adds.hint')} />}
              {adding ? (
                <table className="fw-om-adds">
                  <tbody>
                    {totals.adds.map((row) => (
                      <tr key={row.words.key} className={row.sign === 'sum' ? 'is-sum' : row.sign === 'aside' ? 'is-aside' : undefined}>
                        <td>
                          {row.sign === 'minus' ? '− ' : row.sign === 'sum' ? '= ' : ''}
                          {say(row.words)}
                        </td>
                        <td className="fw-om-r">{money(row.amount, order.currency, locale)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </>
          ) : null}
        </div>
        ) : null}
        {fold && !adding ? null : (
        <Facts
          facts={totals.facts.map((fact) => ({
            key: fact.label.key,
            label: say(fact.label),
            // a fact's door stays this page's: Margin now › lands on #margin
            value: fact.door ? (
              <a className="fw-pt-link" href={`#${fact.door}`}>
                {t('moneyTab.totals.fact.door', { value: say(fact.value) })}
              </a>
            ) : (
              say(fact.value)
            ),
          }))}
        />
        )}
      </div>
      )}
    </Section>
  )
}

/**
 * owr-b-77 (F17 W14; P rec.js:661 `kv([['Price', …], ['Invoice', …], ['Paid', …], ['Still to pay', …]])`) — Totals in words for a reader
 * without the price grain (money/totals.ts wordsTotalsOf): Price "Set" · Invoice "Issued" / "Not yet" · Paid "Nothing yet" / "A part" /
 * "All" · Still to pay "Nothing" / "A part" / "All of it"; a row the reader cannot know is not drawn. The design's kv (as Agreement's).
 */
export function WordsKv({ words }: { words: WordsTotals }) {
  const f = useFlowWords()
  const rows: [string, string][] = [
    [f('owr.money.kv.price'), f(words.price === 'missing' ? 'owr.money.kv.priceMissing' : 'owr.money.kv.set')],
    [f('owr.money.kv.invoice'), f(`owr.money.kv.${words.invoice}`)],
    ...(words.paid ? [[f('owr.money.kv.paid'), f(`owr.money.kv.paidIs.${words.paid}`)] as [string, string]] : []),
    ...(words.still ? [[f('owr.money.kv.still'), f(`owr.money.kv.stillIs.${words.still}`)] as [string, string]] : []),
  ]
  return (
    <dl className="fw-flow-kv">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Close unsettled… (the band's own dialog; orders.close; held in its words). owr-s2-37a step 4: ONE builder — Totals' ⋯ on the old face, the
 * Money tab's ONE More menu on the design face. */
export function totalsCloseItems(close: ReturnType<typeof totalsOf>['close'], ctx: { readonly t: Translate; readonly say: Say; readonly actions?: OrderRecordActions }): MenuItemDef[] {
  return close ? [{ id: 'close', label: ctx.t('moneyTab.totals.close'), disabled: !!close.held, description: close.held ? ctx.say(close.held) : undefined, onSelect: () => ctx.actions?.onDialog?.({ kind: 'close' }) }] : []
}
