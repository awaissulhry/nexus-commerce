'use client'

import type { ReactElement, ReactNode } from 'react'
import Link from 'next/link'
import { Clock, Eye, Lock } from 'lucide-react'
import { Disclosure, type MenuItemDef } from '@nexus/ui/components' // owr-s2-32 step 6: + Disclosure (the ONE closed More)
import { Button, Tag } from '@nexus/ui/primitives'
import { Facts, Fold } from '../../../../orders/record/money/view/parts'
import { LineMenuButton } from '../../../../orders/record/view/LineMenu'
import { PartFailed, PartReading, Section } from '../../../../../../lib/record-sections/Kit'
import { commercialKvOf, sourceWords, type CompanyRow, type EndedCompanyRow, type Fact, type TermsKv } from '../../terms/commercial' // owr-s2-32 step 6: + commercialKvOf, TermsKv
import { said, termsKitId, type Say } from '../../terms/model'
import type { TermsTabActions, TermsTabModel } from '../../terms/tab'
import { actItem, menuOf, useTermsSay } from './say'
import { SectionAnswer } from './TermsAnswer' // ct-fx3 G-W09: a chip with no rows marks its section's answer line
import { markOf } from '../marks' // owr-s2-10b step 3 (O10): the design's section marks

/**
 * F-CT-304 (customer page › TERMS & REQUIREMENTS tab, lane ct-; 10-design §5.2; 18-lead-settles Z2, Z11, Z21, Z24–Z26, Z29, Z31) —
 * section 2, Commercial terms (#party-commercial): How it pays · Ordering rules · Delivery — three groups that STACK at every room
 * (Z21), their facts Money's own Facts (a fact Money also shows LOOKS the same), their columns joining one at a time by the room — then
 * "With each of our companies" (two or more of our companies): one row per company, where each term comes from, its ⋯ (Set terms
 * for…, Back to the customer's terms…). Head: Change terms… · Change delivery… · ⋯ · ⓘ. The facts are the terms IN FORCE with the
 * company the reader works in (the ONE helper). A read that failed says so where it is used; the rest still draws. Draws its model.
 */

/**
 * owr-s2-39b step 5 (the Owner's D12 rule) — what Commercial terms' head held beside the design's plain head: Change terms… and Change
 * delivery… (its two buttons) first, then every line of its ⋯ (Set terms for each company, the PO act, the ended terms' fold, the library,
 * the price list, Money, History, the section's link), as lines of the record's ONE More actions menu. The SAME items (never a copy). Pure.
 */
export function commercialMoreItems(model: TermsTabModel, actions: TermsTabActions | undefined, say: Say): MenuItemDef[] {
  const com = model.commercial
  const title = say(said('terms.title'))
  return menuOf([
    [actItem('terms', said('ct.com.changeTerms'), com.head.change, say, () => actions?.onChangeTerms?.()), actItem('delivery', said('ct.com.changeDelivery'), com.head.delivery, say, () => actions?.onChangeDelivery?.())],
    [...com.menu.setFor.map((item) => actItem(`set-${item.companyId}`, said('ct.com.setTermsFor', { params: { company: item.name } }), item.act, say, () => actions?.onCompanyTerms?.(item.companyId))), com.menu.po ? actItem('po', said('ct.com.poAct'), com.menu.po.act, say, () => actions?.onCompanyTerms?.(com.menu.po!.companyId)) : null],
    [com.ended.length > 0 ? { id: 'ended', label: say(com.endedOpen ? said('ct.com.hideEnded') : said('ct.com.endedFold', { params: { count: com.ended.length } })), onSelect: () => actions?.onFold?.('ended', !com.endedOpen) } : null],
    [
      com.menu.library ? { id: 'library', label: say(said('ct.com.library')), href: com.menu.library } : null,
      com.menu.priceList ? { id: 'list', label: say(said('ct.com.priceListDoor', { params: { code: com.menu.priceList.code } })), href: com.menu.priceList.href } : null,
      com.menu.money ? { id: 'money', label: say(said('ct.com.moneyDoor')), href: com.menu.money } : null,
    ],
    [com.menu.history ? { id: 'history', label: say(said('ct.com.history')), href: com.menu.history } : null, { id: 'link', label: say(said('ct.copyLink', { params: { section: title } })), onSelect: () => actions?.onCopyLink?.('party-commercial') }],
  ])
}

