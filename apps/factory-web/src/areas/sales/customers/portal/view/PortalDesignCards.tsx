'use client'

import Link from 'next/link'
import { ChevronRight, Eye, Factory, Hourglass, Plus, Users, Tag as PriceTag } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, FilterChip, Pill } from '@nexus/ui/primitives'
import { useLocale } from '../../../../../lib/i18n/provider'
import { PartFailed, PartReading, Section } from '../../../../../lib/record-sections/Kit'
import { PeoplePicture } from '../../../../../lib/people-picture/view/PeoplePicture'
import { inviteHeld, STATUS_TONE } from '../../../../admin/users/partners/model'
import { LEVELS, limitsDraftOf, limitsHeld } from '../limits/model'
import type { PortalAccessActions, PortalAccessModel } from '../model'
import { portalPeopleOf, seeLevelOf } from '../design'
import { RecordPicture } from '../../../../../lib/record-picture/view/RecordPicture' // owr-s2-19 step 1: the order's picture (the ONE part)
import { thingWordsOf, waitsCountOf, waitsHrefOf } from '../waits' // owr-s2-19 step 1 (O9)
import { chipClassOf } from '../../../../_shared/record-frame/band-chip' // owr-b-16 moved it; owr-s2-10c (C-O9): the design's flag tones
import { heldWords, usePortalT } from './parts'

/** What the office reads when a customer has no price list and no price agreed. */
const OFFER_WORDS = { OWN: 'design.portal.noList', EVERYONE: 'design.portal.onlyEvery', NOTHING: 'design.portal.nothingOffered' } as const

/**
 * owr-s2-10b step 2 (O9; prototype rec.js:246-252, the customer's Portal settings; `LF2/look/S2.md` row C-O9) — the design's four cards,
 * in its two-up flow (Portal and What they see on the left, Production and Asks that wait for the customer on the right):
 *  - Portal: the customer's people of the portal, each with "Has a login" (or its state in words), and "Invite a person" (the portal's
 *    own invite window; held with words without the right). The portal off: one sentence says so (the switch is under More).
 *  - What they see: the four chips Status · Progress · Gates · Quality — a press saves that level at once (the limits' own Apply, its
 *    fresh code too); held with words without production.brand.manage; the sentence says the level in words.
 *  - Production: one sentence of what the production part of the portal shows (never a worker, a basket number or an office note).
 *  - Asks that wait for the customer: owr-s2-19 step 1 — what waits on THIS customer per open order (owr-s2-9c's read, walled by the
 *    server: the customer first, then its orders as the orders list scopes them): one row per order — its picture, its number, "n things",
 *    the things in words — a row opens the order's Changes tab (prototype rec.js:252). Our other asks stay in More › Requests.
 * Draws what the container read (PortalAccess.tsx); fetches nothing. Today's cards (the switch, Preview, Limits, Requests) are under More.
 */
// owr-s2-10c (look round 2 Batch F row C-O9): the cards stand in the design's two columns whatever their heights — the left Portal, What they
// see; the right Production, Asks that wait for the customer (the column flow had let a tall Portal card push What they see to the right).
// One column under 860 px of the tab, in the same order.
export function PortalDesignCards({ model, actions }: { model: PortalAccessModel; actions?: PortalAccessActions | undefined }) {
  return (
    <div className="fw-pd-cols">
      <div className="fw-pd-col">
        <PortalCard model={model} actions={actions} />
        {model.limits ? <SeeCard model={model} actions={actions} /> : null}
      </div>
      <div className="fw-pd-col">
        {model.limits ? <ProductionCard model={model} /> : null}
        <AsksCard model={model} actions={actions} />
      </div>
    </div>
  )
}

function PortalCard({ model, actions }: { model: PortalAccessModel; actions?: PortalAccessActions | undefined }) {
  const t = usePortalT()
  const access = model.access!
  const people = portalPeopleOf(access.people)
  const invite = heldWords(t, inviteHeld(access, model.can))
  const name = access.party.name || model.partyName
  return (
    <Section
      id="portal-people"
      icon={<Users aria-hidden />}
      tone="emerald"
      title={t('design.portal.title')}
      count={people.length}
      info={<p>{t('design.portal.info')}</p>}
      buttons={[
        <Button key="invite" size="sm" heldReason={invite} onClick={() => actions?.onDialog?.({ kind: 'invite' })}>
          <Plus size={14} aria-hidden /> {t('design.portal.invite')}
        </Button>,
      ]}
      answer={!access.settings.portalOn ? t('design.portal.off', { name }) : people.length === 0 ? t('design.portal.none') : undefined}
    >
      {model.waits?.offer && model.waits.offer !== 'LISTED' ? (
        <Banner
          tone={model.waits.offer === 'NOTHING' ? 'warning' : 'info'}
          title={t(OFFER_WORDS[model.waits.offer])}
          {...(model.waits.priceListsHref
            ? {
                action: (
                  <Button asChild size="sm">
                    <Link href={model.waits.priceListsHref}>{t('design.portal.priceLists')}</Link>
                  </Button>
                ),
              }
            : {})}
        />
      ) : null}
      {people.length > 0 ? (
        <ul className="fw-pa-d-rows">
          {people.map((person) => (
            <li key={person.id} className="fw-pa-d-row">
              <PeoplePicture source={{ name: person.displayName }} size="md" nameBeside />
              <span className="fw-pa-d-grow">
                <b>{person.displayName}</b>
                <small className="fw-pa-hint">{t('design.portal.sub', { role: person.roleName ?? (person.roleKey ? t(`role.${person.roleKey}`) : t('design.portal.noRole')), customer: name })}</small>
              </span>
              {/* owr-s2-10c (C-O9; prototype rec.js:250 `flag t-emerald` "Has a login"): the design's emerald flag, not the DS success pill (blue in
                  this theme) — the band's own tone classes; the other states keep their meaning in a group tone. */}
              <Pill tone={STATUS_TONE[person.status]} className={chipClassOf(STATUS_TONE[person.status])}>
                {person.status === 'ACTIVE' ? t('design.portal.hasLogin') : t(`status.${person.status}`)}
              </Pill>
            </li>
          ))}
        </ul>
      ) : null}
    </Section>
  )
}

