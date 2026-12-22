'use client'

import { Camera, Image as ImageIcon, Layers, Ruler, SlidersHorizontal, Spline, TriangleAlert, type LucideIcon } from 'lucide-react'
import { FAULT_WORDS } from '@nexus/factory-domain/quality/final/tiles'
import { FloorButton } from '@nexus/ui/floor'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { BASKET_NS, useFloorWindowLabels } from '../parts'
import './check.css'

/**
 * "Not good: what is wrong?" — one tap on a word sends the basket back to the step before (a move back, "work again", with the word as
 * its note). The step's person reads the word on the basket. A photo first, if the person wants: the basket's own photo window. View only.
 */
export type NotGoodAction = { readonly type: 'notGood'; readonly note: string } | { readonly type: 'notGoodPhoto' } | { readonly type: 'notGoodClose' }

const ICONS: Readonly<Record<string, LucideIcon>> = { STITCH: Spline, SIZE: Ruler, LOGO: ImageIcon, COLOUR: Layers, ZIPS: SlidersHorizontal, DAMAGED: TriangleAlert }

export interface NotGoodModel {
  readonly code: string
  /** The step it goes back to, by its department's short name. */
  readonly to: string
  readonly busy: boolean
  readonly language: string
}

export function NotGoodSheet({ model, onAction }: { readonly model: NotGoodModel | null; readonly onAction: (action: NotGoodAction) => void }) {
  const tb = useT(BASKET_NS)
  const labels = useFloorWindowLabels()
  const held = model?.busy ? tb('homePage.loading') : null
  const lang = model?.language === 'it' || model?.language === 'ur' ? model.language : 'en'
  return (
    <Modal open={model !== null} onClose={() => onAction({ type: 'notGoodClose' })} title={tb('check.notGoodTitle')} size="md" sheet className="fw-floor-dialog" labels={labels}>
      {model ? (
        <div className="fw-floor-dialog-body">
          <p className="fw-floor-dialog-line">{tb('check.notGoodLine', { code: model.code, dept: model.to })}</p>
          <div className="fw-ck-faults">
            {FAULT_WORDS.map((fault) => {
              const Icon = ICONS[fault.code] ?? TriangleAlert
              return (
                <FloorButton key={fault.code} size="lg" variant="secondary" className="fw-ck-fault fw-bk-red" icon={<Icon />} heldReason={held} onClick={() => onAction({ type: 'notGood', note: fault.words.en })}>
                  {fault.words[lang]}
                </FloorButton>
              )
            })}
          </div>
          <p className="fw-ck-head">{tb('check.showFirst')}</p>
          <FloorButton size="lg" variant="secondary" block icon={<Camera />} heldReason={held} onClick={() => onAction({ type: 'notGoodPhoto' })}>
            {tb('check.photo')}
          </FloorButton>
        </div>
      ) : null}
    </Modal>
  )
}
