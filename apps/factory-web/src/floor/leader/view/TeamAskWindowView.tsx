'use client'

import { ArrowRightLeft, Hourglass, Users } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentToneClass } from '../../../lib/department/model'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { BASKET_NS } from '../../basket/parts'
import { TEAM_NEEDS, type TeamAskKind } from '../team-card'
import '../../../lib/department/department.css'
import '../leader.css'

/**
 * owb-fl-lm4 (design prototype teams.js teamNeedModal: `modalShell(FWt('askOffice'), .acts2.c2 .fbtn2.tone.t-purple × 3)`) — the
 * window "Ask the office for help": three purple tiles in two columns (the odd last one takes the row): More people today (users),
 * Another team for an order (swap), Too much work this week (hourglass). One tap sends it; the container closes the window. A
 * sentence under the tiles when the send failed. A centred window, a sheet on a phone. View only.
 */

export interface TeamAskWindowModel {
  readonly open: boolean
  readonly busy: boolean
  /** Why the last tap did not go, in words; null: nothing to say. */
  readonly said: string | null
}

export type TeamAskAction = { readonly type: 'close' } | { readonly type: 'ask'; readonly kind: TeamAskKind }

// owr-s5-19 step 4 (look row W-76 (1); P index.html `i-swap` = lucide arrow-right-left): Another team for an order wears ArrowRightLeft.
const ICONS = { users: <Users />, swap: <ArrowRightLeft />, hourglass: <Hourglass /> } as const

export function TeamAskWindowView({ model, onAction }: { readonly model: TeamAskWindowModel; readonly onAction: (action: TeamAskAction) => void }) {
  const tl = useT('floor-board')
  const tb = useT(BASKET_NS)
  const held = model.busy ? tb('homePage.loading') : null
  return (
    <Modal open={model.open} onClose={() => onAction({ type: 'close' })} title={tl('leader.askOffice')} size="sm" sheet className="fw-floor-dialog">
      <div className="fw-floor-dialog-body fw-ld-need">
        <div className="fw-ld-need-grid" role="group" aria-label={tl('leader.askOffice')}>
          {TEAM_NEEDS.map((need) => (
            <FloorButton key={need.kind} size="md" variant="secondary" className={`fw-ld-need-tile ${departmentToneClass('purple')}`} icon={ICONS[need.icon]} heldReason={held} onClick={() => onAction({ type: 'ask', kind: need.kind })}>
              {tl(`leader.${need.key}`)}
            </FloorButton>
          ))}
        </div>
        {model.said ? (
          <p role="alert" className="fw-floor-notice" data-tone="danger">
            {model.said}
          </p>
        ) : null}
      </div>
    </Modal>
  )
}
