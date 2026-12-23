'use client'

import { Undo2, X } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useFloorWindowLabels } from '../../basket/parts'

/** "Close this window?": the way back first. View only. */
export function LeaveAskView({ open, onStay, onClose }: { readonly open: boolean; readonly onStay: () => void; readonly onClose: () => void }) {
  const fw = useFloorWords('floor')
  const labels = useFloorWindowLabels()
  return (
    <Modal open={open} onClose={onStay} title={fw('frame.leave.title')} size="xl" sheet className="fw-floor-dialog" icon={null} labels={labels}>
      <div className="fw-floor-dialog-body">
        <p className="fw-floor-dialog-line">{fw('frame.leave.body')}</p>
        <FloorButton size="lg" variant="primary" block icon={<Undo2 />} onClick={onStay}>
          {fw('frame.leave.stay')}
        </FloorButton>
        <FloorButton size="lg" variant="secondary" block icon={<X />} onClick={onClose}>
          {fw('frame.leave.close')}
        </FloorButton>
      </div>
    </Modal>
  )
}