export function CommercialSection({ model, actions }: { model: TermsTabModel; actions?: TermsTabActions | undefined }) {
  const say = useTermsSay()
  const com = model.commercial
  const title = say(said('terms.title'))
  const marked = new Set(model.marked)
  // owr-s2-39b step 5 (look round 7 C-O10d: "an extra ⋯ … on Commercial terms' head, with 'Change terms… · Change delivery…' and the sentence
  // 'New quotes and orders take these…'"; prototype rec.js:240 Commercial terms: no acts, no answer, its kv; the Owner's D12 rule): the head
  // is the design's — the title and its ⓘ. The buttons and the ⋯ are lines of the record's ONE More (commercialMoreItems); the sentence is
  // the ⓘ's first lines (and the answer line only while a chip marks this section, ct-fx3 G-W09).
  const sentence = com.answer.map(say).join(' ')
  const head = {
    id: termsKitId('party-commercial'),
    ...markOf('party-commercial'),
    title,
    info: (
      <>
        {sentence ? <p>{sentence}</p> : null}
        <p>{say(said('ct.com.info.what'))}</p>
        <p>{say(said('ct.com.info.companies'))}</p>
        <p>{say(said('ct.com.info.po'))}</p>
        <p>{say(said('ct.com.info.copies'))}</p>
        <p>{say(said('ct.keys'))}</p>
      </>
    ),
  }
  if (com.reading)
    return (
      <Section {...head} answer={say(said('ct.reading'))}>
        <PartReading rows={4} height={30} />
      </Section>
    )
  if (com.problem)
    return (
      <Section {...head}>
        <PartFailed part={say(said('ct.com.part'))} problem={com.problem} onRetry={actions?.onRetryTerms} />
      </Section>
    )
  if (com.blank)
    return (
      <Section {...head} answer={com.answer.map(say).join(' ') /* whole sentences, one after the other (the picture's) */}>
        {null}
      </Section>
    )
  const poExtra = (
    <>
      {com.poChange.shown && com.poCompanyId ? (
        <Button size="sm" variant="link" heldReason={com.poChange.held ? say(com.poChange.held) : null} onClick={() => actions?.onCompanyTerms?.(com.poCompanyId!)}>
          {say(said('ct.com.change'))}
        </Button>
      ) : null}
      {com.poWaiting.length > 0 ? (
        <span className="fw-ctr-wpo">
          {com.poWaiting.map((row) => (
            <span key={row.id} id={row.anchor} className={`fw-ctr-wi${marked.has(row.anchor) ? ' is-mark' : ''}`}>
              <Clock size={13} aria-hidden />
              <Link className="fw-pt-link" href={row.href}>
                {`${say(row.quote)} ›`}
              </Link>
              <span>{say(said('ct.com.waitsForIt'))}</span>
            </span>
          ))}
        </span>
      ) : com.poWaitingCount > 0 ? (
        <span className="fw-ctr-wpo">
          <span className="fw-ctr-wi">
            <Clock size={13} aria-hidden />
            <span>{say(said('ct.com.waitsForCount', { params: { count: com.poWaitingCount } }))}</span>
          </span>
        </span>
      ) : null}
    </>
  )
  // owr-s2-32 step 6 (look C-O10d; prototype rec.js:240 `kv([['How it pays', …], ['Deposit', …], ['Ordering rules', …], ['Delivery', …],
  // ['Prices', …]])`, v2.css:883 `.kv`): the design's ONE row of capital keys over their values; every fact of today (the three groups,
  // each of our companies, what the customer sees) in ONE closed "More" under it — nothing a person uses is lost.
  const kv = commercialKvOf(com)
  return (
    <Section {...head} {...(marked.has('party-commercial') ? { answer: <SectionAnswer marked>{sentence /* whole sentences, one after the other (the picture's) */}</SectionAnswer> } : {})}>
      {kv.length > 0 ? <TermsKvRow kv={kv} say={say} /> : null}
      {/* a chip that marks a row inside (a company's row, a quote that waits for its PO number) opens the More: its rows are seen */}
      <Disclosure className="fw-ctr-more" summary={say(said('ct.com.more'))} {...([...marked].some((id) => id.startsWith('party-company-') || id.startsWith('party-wait-')) ? { open: true } : {})}>
      <div className="fw-ctr-moreb">
      <div className="fw-ctr-gw">
        <div className="fw-ctr-grp">
          <div className="fw-ctr-g is-pays">
            <h3 className="fw-pt-h3">{say(said('ct.com.pays'))}</h3>
            <BalancedFacts facts={factsOf(com.pays, say)} />
            {com.noPrice ? (
              <p className="fw-pt-hint">
                <Lock size={13} aria-hidden />
                <span>{say(said('terms.noPrice'))}</span>
              </p>
            ) : null}
          </div>
          <div className="fw-ctr-g is-order">
            <h3 className="fw-pt-h3">{say(said('ct.com.order'))}</h3>
            <BalancedFacts facts={factsOf(com.order, say, { po: poExtra })} />
            {com.companiesProblem ? <PartFailed part={say(said('ct.com.companiesPart'))} problem={com.companiesProblem} onRetry={actions?.onRetryCompanies} /> : null}
          </div>
          <div className="fw-ctr-g is-deliv">
            <h3 className="fw-pt-h3">{say(said('ct.com.delivery'))}</h3>
            <BalancedFacts facts={factsOf(com.delivery, say)} />
            {com.deliveryProblem ? <PartFailed part={say(said('ct.com.carrierPart'))} problem={com.deliveryProblem} onRetry={actions?.onRetryCarrier} /> : com.deliveryReading ? <PartReading rows={1} height={30} /> : null}
          </div>
        </div>
      </div>
      {com.companies ? (
        <div className="fw-pt-blk">
          <h3 className="fw-pt-h3">{say(said('ct.com.companies'))}</h3>
          <CompanyList rows={com.companies} marked={marked} say={say} actions={actions} />
          {com.ended.length > 0 ? (
            <div className="fw-ctr-foldw">
              <Fold open={com.endedOpen} onToggle={() => actions?.onFold?.('ended', !com.endedOpen)} label={say(said('ct.com.endedFold', { params: { count: com.ended.length } }))} />
            </div>
          ) : null}
          {com.endedOpen && com.ended.length > 0 ? <EndedList rows={com.ended} say={say} /> : null}
        </div>
      ) : null}
      <p className="fw-ctr-foot">
        <Eye size={13} aria-hidden />
        <span>{say(com.foot)}</span>
      </p>
      </div>
      </Disclosure>
    </Section>
  )
}

