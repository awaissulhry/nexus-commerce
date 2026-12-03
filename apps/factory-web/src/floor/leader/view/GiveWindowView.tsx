'use client'

import { Check, CircleAlert, Package, Users } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import type { DepartmentTone } from '../../../lib/department/model'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { PeoplePicture } from '../../../lib/people-picture/view/PeoplePicture'
import { BASKET_NS } from '../../basket/parts'
import { BasketCardRow, FloorEmpty, ToneChip, type RowLook } from './parts'
import '../../basket/basket.css'
import '../../basket/help/help2.css'
import '../leader.css'

/**
 * owb-fl6 step 3, owb-fl-lm3a (look match: design § 5zg C "Give to… opens the people of the team, each with what he or she holds now. One
 * tap gives the basket"; P/fsteps.js ftoModal, P/fplus.js fgive) — a centred window, a sheet on a phone:
 *   from a basket   "Give it to whom?" and ONE card of the team's people as big rows: the letters, the name, what each holds (a chip in
 *                   its department's colour, or Free) and a round tick (the holder of this basket ticked)
 *   from a person   the team's baskets as basket cards (picture, B-number, state, who holds it, a round "›")
 * A name only where the site names workers; else the window says so. View only.
 * owr-s5-26 step 10 (look W-97 (3); P/fsteps.js:150 ftoModal `.fsteps` > `.b` + `.fcardx.fwho`): the question is the floor's one question
 * part; the people card 12 px under it (P `.fsteps{gap:12px}`; leader.css), and on a short screen P's 10 px and the body's 12 px.
 */

export interface GivePerson {
  readonly key: string
  /** Shown name: the person's, or "Person n" where names are not shown. */
  readonly label: string
  /** What the person holds now (the basket's name, "B-0405": owr-s5-19), or null: free. */
  readonly holds: string | null
  /** Holds THIS basket now. */
  readonly current: boolean
  /** The colour of the basket the person holds (its department's). */
  readonly holdsTone?: DepartmentTone
  /** owr-s5-f3 (look18 N2): holds none of this team's but works another team's basket now (never named). */
  readonly elsewhere?: boolean
}

export interface GiveWindowModel {
  readonly open: boolean
  readonly title: string
  readonly state: 'loading' | 'ready' | 'failed'
  /** basket → person: the people; person → basket: the baskets. */
  readonly people: readonly GivePerson[] | null
  readonly baskets: readonly RowLook[] | null
  readonly said: string | null
  readonly busy: boolean
  /** The site names no workers: no give to a person here (said in words). */
  readonly noNames?: boolean
  /** When the team was read (the pictures' addresses). */
  readonly readAt?: number
}

export type GiveAction = { readonly type: 'close' } | { readonly type: 'person'; readonly key: string } | { readonly type: 'basket'; readonly bundleId: string }

export function GiveWindowView({ model, onAction }: { readonly model: GiveWindowModel; readonly onAction: (action: GiveAction) => void }) {
  const tb = useT(BASKET_NS)
  const held = model.busy ? tb('homePage.loading') : null
  return (
    <Modal open={model.open} onClose={() => onAction({ type: 'close' })} title={model.title} size="sm" sheet className="fw-floor-dialog">
      <div className="fw-floor-dialog-body fw-ld-give">
        {model.state === 'loading' ? <p className="fw-bk-muted" aria-busy="true">{tb('steps.loading')}</p> : null}
        {model.state === 'failed' ? <p role="alert" className="fw-floor-notice" data-tone="danger">{tb('steps.failed')}</p> : null}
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
              <p className="fw-h2-q">{tb('give.whom')}</p>
              <div className="fw-ld-card-box fw-ld-who" role="group" aria-label={model.title}>
                {model.people.map((person) => (
                  <FloorButton key={person.key} className="fw-ld-who-row" aria-pressed={person.current} heldReason={held} onClick={() => onAction({ type: 'person', key: person.key })}>
                    <PeoplePicture source={{ name: person.label }} size="md" nameBeside />
                    <bdi className="fw-ld-who-name">{person.label}</bdi>
                    <span className="fw-ld-who-holds">
                      {person.holds ? (
                        <ToneChip tone={person.holdsTone ?? 'slate'}>
                          <bdi>{person.holds}</bdi>
                        </ToneChip>
                      ) : person.elsewhere ? (
                        <ToneChip tone="slate">{tb('give.elsewhere')}</ToneChip>
                      ) : (
                        <ToneChip tone="emerald" icon={<Check />}>
                          {tb('give.free')}
                        </ToneChip>
                      )}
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
      </div>
    </Modal>
  )
}
