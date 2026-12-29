'use client'

import { Check, ChevronRight, CircleAlert, Package, Users } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { PeoplePicture } from '../../../lib/people-picture/view/PeoplePicture'
import type { HandPersonRow } from '../../../lib/team-hand/model'
import { HAND_ACTS_NS } from '../../../lib/team-hand/words'
import { BASKET_NS, BasketPic } from '../../basket/parts'
import type { GiveOrder } from '../give'
import { BasketCardRow, FloorEmpty, PersonChips, type RowLook } from './parts'
import '../../basket/basket.css'
import '../../basket/help/help2.css'
import '../leader.css'

/**
 * owb-fl6 step 3, owb-fl-lm3a (look match: design § 5zg C "Give to… opens the people of the team, each with what he or she holds now. One
 * tap gives the basket"; P/fsteps.js ftoModal, P/fplus.js fgive) — a centred window, a sheet on a phone:
 *   from a basket   "Give it to whom?" and ONE card of the team's people as big rows: the letters, the name, what each holds (a chip in
 *                   its department's colour, or Free) and a round tick (the holder of this basket ticked). S5 N25: what they work on,
 *                   what they were given today, Free, Not signed in today (parts PersonChips, as on the Team part)
 *   from a person   the team's baskets as basket cards (picture, B-number, state, who holds it, a round "›")
 *   a whole order   S5 N25: the same people ("Give the order to whom?"), or from a person the team's orders, a row each
 * A name only where the site names workers; else the window says so. View only.
 * owr-s5-26 step 10 (look W-97 (3); P/fsteps.js:150 ftoModal `.fsteps` > `.b` + `.fcardx.fwho`): the question is the floor's one question
 * part; the people card 12 px under it (P `.fsteps{gap:12px}`; leader.css), and on a short screen P's 10 px and the body's 12 px.
 */

/** A person of the team with what they have now (lib/team-hand handPeopleOf); `current`: has THIS basket already (ticked). */
export interface GivePerson extends HandPersonRow {
  readonly current: boolean
}

export interface GiveWindowModel {
  readonly open: boolean
  readonly title: string
  readonly state: 'loading' | 'ready' | 'failed'
  /** The question over the people ("Give it to whom?"; a whole order: "Give the order to whom?"). */
  readonly question?: string
  /** basket or order → person: the people; person → basket: the baskets; person → a whole order: the orders. */
  readonly people: readonly GivePerson[] | null
  readonly baskets: readonly RowLook[] | null
  readonly orders?: readonly GiveOrder[] | null
  readonly said: string | null
  /** Absent: there is a network. */
  readonly online?: boolean
  readonly busy: boolean
  /** The site names no workers: no give to a person here (said in words). */
  readonly noNames?: boolean
  /** When the team was read (the pictures' addresses). */
  readonly readAt?: number
}

export type GiveAction = { readonly type: 'close' } | { readonly type: 'retry' } | { readonly type: 'person'; readonly key: string } | { readonly type: 'basket'; readonly bundleId: string } | { readonly type: 'order'; readonly salesOrderId: string }

export function GiveWindowView({ model, onAction }: { readonly model: GiveWindowModel; readonly onAction: (action: GiveAction) => void }) {
  const tb = useT(BASKET_NS)
  const th = useT(HAND_ACTS_NS)
  const held = model.busy ? tb('homePage.loading') : null
  return (
    <Modal open={model.open} onClose={() => onAction({ type: 'close' })} title={model.title} size="sm" sheet className="fw-floor-dialog">
      <div className="fw-floor-dialog-body fw-ld-give">
        {model.state === 'loading' ? <p className="fw-bk-muted" aria-busy="true">{tb('steps.loading')}</p> : null}
        {model.state === 'failed' ? (
          <p role="alert" className="fw-floor-notice" data-tone={model.online === false ? 'warning' : 'danger'}>
            {tb(model.online === false ? 'give.offline' : 'give.failed')}{' '}
            <FloorButton size="md" variant="secondary" onClick={() => onAction({ type: 'retry' })}>
              {tb('page.retry')}
            </FloorButton>
          </p>
        ) : null}
        {model.said ? (
          <p role="status" className="fw-floor-notice" data-tone="warning">
            <span className="fw-floor-inline-icon" aria-hidden="true">
              <CircleAlert />
            </span>
            <bdi>{model.said}</bdi>
          </p>
        ) : null}
        {model.state === 'ready' && model.people ? (
          model.people.length > 0 ? (
            <>
              {/* owr-s5-26 step 10 (look W-97 (3): bold 700 on a 21 px line box / P `.b` semibold 600 at 18 px on body 1.45 = 26): the
                  floor window's ONE question part (help2.css `.fw-h2-q`), as Ask for help and Tell the office */}
              <p className="fw-h2-q">{model.question ?? tb('give.whom')}</p>
              <div className="fw-ld-card-box fw-ld-who" role="group" aria-label={model.title}>
                {model.people.map((person) => (
                  <FloorButton key={person.key} className="fw-ld-who-row" aria-pressed={person.current} heldReason={held} onClick={() => onAction({ type: 'person', key: person.key })}>
                    <PeoplePicture source={{ name: person.name }} size="md" nameBeside />
                    <bdi className="fw-ld-who-name">{person.mine ? tb('leader.you') : person.label}</bdi>
                    <span className="fw-ld-who-holds">
                      <PersonChips person={person} />
                    </span>
                    <span className="fw-ld-tick" aria-hidden="true">
                      <Check />
                    </span>
                  </FloorButton>
                ))}
              </div>
            </>
          ) : (
            <FloorEmpty icon={<Users />} title={model.noNames ? tb('give.noNames') : tb('give.nobody')} />
          )
        ) : null}
        {model.state === 'ready' && model.baskets ? (
          model.baskets.length > 0 ? (
            <div className="fw-ld-cards" role="group" aria-label={model.title}>
              {model.baskets.map((look) => (
                <BasketCardRow key={look.key} look={look} now={model.readAt ?? 0} held={held} onOpen={() => onAction({ type: 'basket', bundleId: look.key })} />
              ))}
            </div>
          ) : (
            <FloorEmpty icon={<Package />} title={tb('give.noneToGive')} />
          )
        ) : null}
        {model.state === 'ready' && model.orders ? (
          model.orders.length > 0 ? (
            <>
              <p className="fw-h2-q">{th('order.pick')}</p>
              <div className="fw-ld-card-box fw-ld-who" role="group" aria-label={model.title}>
                {model.orders.map((order) => (
                  <FloorButton key={order.salesOrderId} className="fw-ld-who-row is-order" heldReason={held} onClick={() => onAction({ type: 'order', salesOrderId: order.salesOrderId })}>
                    <BasketPic id={order.salesOrderId} code={order.title} picture={order.picture} size="line" now={model.readAt ?? 0} />
                    <span className="fw-ld-group-name">
                      <bdi className="fw-ld-who-name">{order.title}</bdi>
                      <span className="fw-ld-group-l2">
                        {[order.number, th('order.baskets', { count: order.baskets })]
                          .filter((part): part is string => Boolean(part))
                          .map((part, index) => (
                            <bdi key={index}>{index > 0 ? ` · ${part}` : part}</bdi>
                          ))}
                      </span>
                    </span>
                    <ChevronRight aria-hidden="true" className="fw-ld-who-go" />
                  </FloorButton>
                ))}
              </div>
            </>
          ) : (
            <FloorEmpty icon={<Package />} title={th('order.none')} />
          )
        ) : null}
      </div>
    </Modal>
  )
}