/** owr-s2-32 step 6 (prototype v2.css:883 `.kv`): the design's key–value row — each key in small capitals over its value (a door stays one). */
export function TermsKvRow({ kv, say }: { kv: readonly TermsKv[]; say: Say }) {
  return (
    <dl className="fw-ctr-kv">
      {kv.map((entry) => (
        <div key={entry.key}>
          <dt>{say(entry.label)}</dt>
          <dd className={entry.none ? 'fw-ctr-none' : undefined}>
            {entry.href ? (
              <Link className="fw-pt-link" href={entry.href}>
                {say(entry.value)}
              </Link>
            ) : (
              say(entry.value)
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** The rules' facts as Money's Facts takes them (label → value; a value may be a door, with its sub-lines and source). */
/**
 * ct-fx3 G-W06 (walk W-06; AAA "no dead space"): Money's facts, unchanged, in a box that says how many they are — terms.css balances the
 * columns by that count (6 → 3 + 3, never 5 + a lone one with a hole), by the box's own room.
 */
export function BalancedFacts({ facts }: { facts: readonly { key: string; label: string; value: ReactNode }[] }): ReactElement {
  return (
    <div className="fw-ctr-fx" data-n={facts.length}>
      <Facts facts={facts} />
    </div>
  )
}

function factsOf(facts: readonly Fact[], say: Say, extra: Readonly<Record<string, ReactNode>> = {}): Array<{ key: string; label: string; value: ReactNode }> {
  return facts.map((fact) => ({ key: fact.key, label: say(fact.label), value: <FactValue fact={fact} say={say} extra={extra[fact.key]} /> }))
}

function FactValue({ fact, say, extra }: { fact: Fact; say: Say; extra?: ReactNode }) {
  const words = say(fact.value)
  return (
    <span className="fw-ctr-val" id={fact.anchor}>
      {fact.href ? (
        <Link className="fw-pt-link" href={fact.href}>
          {words}
        </Link>
      ) : (
        <span className={fact.none ? 'fw-ctr-none' : undefined}>{words}</span>
      )}
      {(fact.subs ?? []).map((sub, at) => (
        <span key={at} className="fw-ctr-sub">
          {say(sub)}
        </span>
      ))}
      {fact.source ? (
        <span className="fw-ctr-src">
          <Tag tone={fact.source.from === 'COMPANY' ? 'info' : 'neutral'}>{say(sourceWords(fact.source))}</Tag>
        </span>
      ) : null}
      {extra}
    </span>
  )
}

function SourceCell({ value, none, source, company, say }: { value: string; none?: boolean; source: 'COMPANY' | 'PARTY'; company: string; say: Say }) {
  return (
    <>
      <span className={none ? 'fw-ctr-none' : undefined}>{value}</span>
      {source === 'COMPANY' ? <Tag tone="info" className="fw-ctr-tag">{say(sourceWords({ from: 'COMPANY', company }))}</Tag> : <span className="fw-ctr-sub">{say(said('ct.com.customerDefault'))}</span>}
    </>
  )
}

function CompanyList({ rows, marked, say, actions }: { rows: readonly CompanyRow[]; marked: ReadonlySet<string>; say: Say; actions?: TermsTabActions | undefined }) {
  return (
    <div className="fw-ctr-ls" role="list" aria-label={say(said('ct.com.companiesList'))}>
      <div className="fw-ctr-hd is-c" aria-hidden>
        <div className="fw-ctr-co">{say(said('sales-customers-depth:hold.col.company'))}</div>
        <div className="fw-ctr-pt">{say(said('termsField.paymentTerms'))}</div>
        <div className="fw-ctr-pl">{say(said('termsField.priceList'))}</div>
        <div className="fw-ctr-dep">{say(said('customer-money:cm.credit.deposit'))}</div>
        <div className="fw-ctr-po">{say(said('ct.com.colPo'))}</div>
        <div className="fw-ctr-o" />
      </div>
      {rows.map((row) => {
        const items: MenuItemDef[] = menuOf([
          [actItem('set', said('ct.com.setTermsFor', { params: { company: row.name } }), row.set, say, () => actions?.onCompanyTerms?.(row.id)), actItem('back', said('ct.co.back'), row.back, say, () => actions?.onBackToCustomer?.(row.id))],
          [{ id: 'link', label: say(said('ct.copyRowLink')), onSelect: () => actions?.onCopyLink?.(row.anchor) }],
        ])
        return (
          <div key={row.id} id={row.anchor} className={`fw-ctr-row is-c${marked.has(row.anchor) ? ' is-mark' : ''}`} role="listitem">
            <div className="fw-ctr-co">
              <span className="fw-ctr-name">
                <b>{row.name}</b>
                {row.current ? <Tag tone="info" className="fw-ctr-tag">{say(said('ct.com.youWork'))}</Tag> : null}
              </span>
              <span className="fw-ctr-sub">{say(row.own && row.changed ? said('ct.com.ownSince', { days: { date: row.changed } }) : said('ct.com.usesCustomer'))}</span>
            </div>
            <div className="fw-ctr-pt">
              <SourceCell value={say(row.paymentTerms.value)} none={row.paymentTerms.none} source={row.paymentTerms.source} company={row.name} say={say} />
            </div>
            <div className="fw-ctr-pl">
              <SourceCell value={say(row.priceList.value)} source={row.priceList.source} company={row.name} say={say} />
            </div>
            <div className="fw-ctr-dep">
              <SourceCell value={say(row.deposit.value)} source={row.deposit.source} company={row.name} say={say} />
            </div>
            <div className="fw-ctr-po">{row.po ? <Tag tone="warning" className="fw-ctr-tag">{say(said('ct.com.poTag'))}</Tag> : <span className="fw-ctr-none">{say(said('ct.com.poNot'))}</span>}</div>
            <div className="fw-ctr-o">
              <LineMenuButton label={say(said('ct.co.more', { params: { company: row.name } }))} items={items} />
            </div>
          </div>
        )
      })}
    </div>
  )
}

function EndedList({ rows, say }: { rows: readonly EndedCompanyRow[]; say: Say }) {
  return (
    <div className="fw-ctr-ls" role="list" aria-label={say(said('ct.com.endedList'))}>
      {rows.map((row) => (
        <div key={row.id} className="fw-ctr-row is-e" role="listitem">
          <div>
            <span className="fw-ctr-name">
              <b>{row.company}</b>
              <span>{say(said('ct.co.endedTerms', { words: { terms: row.terms, deposit: row.deposit } }))}</span>
              {row.po ? <Tag tone="neutral">{say(said('ct.com.poTag'))}</Tag> : null}
            </span>
            {row.ended ? <span className="fw-ctr-sub">{say(row.by ? said('ct.co.endedOn', { days: { date: row.ended }, params: { name: row.by } }) : said('ct.co.endedOnBare', { days: { date: row.ended } }))}</span> : null}
          </div>
        </div>
      ))}
    </div>
  )
}
