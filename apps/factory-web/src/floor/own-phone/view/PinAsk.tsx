'use client'

import { X } from 'lucide-react'
import { FloorButton, PinPad } from '@nexus/ui/floor'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { useFloorWindowLabels } from '../../basket/parts'
import type { PinProblem } from '../../tasks/shared/view/TaskParts'

/** The PIN window of an own phone over the page (../pin-gate.ts): why it asks, the PIN, and a way out that does nothing. */
export function PinAsk({ open, busy, problem, onPin, onLeave }: { readonly open: boolean; readonly busy: boolean; readonly problem: PinProblem; readonly onPin: (pin: string) => void; readonly onLeave: () => void }) {
  const t = useT('floor-phone')
  const shared = useT('floor-tasks')
  const labels = useFloorWindowLabels()
  return (
    <Modal open={open} onClose={() => (busy ? undefined : onLeave())} title={t('pin.title')} size="xl" sheet className="fw-floor-dialog" icon={null} labels={labels}>
      <div className="fw-floor-dialog-body">
        <p className="fw-floor-dialog-line">{t('pin.why')}</p>
        <PinPad
          label={shared('pin.label')}
          enteredLabel={(entered, total) => shared('pin.entered', { entered, total })}
          clearLabel={shared('pin.clear')}
          backLabel={shared('pin.back')}
          busy={busy}
          locked={problem === 'locked' || problem === 'offline'}
          message={problem === 'offline' ? t('pin.offline') : problem ? shared(`pin.problem.${problem}`) : busy ? shared('pin.busy') : undefined}
          messageTone={problem === 'wrong' || problem === 'locked' ? 'danger' : problem ? 'warning' : 'info'}
          onSubmit={onPin}
          autoFocus
        />
        <FloorButton size="lg" variant="secondary" icon={<X />} heldReason={busy ? shared('pin.busy') : null} onClick={onLeave}>
          {t('pin.leave')}
        </FloorButton>
      </div>
    </Modal>
  )
}
