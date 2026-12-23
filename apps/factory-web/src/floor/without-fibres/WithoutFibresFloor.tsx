'use client'

import { useId, useRef, useState } from 'react'
import { Check, Printer } from 'lucide-react'
import { OVERRIDE_REASON } from '@nexus/factory-domain/core/overrides'
import { FIBRE_REASONS } from '@nexus/factory-domain/quality/release/basket'
import { Field } from '@nexus/ui/components'
import { FloorButton } from '@nexus/ui/floor'
import { newIdempotencyKey, type ApiClient } from '../../lib/api/client'
import { Modal, Textarea } from '../../lib/i18n/ds-parts'
import { useT } from '../../lib/i18n/provider'
import { withoutFibresPath, withoutFibresSchema } from '../../record-panels/without-fibres/api'
import { WithMessages } from '../../record-panels/i18n'
import { useFloorWindowLabels } from '../basket/parts'
import { floorWrite } from '../tasks/shared/task-api'

/**
 * "Print without them…" on the tablet and the phone, under the words that the label names no fibres for a textile part: one tap on a reason, for
 * every garment of the work order; then the page goes on (`onSaid`). Who may not print labels is told by the server; the office fills the fibres in.
 */
export function WithoutFibresFloor(props: { readonly api: ApiClient; readonly workOrderId: string; readonly language: string; readonly onSaid: () => void }) {
  return (
    <WithMessages namespaces={['without-fibres']}>
      <Act {...props} />
    </WithMessages>
  )
}

function Act({ api, workOrderId, language, onSaid }: { readonly api: ApiClient; readonly workOrderId: string; readonly language: string; readonly onSaid: () => void }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<'failed' | 'who' | null>(null)
  const keys = useRef(new Map<string, string>())
  const say = async (reason: string) => {
    if (busy) return
    setBusy(true)
    setSaid(null)
    const key = keys.current.get(reason) ?? newIdempotencyKey()
    keys.current.set(reason, key)
    const answer = await floorWrite(api, 'POST', withoutFibresPath(workOrderId), { body: { reason }, schema: withoutFibresSchema, idempotencyKey: key })
    setBusy(false)
    if (!answer.ok) return setSaid(answer.problem.kind === 'notFound' || answer.problem.kind === 'forbidden' ? 'who' : 'failed')
    setOpen(false)
    onSaid()
  }
  return <WithoutFibresFloorView language={language} open={open} busy={busy} said={said} onOpen={setOpen} onSay={(reason) => void say(reason)} />
}

/** The button and its window. View only. */
export function WithoutFibresFloorView({ language, open, busy, said, onOpen, onSay }: { readonly language: string; readonly open: boolean; readonly busy: boolean; readonly said: 'failed' | 'who' | null; readonly onOpen: (open: boolean) => void; readonly onSay: (reason: string) => void }) {
  const t = useT('without-fibres')
  const labels = useFloorWindowLabels()
  const id = useId()
  const [own, setOwn] = useState('')
  const lang = language === 'it' || language === 'ur' ? language : 'en'
  const held = busy ? t('busy') : null
  return (
    <>
      <FloorButton size="md" variant="secondary" block icon={<Printer />} aria-haspopup="dialog" onClick={() => onOpen(true)}>
        {t('without')}
      </FloorButton>
      <Modal open={open} onClose={() => (busy ? undefined : onOpen(false))} title={t('why')} size="md" sheet className="fw-floor-dialog" labels={labels}>
        <div className="fw-floor-dialog-body">
          <p className="fw-floor-dialog-line">{t('forAll')}</p>
          {FIBRE_REASONS.map(({ code, words }) => (
            <FloorButton key={code} size="lg" variant="secondary" block icon={<Printer />} heldReason={held} onClick={() => onSay(words.en)}>
              {words[lang]}
            </FloorButton>
          ))}
          <Field label={t('own')} htmlFor={id}>
            <Textarea id={id} value={own} rows={2} maxLength={OVERRIDE_REASON.max} onChange={(event) => setOwn(event.target.value)} />
          </Field>
          <FloorButton size="lg" variant="primary" block icon={<Check />} heldReason={held ?? (own.trim().length < OVERRIDE_REASON.min ? t('short') : null)} onClick={() => onSay(own.trim())}>
            {t('save')}
          </FloorButton>
          {said ? <p role="alert">{t(said)}</p> : null}
        </div>
      </Modal>
    </>
  )
}
