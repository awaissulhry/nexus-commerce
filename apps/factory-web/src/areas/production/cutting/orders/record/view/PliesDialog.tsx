'use client'

import { useState } from 'react'
import { Layers } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, Spinner } from '@nexus/ui/primitives'
import { Modal, Textarea } from '../../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../../lib/i18n/provider'
import type { CutOrderRecord } from '../../api'
import { ORDERS_NAMESPACE, pliesHeld, pliesOnRolls, reasonOk } from '../../model'
import { useSay } from '../../view/parts'
import type { CutOrderRecordActions, CutOrderRecordModel } from './CutOrderRecordView'

/**
 * owr-s5-gh-plies (glitch hunt S5-05; the lead's pick 2): "Change plies…" — the plies one lay plans, while it is planned or being
 * spread, with the reason. Never below what its rolls already give. The table asks for it when one ply more than planned is spread
 * (LAY_FULL): before, nobody could change a released lay's plies.
 */
export function PliesDialog({ record, model, layId, actions }: { record: CutOrderRecord; model: CutOrderRecordModel; layId: string; actions?: CutOrderRecordActions }) {
  const t = useT(ORDERS_NAMESPACE)
  const say = useSay()
  const lay = record.lays.find((row) => row.id === layId) ?? null
  const [plies, setPlies] = useState(String(lay?.plies ?? ''))
  const [reason, setReason] = useState('')
  const asked = Number.parseInt(plies, 10)
  const least = lay ? Math.max(1, pliesOnRolls(lay)) : 1
  const valid = Number.isInteger(asked) && asked >= least && String(asked) === plies.trim()
  const held = !lay
    ? t('held.loading')
    : (say(pliesHeld(record, lay, model.can, model.busy)) ?? (!valid ? t('refusal.PLIES_BELOW_ROLLS') : asked === lay.plies ? t('plies.same') : !reasonOk(reason) ? t('held.reason') : null))
  return (
    <Modal
      open
      onClose={() => actions?.onDialog?.(null)}
      title={t('plies.title', { seq: lay?.seq ?? '—', number: record.cutOrder.number })}
      size="md"
      footer={
        <>
          <span className="grow" />
          <Button size="sm" onClick={() => actions?.onDialog?.(null)}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" variant="primary" heldReason={held} onClick={() => lay && actions?.onChangePlies?.(lay.id, asked, reason.trim())}>
            {model.busy ? <Spinner size={12} /> : <Layers size={13} aria-hidden />} {t('plies.go')}
          </Button>
        </>
      }
    >
      <div className="fw-cutting-dialog">
        {model.problem && <Banner tone="danger" title={say(model.problem)} />}
        <p>{t('plies.body', { plies: lay?.plies ?? 0, onRolls: lay ? pliesOnRolls(lay) : 0 })}</p>
        <Field label={t('plies.field')}>
          <Input type="number" inputMode="numeric" min={least} value={plies} onChange={(event) => setPlies(event.target.value)} />
        </Field>
        <Field label={t('void.reason')}>
          <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={500} />
        </Field>
      </div>
    </Modal>
  )
}
