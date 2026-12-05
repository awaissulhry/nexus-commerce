'use client'

import { UserPlus } from 'lucide-react'
import { FloorButton, OperatorChip } from '@nexus/ui/floor'
import { useT } from '../../../lib/i18n/provider'
import type { CrewView } from '../../api'
import { crewAddHeld } from '../crew-anyway'

/**
 * The crew on a station tablet (design floor.signin "Crew on this station"; PLT-059): a strip of up to four chips, the
 * active one marked with a bar and the word "Now"; every action books to it. A tap on another chip asks that person's
 * badge or PIN. Add a person = their badge. The DS has no strip of chips: composed from OperatorChip (named in the step's
 * notes). A crew's names show on its own tablet, as the sign-in roster does; never a figure beside them.
 * owr-s5-ov-c3b-web (BLOCKS C23): the crew holds the site's crew size (`crew.max`); full, Add waits for anyone but a team leader
 * (`lead`), who adds one more with a reason (the sign-in screen's "Do it anyway…").
 */
export function CrewStrip({ crew, signedIn, lead = false, onAdd, onChip }: { crew: CrewView; signedIn: boolean; lead?: boolean; onAdd?: () => void; onChip?: (workerId: string, name: string) => void }) {
  const t = useT('floor')
  const full = crewAddHeld(crew, lead)
  return (
    <div role="group" aria-label={t('crew.title')} className="fw-floor-crew">
      {crew.members.map((member) =>
        member.active ? (
          <span key={member.workerId} className="fw-floor-crew-chip" data-active="true">
            <OperatorChip name={member.displayName} detail={t('crew.now')} />
          </span>
        ) : (
          <span key={member.workerId} className="fw-floor-crew-chip">
            <OperatorChip name={member.displayName} detail={t('crew.tap')} label={t('crew.switchTo', { name: member.displayName })} onPress={() => onChip?.(member.workerId, member.displayName)} />
          </span>
        ),
      )}
      {signedIn ? (
        <FloorButton size="sm" variant="secondary" icon={<UserPlus />} heldReason={full !== null ? t('crew.full', { max: full }) : undefined} onClick={onAdd}>
          {t('crew.add')}
        </FloorButton>
      ) : null}
      {signedIn && full !== null ? <span className="fw-floor-muted">{t('crew.full', { max: full })}</span> : null}
    </div>
  )
}
