'use client'

import { LogOut, Undo2 } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useFloorWindowLabels } from '../../basket/parts'
import type { LostByLeaving } from '../../leave-page'

/** "Not sent yet": what is lost if the page goes now; the way back first. View only. */
export function LeavePageView({ lost, onStay, onLeave }: { readonly lost: LostByLeaving | null; readonly onStay: () => void; readonly onLeave: () => void }) {
  const fw = useFloorWords('floor')
  const labels = useFloorWindowLabels()
  const what = lost ?? 'report'
  return (
    <Modal open={lost !== null} onClose={onStay} title={fw(`frame.lost.${what}.title`)} size="xl" sheet className="fw-floor-dialog" icon={null} labels={labels}>
      <div className="fw-floor-dialog-body">
        <p className="fw-floor-dialog-line">{fw(`frame.lost.${what}.body`)}</p>
        <FloorButton size="lg" variant="primary" block icon={<Undo2 />} onClick={onStay}>
          {fw('frame.leave.stay')}
        </FloorButton>
        <FloorButton size="lg" variant="secondary" block icon={<LogOut />} onClick={onLeave}>
          {fw(`frame.lost.${what}.leave`)}
        </FloorButton>
      </div>
    </Modal>
  )
}