function SeeCard({ model, actions }: { model: PortalAccessModel; actions?: PortalAccessActions | undefined }) {
  const t = usePortalT()
  const limits = model.limits!
  const read = limits.read
  const level = seeLevelOf(read)
  const held = read ? (heldWords(t, limitsHeld(read)) ?? (limits.busy ? t('design.see.saving') : null)) : t('design.see.reading')
  const press = (next: (typeof LEVELS)[number]) => {
    if (!read || held || next === read.production.level) return
    void actions?.limits?.onApply?.({ ...limitsDraftOf(read.production), level: next })
  }
  return (
    <Section
      id="portal-see"
      icon={<Eye aria-hidden />}
      tone="blue"
      title={t('design.see.title')}
      info={<p>{t('design.see.info')}</p>}
      answer={
        level ? (
          <>
            {t('design.see.lead')} <b>{t(`design.see.chip.${level}`)}</b>. {t(`design.see.line.${level}`)}
          </>
        ) : limits.problem ? undefined : (
          t('design.see.reading')
        )
      }
    >
      {limits.state === 'error' || (!read && limits.problem) ? (
        <PartFailed part={t('design.see.title')} problem={t(limits.problem ?? 'limits.readFailed')} onRetry={() => actions?.limits?.onRetry?.()} />
      ) : (
        <div className="fw-pa-d-chips" role="group" aria-label={t('design.see.chips')}>
          {LEVELS.map((entry) => (
            <FilterChip key={entry} pressed={level === entry} disabled={held !== null} title={held ?? t(`limits.levelLine.${entry}`)} onClick={() => press(entry)}>
              {t(`design.see.chip.${entry}`)}
            </FilterChip>
          ))}
        </div>
      )}
    </Section>
  )
}

function ProductionCard({ model }: { model: PortalAccessModel }) {
  const t = usePortalT()
  const level = seeLevelOf(model.limits?.read ?? null)
  return (
    <Section
      id="portal-production"
      icon={<Factory aria-hidden />}
      tone="orange"
      title={t('design.production.title')}
      info={<p>{t('design.production.info')}</p>}
      answer={level === null ? t('design.see.reading') : level === 'STATUS' ? t('design.production.status') : t('design.production.more')}
    >
      {null}
    </Section>
  )
}

// owr-s2-19 step 1 (O9; prototype rec.js:252): the design's per-order list — `<orderPage 36> <b>SO-…</b> · n things <small>the things</small> ›`,
// the card yellow with the things' count while something waits, slate with "Nothing waits for the customer." when nothing does.
function AsksCard({ model, actions }: { model: PortalAccessModel; actions?: PortalAccessActions | undefined }) {
  const t = usePortalT()
  const locale = useLocale()
  const waits = model.waits ?? null
  const orders = waits?.orders ?? null
  // owr-s4-f3 (PRODUCTS row 14; design rec.js:249 `n:(nWaits + offers) || null`): the offers that wait for the customer's yes count too.
  const offers = model.offers ?? 0
  const count = orders ? (waitsCountOf(orders) ?? 0) + offers || null : offers || null
  return (
    <Section
      id="portal-asks"
      icon={<Hourglass aria-hidden />}
      tone={count ? 'yellow' : 'slate'}
      title={t('design.asks.title')}
      count={count}
      info={<p>{t('design.asks.info')}</p>}
      answer={orders && orders.length === 0 && offers === 0 && !waits?.problem ? t(waits?.moneyTold === false ? 'design.asks.noneButMoney' : 'design.asks.none') : undefined}
    >
      {waits?.problem ? (
        <PartFailed part={t('design.asks.title')} problem={t(waits.problem)} onRetry={() => actions?.onRetryWaits?.()} />
      ) : orders === null ? (
        <PartReading rows={2} height={44} />
      ) : orders.length > 0 ? (
        <ul className="fw-pa-d-rows">
          {orders.map((order) => (
            <li key={order.orderId}>
              <Link className="fw-pa-d-row is-link" href={waitsHrefOf(model.prefix, order.orderId)} aria-label={t('design.asks.open', { record: order.number })}>
                <RecordPicture source="order" recordId={order.orderId} number={order.number} size="cell" read={waits?.pictures ?? null} />
                <span className="fw-pa-d-grow">
                  <span>
                    <b>{order.number}</b> · {t('design.asks.things', { count: order.things.length })}
                  </span>
                  <small className="fw-pa-hint">{thingWordsOf(order, locale)}</small>
                </span>
                <ChevronRight size={16} aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {/* owr-s4-f3 (PRODUCTS row 14; design rec.js:249 `<div class="reqrow">${ic('tag')}…${plural(offers, 'new price')} … for the customer to
          accept</div>`): the agreed-price offers that wait for the customer's yes (a price holder's read only). */}
      {offers > 0 && !waits?.problem ? (
        <p className="fw-pa-d-row">
          <PriceTag size={16} aria-hidden />
          <span className="fw-pa-d-grow">{t('design.asks.offers', { count: offers })}</span>
        </p>
      ) : null}
    </Section>
  )
}
