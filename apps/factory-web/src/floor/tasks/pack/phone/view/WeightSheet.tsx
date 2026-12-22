'use client'

import { useState } from 'react'
import { Box, Check, FileText, Printer, ShoppingBag, Tag, TriangleAlert } from 'lucide-react'
import { FloorButton, QuantityPad } from '@nexus/ui/floor'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import type { Translate } from '../../../../../lib/i18n/messages'
import { useFloorWindowLabels } from '../../../../basket/parts'
import { TaskLine } from '../../../shared/view/TaskParts'
import type { BenchPackaging } from '../../carton/api'
import { boxSizes, tooHeavy, weightKg } from '../model'
import { useScannerOff } from '../use-scanner-off'
import './box.css'

/**
 * The one window of a box: it opens by itself with the last scan. The weight the scale shows, the box size (the one that fits is picked), and
 * "Close and print". Above the button stands what the press says for every piece: its hang tag, the paper for the user, its bag — asked
 * once for the whole box, and only when the check that released the pieces left it to packing. View only.
 */
export interface WeightModel {
  readonly open: boolean
  /** Pieces in this box, and whether they are all of the shipment. */
  readonly pieces: number
  readonly all: boolean
  readonly types: readonly BenchPackaging[]
  readonly suggestedId: string | null
  readonly points: boolean
  readonly online: boolean
  readonly busy: boolean
  /** Scans still kept on the phone: they go first. */
  readonly kept: number
  /** Why the last press did not go through, in words. */
  readonly problem: string | null
}

export function WeightSheet({ model, t, comma, onClose, onConfirm }: { readonly model: WeightModel; readonly t: Translate; /** The separator the person reads. */ readonly comma: boolean; readonly onClose: () => void; readonly onConfirm: (body: { readonly grossWeightKg: string; readonly packagingTypeId?: string }) => void }) {
  const labels = useFloorWindowLabels()
  const [value, setValue] = useState<number | null>(null)
  const [pickedId, setPickedId] = useState<string | null>(null)
  const [allSizes, setAllSizes] = useState(false)
  const [scanned, setScanned] = useState(false)
  useScannerOff(model.open, value, setValue, () => setScanned(true))
  const sizes = boxSizes(model.types, model.suggestedId, pickedId)
  const kg = weightKg(value)
  const most = tooHeavy(kg, model.types.find((type) => type.id === sizes.pickedId))
  const held = !model.online ? t('weight.offline') : model.kept > 0 ? t('weight.kept', { count: model.kept }) : model.busy ? t('box.wait') : model.types.length === 0 ? t('weight.noSize') : sizes.pickedId === null ? t('weight.heldSize') : kg === null ? t('weight.held') : null
  const confirm = () => {
    if (held || kg === null || sizes.pickedId === null) return
    onConfirm({ grossWeightKg: kg, packagingTypeId: sizes.pickedId })
  }
  return (
    <Modal
      open={model.open}
      onClose={onClose}
      title={t(model.all ? 'weight.title' : 'weight.some', { count: model.pieces })}
      size="md"
      sheet
      className="fw-floor-dialog fw-px-dialog"
      labels={labels}
      closeHeld={model.busy ? t('box.wait') : null}
      footer={
        <div className="fw-px-press">
          {model.points ? (
            <div className="fw-px-points">
              <strong>{t('weight.points')}</strong>
              <ul>
                <li>
                  <Tag aria-hidden="true" />
                  {t('weight.tag')}
                </li>
                <li>
                  <FileText aria-hidden="true" />
                  {t('weight.user')}
                </li>
                <li>
                  <ShoppingBag aria-hidden="true" />
                  {t('weight.bag')}
                </li>
              </ul>
            </div>
          ) : null}
          <FloorButton size="lg" variant="success" block icon={<Printer />} heldReason={held} onClick={confirm}>
            {t('weight.close')}
          </FloorButton>
        </div>
      }
    >
      <div className="fw-px-weight">
        {/* Numbers read left to right in every language. */}
        <div dir="ltr" className="fw-px-pad">
          <QuantityPad
            label={t('weight.value')}
            hideLabel
            value={value}
            onChange={setValue}
            unit={t('weight.kg')}
            min={0.01}
            max={999}
            decimals={2}
            decimalSeparator={comma ? ',' : '.'}
            separatorLabel={comma ? ',' : '.'}
            decrementLabel="−1"
            incrementLabel="+1"
            clearLabel={t('weight.clear')}
            backLabel={t('weight.back')}
            emptyLabel={t('weight.held')}
            rangeLabel={() => t('weight.range')}
            autoFocus
          />
        </div>
        <div className="fw-px-sizes" role="radiogroup" aria-label={t('weight.size')}>
          {[...sizes.shown, ...(allSizes ? sizes.more : [])].map((type) => (
            <FloorButton key={type.id} size="md" variant={type.id === sizes.pickedId ? 'primary' : 'secondary'} role="radio" aria-checked={type.id === sizes.pickedId} icon={type.id === sizes.pickedId ? <Check /> : <Box />} onClick={() => setPickedId(type.id)}>
              {type.name}
            </FloorButton>
          ))}
          {sizes.more.length > 0 && !allSizes ? (
            <FloorButton size="md" variant="quiet" onClick={() => setAllSizes(true)}>
              {t('weight.other')}
            </FloorButton>
          ) : null}
        </div>
        {scanned ? (
          <TaskLine tone="warning" icon={<TriangleAlert />} alert>
            {t('weight.scanned')}
          </TaskLine>
        ) : null}
        {most ? (
          <TaskLine tone="warning" icon={<TriangleAlert />}>
            {t('weight.heavy', { max: most })}
          </TaskLine>
        ) : null}
        {model.problem ? (
          <TaskLine tone="danger" icon={<TriangleAlert />} alert>
            {model.problem}
          </TaskLine>
        ) : null}
      </div>
    </Modal>
  )
}
