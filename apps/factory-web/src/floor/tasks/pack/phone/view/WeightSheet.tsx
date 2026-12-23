'use client'

import { useState, type ReactNode } from 'react'
import { Box, Check, CloudOff, CloudUpload, FileText, Printer, Scale, ShoppingBag, Tag, TriangleAlert } from 'lucide-react'
import { FloorButton, QuantityPad } from '@nexus/ui/floor'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import type { Translate } from '../../../../../lib/i18n/messages'
import { useFloorWindowLabels } from '../../../../basket/parts'
import { TaskLine } from '../../../shared/view/TaskParts'
import type { BenchPackaging } from '../../carton/api'
import type { CloseBody, TypedSize } from '../api'
import { boxSizes, NO_SIDES, pickOf, SIDES, sizeText, tooHeavy, typedSize, weightKg, type BoxPick, type Side, type Sides } from '../model'
import { useScannerOff } from '../use-scanner-off'
import './box.css'

/**
 * The one window of a box: it opens by itself with the last scan. The weight the scale shows, the box size (the one that fits is picked), and
 * "Close and print". A factory with no box types yet, and a box that is none of them: its three sides are typed once on the same keys, and
 * the next box offers that size with one tap. Above the button stands what the press says for every piece: its hang tag, the paper for the user, its bag — asked
 * once for the whole box, and only when the check that released the pieces left it to packing. What is still missing stands in the button's place, and
 * what is wrong right above it: neither hides under the edge of the window. View only.
 */
export interface WeightModel {
  readonly open: boolean
  /** Pieces in this box, and whether they are all of the shipment. */
  readonly pieces: number
  readonly all: boolean
  readonly types: readonly BenchPackaging[]
  readonly suggestedId: string | null
  /** Sizes typed for the last boxes that are no box type. */
  readonly before: readonly TypedSize[]
  readonly points: boolean
  readonly online: boolean
  readonly busy: boolean
  /** Scans still kept on the phone: they go first. */
  readonly kept: number
  /** Why the last press did not go through, in words. */
  readonly problem: string | null
}

const Choice = ({ on, onPick, children }: { readonly on: boolean; readonly onPick: () => void; readonly children: ReactNode }) => (
  <FloorButton size="md" variant={on ? 'primary' : 'secondary'} role="radio" aria-checked={on} icon={on ? <Check /> : <Box />} onClick={onPick}>
    {children}
  </FloorButton>
)

