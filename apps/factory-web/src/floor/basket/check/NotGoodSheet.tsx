'use client'

import { useEffect, useState } from 'react'
import { Camera, Image as ImageIcon, Layers, Ruler, SlidersHorizontal, Spline, TriangleAlert, type LucideIcon } from 'lucide-react'
import { mendStepOf } from '@nexus/factory-domain/quality/final/mends'
import { FAULT_WORDS } from '@nexus/factory-domain/quality/final/tiles'
import { FloorButton } from '@nexus/ui/floor'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { DockChip } from '../dock/BasketDock'
import type { Mender } from '../model'
import { BASKET_NS, useFloorWindowLabels } from '../parts'
import './check.css'

/**
 * "Not good: what is wrong?" — one tap on a word sends the basket back (a move back, "work again", with the word as its note) to the
 * department that mends that: a logo to who prints, a seam to who sews. Each word says where it goes before anybody taps it; "Send it to"
 * under the words chooses another department for all of them. The step's person reads the word on the basket. A photo first, if the person
 * wants: the basket's own photo window. View only.
 */
export type NotGoodAction = { readonly type: 'notGood'; readonly note: string; readonly to: Mender } | { readonly type: 'notGoodPhoto' } | { readonly type: 'notGoodClose' }

const ICONS: Readonly<Record<string, LucideIcon>> = { STITCH: Spline, SIZE: Ruler, LOGO: ImageIcon, COLOUR: Layers, ZIPS: SlidersHorizontal, DAMAGED: TriangleAlert }

export interface NotGoodModel {
  readonly code: string
  /** The departments it passed before the check, in their order (never empty). */
  readonly menders: readonly Mender[]
  readonly busy: boolean
  readonly language: string
}

export function NotGoodSheet({ model, onAction }: { readonly model: NotGoodModel | null; readonly onAction: (action: NotGoodAction) => void }) {
  const tb = useT(BASKET_NS)
  const labels = useFloorWindowLabels()
  const [chosen, setChosen] = useState<string | null>(null)
  const open = model !== null
  useEffect(() => {
    if (!open) setChosen(null)
  }, [open])
  const held = model?.busy ? tb('homePage.loading') : null
  const lang = model?.language === 'it' || model?.language === 'ur' ? model.language : 'en'
  const byHand = model?.menders.find((mender) => mender.operationId === chosen) ?? null
  return (
    <Modal open={open} onClose={() => onAction({ type: 'notGoodClose' })} title={tb('check.notGoodTitle')} size="md" sheet className="fw-floor-dialog" labels={labels}>
      {model ? (
        <div className="fw-floor-dialog-body">
          <p className="fw-floor-dialog-line">{tb('check.notGoodLine', { code: model.code })}</p>
          <div className="fw-ck-faults">
            {FAULT_WORDS.map((fault) => {
              const Icon = ICONS[fault.code] ?? TriangleAlert
              const to = byHand ?? mendStepOf(model.menders, fault.code)
              return to ? (
                <FloorButton key={fault.code} size="lg" variant="secondary" className="fw-ck-fault fw-bk-red" icon={<Icon />} heldReason={held} onClick={() => onAction({ type: 'notGood', note: fault.words.en, to })}>
                  <span>{fault.words[lang]}</span>
                  <DockChip dept={to.dept} />
                </FloorButton>
              ) : null
            })}
          </div>
          {model.menders.length > 1 ? (
            <>
              <p className="fw-ck-head" id="fw-ck-to">
                {tb('check.sendTo')}
              </p>
              <div className="fw-ck-menders" role="group" aria-labelledby="fw-ck-to">
                {model.menders.map((mender) => (
                  <FloorButton key={mender.operationId} size="md" variant={chosen === mender.operationId ? 'primary' : 'secondary'} aria-pressed={chosen === mender.operationId} onClick={() => setChosen((now) => (now === mender.operationId ? null : mender.operationId))}>
                    {mender.dept.shortName}
                  </FloorButton>
                ))}
              </div>
            </>
          ) : null}
          <p className="fw-ck-head">{tb('check.showFirst')}</p>
          <FloorButton size="lg" variant="secondary" block icon={<Camera />} heldReason={held} onClick={() => onAction({ type: 'notGoodPhoto' })}>
            {tb('check.photo')}
          </FloorButton>
        </div>
      ) : null}
    </Modal>
  )
}
