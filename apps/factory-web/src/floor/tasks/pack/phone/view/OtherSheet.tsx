'use client'

import { Hourglass, MinusCircle, Repeat2, TriangleAlert, Users } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import type { Translate } from '../../../../../lib/i18n/messages'
import { isSizeCode, SizeChip } from '../../../../basket/check/SizeChip'
import { useFloorWindowLabels } from '../../../../basket/parts'
import { TaskLine } from '../../../shared/view/TaskParts'
import { pieceName } from './parts'
import type { PackageLine, PackagePiece } from '../api'
import './box.css'

/**
 * "Other piece…": what goes in when a piece of the customer's package cannot. The same piece of another order of this customer goes in at
 * once; another piece of the same kind, or sending without it, goes to the office first (and the customer has the last word there). Letting
 * the box wait asks nobody. Everything offered here is this customer's own. View only: one tap is the answer.
 */
export type OtherPick = { readonly how: 'same'; readonly piece: PackagePiece } | { readonly how: 'other'; readonly piece: PackagePiece } | { readonly how: 'without' } | { readonly how: 'wait' }

export function OtherSheet({ line, busy, problem, t, onPick, onClose }: { readonly line: PackageLine | null; readonly busy: boolean; readonly problem: string | null; readonly t: Translate; readonly onPick: (pick: OtherPick) => void; readonly onClose: () => void }) {
  const labels = useFloorWindowLabels()
  const other = line?.other ?? null
  const held = busy ? t('box.wait') : null
  return (
    <Modal open={line !== null} onClose={onClose} title={t('other.title')} size="md" sheet className="fw-floor-dialog fw-px-dialog" labels={labels} closeHeld={held}>
      {line && other ? (
        <div className="fw-px-other">
          <p className="fw-px-sub">{line.piece.size ? t('other.forPiece', { name: pieceName(t, line.piece.name), size: line.piece.size }) : t('other.forPlain', { name: pieceName(t, line.piece.name) })}</p>
          {other.same ? (
            <FloorButton size="lg" variant="success" block icon={<Repeat2 />} heldReason={held} className="fw-px-pick" onClick={() => onPick({ how: 'same', piece: other.same! })}>
              <PickWords title={t('other.same')} note={t('other.sameHint')} size={other.same.size} />
            </FloorButton>
          ) : null}
          {other.pieces.length > 0 || other.canLeaveOut ? (
            <h3 className="fw-px-other-head">
              <Users aria-hidden="true" />
              {t('other.office')}
            </h3>
          ) : null}
          {other.pieces.map((piece) => (
            <FloorButton key={`${piece.salesOrderLineId}|${piece.sizeKey}`} size="lg" variant="secondary" block icon={<Repeat2 />} heldReason={held} className="fw-px-pick" onClick={() => onPick({ how: 'other', piece })}>
              <PickWords title={[pieceName(t, piece.name), piece.colour].filter(Boolean).join(', ')} note={t('other.ready')} size={piece.size} />
            </FloorButton>
          ))}
          {other.canLeaveOut ? (
            <FloorButton size="lg" variant="secondary" block icon={<MinusCircle />} heldReason={held} className="fw-px-pick" onClick={() => onPick({ how: 'without' })}>
              <PickWords title={t('other.without')} note={t('other.withoutHint')} size={null} />
            </FloorButton>
          ) : null}
          <FloorButton size="lg" variant="quiet" block icon={<Hourglass />} className="fw-px-pick" onClick={() => onPick({ how: 'wait' })}>
            <PickWords title={t('other.wait')} note={t('other.waitHint')} size={null} />
          </FloorButton>
          {problem ? (
            <TaskLine tone="danger" icon={<TriangleAlert />} alert>
              {problem}
            </TaskLine>
          ) : null}
        </div>
      ) : null}
    </Modal>
  )
}

function PickWords({ title, note, size }: { readonly title: string; readonly note: string; readonly size: string | null }) {
  return (
    <span className="fw-px-pick-words">
      <span>
        <strong>{title}</strong>
        <small>{size && !isSizeCode(size) ? `${size} · ${note}` : note}</small>
      </span>
      {isSizeCode(size) ? <SizeChip size={size} stacked /> : null}
    </span>
  )
}