export function WeightSheet({ model, t, comma, onClose, onConfirm }: { readonly model: WeightModel; readonly t: Translate; /** The separator the person reads. */ readonly comma: boolean; readonly onClose: () => void; readonly onConfirm: (body: CloseBody) => void }) {
  const labels = useFloorWindowLabels()
  const [weight, setWeight] = useState<number | null>(null)
  const [sides, setSides] = useState<Sides>(NO_SIDES)
  /** What the keys type now. */
  const [field, setField] = useState<'kg' | Side>('kg')
  const [picked, setPicked] = useState<BoxPick | null>(null)
  const [allSizes, setAllSizes] = useState(false)
  const [scanned, setScanned] = useState(false)
  const value = field === 'kg' ? weight : sides[field]
  const setValue = (next: number | null) => (field === 'kg' ? setWeight(next) : setSides((now) => ({ ...now, [field]: next })))
  useScannerOff(model.open, value, setValue, () => setScanned(true))
  const sizes = boxSizes(model.types, model.suggestedId, picked?.kind === 'type' ? picked.id : null)
  const pick = pickOf(picked, sizes, model.before)
  const own = pick?.kind === 'own'
  const typed = typedSize(sides)
  const kg = weightKg(weight)
  const most = pick?.kind === 'type' ? tooHeavy(kg, model.types.find((type) => type.id === pick.id)) : null
  const choose = (next: BoxPick) => {
    setPicked(next)
    // Its own size: the keys type the first side as soon as the weight is there.
    setField(next.kind === 'own' && weight !== null ? 'lengthCm' : 'kg')
  }
  const held = !model.online ? t('weight.offline') : model.kept > 0 ? t('weight.kept', { count: model.kept }) : model.busy ? t('box.wait') : kg === null ? t('weight.held') : pick === null ? t('weight.heldSize') : own && !typed.size && (!typed.empty || model.types.length > 0) ? t('weight.heldSides') : null
  /** What the packer does next, before the press is there; a press on its way keeps the button. */
  const missing = held !== null && !model.busy ? held : null
  const MissingIcon = !model.online ? CloudOff : model.kept > 0 ? CloudUpload : kg === null ? Scale : Box
  const confirm = () => {
    if (held || kg === null || pick === null) return
    const size = pick.kind === 'before' ? model.before[pick.at] : own ? typed.size : null
    onConfirm({ grossWeightKg: kg, ...(pick.kind === 'type' ? { packagingTypeId: pick.id } : {}), ...(size ? { size } : {}) })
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
          {scanned ? (
            <TaskLine tone="warning" icon={<TriangleAlert />} alert>
              {t('weight.scanned')}
            </TaskLine>
          ) : null}
          {most ? (
            <TaskLine tone="warning" icon={<TriangleAlert />} alert>
              {t('weight.heavy', { max: most })}
            </TaskLine>
          ) : null}
          {model.problem ? (
            <TaskLine tone="danger" icon={<TriangleAlert />} alert>
              {model.problem}
            </TaskLine>
          ) : null}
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
          {missing ? (
            <span className="fw-px-left" role="status">
              <MissingIcon aria-hidden="true" />
              {missing}
            </span>
          ) : (
            <FloorButton size="lg" variant="success" block icon={<Printer />} heldReason={held} onClick={confirm}>
              {t('weight.close')}
            </FloorButton>
          )}
        </div>
      }
    >
      <div className="fw-px-weight">
        {/* Numbers read left to right in every language. */}
        <div dir="ltr" className="fw-px-pad">
          <QuantityPad
            key={field}
            label={field === 'kg' ? t('weight.value') : t(`weight.side.${field}`)}
            hideLabel
            value={value}
            onChange={setValue}
            unit={t(field === 'kg' ? 'weight.kg' : 'weight.cm')}
            min={field === 'kg' ? 0.01 : 1}
            max={field === 'kg' ? 999 : 300}
            decimals={field === 'kg' ? 2 : 1}
            decimalSeparator={comma ? ',' : '.'}
            separatorLabel={comma ? ',' : '.'}
            decrementLabel="−1"
            incrementLabel="+1"
            clearLabel={t('weight.clear')}
            backLabel={t('weight.back')}
            emptyLabel={t(field === 'kg' ? 'weight.held' : `weight.side.${field}`)}
            rangeLabel={() => t(field === 'kg' ? 'weight.range' : 'weight.rangeCm')}
            autoFocus
          />
        </div>
        <div className="fw-px-boxes">
          {sizes.shown.length + model.before.length > 0 ? (
            <div className="fw-px-sizes" role="radiogroup" aria-label={t('weight.size')}>
              {[...sizes.shown, ...(allSizes ? sizes.more : [])].map((type) => (
                <Choice key={type.id} on={pick?.kind === 'type' && pick.id === type.id} onPick={() => choose({ kind: 'type', id: type.id })}>
                  {type.name}
                </Choice>
              ))}
              {sizes.more.length === 0 || allSizes
                ? model.before.map((size, at) => (
                    <Choice key={sizeText(size)} on={pick?.kind === 'before' && pick.at === at} onPick={() => choose({ kind: 'before', at })}>
                      <bdi dir="ltr">{sizeText(size, comma)}</bdi>
                    </Choice>
                  ))
                : null}
              {sizes.more.length > 0 && !allSizes ? (
                <FloorButton size="md" variant="quiet" onClick={() => setAllSizes(true)}>
                  {t('weight.other')}
                </FloorButton>
              ) : (
                <Choice on={own} onPick={() => choose({ kind: 'own' })}>
                  {t('weight.own')}
                </Choice>
              )}
            </div>
          ) : null}
          {own ? (
            <div className="fw-px-sides">
              <strong>{t('weight.ownHead')}</strong>
              <div dir="ltr" role="group" aria-label={t('weight.ownHead')}>
                {(['kg', ...SIDES] as const).map((entry) => {
                  const number = entry === 'kg' ? weight : sides[entry]
                  return (
                    <button key={entry} type="button" className="fw-px-number" aria-pressed={field === entry} onClick={() => setField(entry)}>
                      <small>{t(entry === 'kg' ? 'weight.kgShort' : `weight.side.${entry}`)}</small>
                      <span>{number === null ? '–' : String(number).replace('.', comma ? ',' : '.')}</span>
                    </button>
                  )
                })}
              </div>
              {model.types.length === 0 ? <p className="fw-px-sub">{t('weight.ownHint')}</p> : null}
            </div>
          ) : null}
        </div>
      </div>
    </Modal>
  )
}
