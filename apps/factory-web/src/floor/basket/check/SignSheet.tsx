'use client'

import { ArrowLeft, CircleCheck } from 'lucide-react'
import { FloorButton, PinPad } from '@nexus/ui/floor'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { BASKET_NS, useFloorWindowLabels } from '../parts'
import type { SignHeld } from './model'
import './check.css'

/**
 * The signature of "Passed and release" (or of a second person's "Release"): what is signed, by whom, and the person's own PIN. Where
 * the site's records name no worker, one question first: the person says they did not make these garments. The PIN goes only to the page.
 */
export type SignAction = { readonly type: 'signStatement' } | { readonly type: 'signPin'; readonly pin: string } | { readonly type: 'signClose' }

export interface SignSheetModel extends Pick<SignHeld, 'act' | 'stage' | 'busy' | 'pinProblem'> {
  /** The basket's name, its size and its pieces in words, and who signs. */
  readonly code: string
  readonly size: string | null
  readonly pieces: string
  readonly name: string
  /** The rule asks a second person: this press passes the basket, another one releases it. */
  readonly secondName?: boolean
}

export function SignSheet({ model, onAction }: { readonly model: SignSheetModel | null; readonly onAction: (action: SignAction) => void }) {
  const tb = useT(BASKET_NS)
  const shared = useT('floor-tasks')
  const labels = useFloorWindowLabels()
  const open = model !== null && model.stage !== 'sending'
  const what = model ? [model.code, ...(model.size ? [tb('check.sizeWords', { size: model.size })] : []), model.pieces].join(' · ') : ''
  const problem = model?.pinProblem ?? null
  return (
    <Modal open={open} onClose={() => (model?.busy ? undefined : onAction({ type: 'signClose' }))} title={tb(model?.stage === 'statement' ? 'check.statementTitle' : 'check.signTitle')} size="xl" sheet className="fw-floor-dialog" icon={null} labels={labels}>
      {model && open ? (
        <div className="fw-floor-dialog-body">
          <p className="fw-floor-dialog-line">{tb(model.act === 'release' ? 'check.signRelease' : model.secondName ? 'check.signPassSecond' : 'check.signPass', { what, name: model.name })}</p>
          {model.stage === 'statement' ? (
            <>
              <p className="fw-floor-dialog-line">{tb('check.statementWhy')}</p>
              <FloorButton size="lg" variant="success" block icon={<CircleCheck />} onClick={() => onAction({ type: 'signStatement' })}>
                {tb('check.statement')}
              </FloorButton>
            </>
          ) : (
            <PinPad
              label={shared('pin.label')}
              enteredLabel={(entered, total) => shared('pin.entered', { entered, total })}
              clearLabel={shared('pin.clear')}
              backLabel={shared('pin.back')}
              busy={model.busy}
              locked={problem === 'locked' || problem === 'offline'}
              message={problem ? shared(`pin.problem.${problem}`) : model.busy ? shared('pin.busy') : undefined}
              messageTone={problem === 'wrong' || problem === 'locked' ? 'danger' : problem ? 'warning' : 'info'}
              onSubmit={(pin) => onAction({ type: 'signPin', pin })}
              autoFocus
            />
          )}
          <FloorButton size="lg" variant="secondary" icon={<ArrowLeft className="fw-bk-mirror" />} heldReason={model.busy ? shared('pin.busy') : null} onClick={() => onAction({ type: 'signClose' })}>
            {tb('noPhoto.cancel')}
          </FloorButton>
        </div>
      ) : null}
    </Modal>
  )
}
