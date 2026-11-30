'use client'

import Link from 'next/link'
import { ChevronRight, Eye, Factory, Hourglass, Plus, Users } from 'lucide-react'
import { Button, FilterChip, Pill } from '@nexus/ui/primitives'
import { useLocale } from '../../../../../lib/i18n/provider'
import { PartFailed, PartReading, Section } from '../../../../../lib/record-sections/Kit'
import { PeoplePicture } from '../../../../../lib/people-picture/view/PeoplePicture'
import { inviteHeld, STATUS_TONE } from '../../../../admin/users/partners/model'
import { LEVELS, limitsDraftOf, limitsHeld } from '../limits/model'
import type { PortalAccessActions, PortalAccessModel } from '../model'
import { asksByRecordOf, portalPeopleOf, seeLevelOf } from '../design'
import { chipClassOf } from '../../record/view/CustomerBandParts' // owr-s2-10c (C-O9): the design's flag tones
import { heldWords, usePortalT } from './parts'

/**
 * owr-s2-10b step 2 (O9; prototype rec.js:246-252, the customer's Portal settings; `LF2/look/S2.md` row C-O9) — the design's four cards,
 * in its two-up flow (Portal and What they see on the left, Production and Asks that wait for the customer on the right):
 *  - Portal: the customer's people of the portal, each with "Has a login" (or its state in words), and "Invite a person" (the portal's
 *    own invite window; held with words without the right). The portal off: one sentence says so (the switch is under More).
 *  - What they see: the four chips Status · Progress · Gates · Quality — a press saves that level at once (the limits' own Apply, its
 *    fresh code too); held with words without production.brand.manage; the sentence says the level in words.
 *  - Production: one sentence of what the production part of the portal shows (never a worker, a basket number or an office note).
 *  - Asks that wait for the customer: what we asked this customer and still waits (the portal's requests read, one customer's, walled by
 *    its API), one row per record with its things, a row opens the record. The per-order waits of the design (the deposit open, a design
 *    that waits for their yes) need a server read: asked of the S2 SERVER in shared-asks (owr-s2-10b); until then this card lists our asks.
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

function AsksCard({ model, actions }: { model: PortalAccessModel; actions?: PortalAccessActions | undefined }) {
  const t = usePortalT()
  const locale = useLocale()
  const rows = model.requests.items
  const groups = rows ? asksByRecordOf(rows) : []
  const count = rows ? rows.length : null
  return (
    <Section
      id="portal-asks"
      icon={<Hourglass aria-hidden />}
      tone={count ? 'yellow' : 'slate'}
      title={t('design.asks.title')}
      count={count}
      info={<p>{t('design.asks.info')}</p>}
      answer={rows && rows.length === 0 && !model.requests.problem ? t('design.asks.none') : undefined}
    >
      {model.requests.problem ? (
        <PartFailed part={t('design.asks.title')} problem={t(model.requests.problem)} onRetry={() => actions?.onRetryRequests?.()} />
      ) : rows === null ? (
        <PartReading rows={2} height={44} />
      ) : groups.length > 0 ? (
        <ul className="fw-pa-d-rows">
          {groups.map((group) => (
            <li key={group.key}>
              <Link className="fw-pa-d-row is-link" href={group.href} aria-label={t('design.asks.open', { record: group.label })}>
                <span className="fw-pa-d-grow">
                  <span>
                    <b>{group.label}</b> · {t('design.asks.things', { count: group.items.length })}
                  </span>
                  <small className="fw-pa-hint">{group.items.map((item) => (locale === 'en' ? item.words.en : item.words.it)).join(' · ')}</small>
                </span>
                <ChevronRight size={16} aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </Section>
  )
}
