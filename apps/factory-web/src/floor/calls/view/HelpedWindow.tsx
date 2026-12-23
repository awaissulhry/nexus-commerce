'use client'

import { Check, X } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'

/**
 * Asked once before the call of a hurt person is closed, wherever "Solved" is pressed: is the person helped? After it nobody comes any more,
 * so the first button keeps the call.
 */
export function HelpedWindow({ open, onHelped, onNotYet }: { readonly open: boolean; readonly onHelped: () => void; readonly onNotYet: () => void }) {
  const t = useT('floor-calls')
  const fw = useFloorWords('floor-calls')
  return (
    <Modal open={open} onClose={onNotYet} title={t('askHelped')} size="sm" className="fw-floor-dialog" help={false}>
      <div className="fw-floor-dialog-body">
        <p className="fw-floor-dialog-line">{fw('helpedMeans')}</p>
        <div className="fw-floor-dialog-actions">
          <FloorButton size="lg" variant="primary" icon={<X />} autoFocus onClick={onNotYet}>
            {fw('act.notYet')}
          </FloorButton>
          <FloorButton size="lg" variant="secondary" icon={<Check />} onClick={onHelped}>
            {fw('act.helped')}
          </FloorButton>
        </div>
      </div>
    </Modal>
  )
}
