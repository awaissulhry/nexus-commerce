'use client'

import { Wrench } from 'lucide-react'
import { Banner, EmptyState, Field } from '@nexus/ui/components'
import { EndState } from '@nexus/ui/components/EndState/index'
import { Button, Input, RadioCard, Select } from '@nexus/ui/primitives'
import { Modal, Textarea, useDsWords } from '../../../../lib/i18n/ds-parts'
import { useScopedT, useT } from '../../../../lib/i18n/provider'
import type { ReturnableItem, ReturnableRead } from '../api'
import { itemFacts } from '../model'
import { Loading } from '../view/parts'
import { useReturnWords } from '../words'
import { REPAIR_KINDS } from './api'
import { LIMITS, NS, OTHER_GARMENT, repairItems, type RepairDraft } from './model'

/**
 * SCR-187 › "Ask for a repair or alteration", behind the band's ⋯ (s4 N28; the repair's part of the old "Start a return or claim",
 * B-W2b-342, RR1:02): ONE small window — the garment (one of what we delivered, or another one by the serial on its label), a repair
 * or an alteration, what is wrong and the work wanted (no payment data here: an estimate comes first) — then the request's number,
 * when we answer and what comes next. Photos are added on the repair's page once it exists (the API takes photos of a repair, not of a
 * draft). Typed work asks Discard / Stay before it goes. No call here: ./use-repair-ask reads and sends.
 */
export interface RepairAskModel {
  /** What we delivered (the garments to pick from). */
  state: 'loading' | 'error' | 'ready'
  read: ReturnableRead | null
  draft: RepairDraft
  /** The problems shown at their fields once Send was pressed: field → a key (`returns-repair:…`). */
  problems: Readonly<Record<string, string>>
  /** Send waits: why (a key), or null. */
  held: string | null
  busy: boolean
  /** The API refused the send: why (a key of `returns-repair`). */
  problem: string | null
  /** Close was asked with typed work. */
  discard: boolean
  sent: { number: string; answerBy: string | null; href: string } | null
}

export interface RepairAskActions {
  onDraft?: (patch: Partial<RepairDraft>) => void
  onSend?: () => void
  onClose?: () => void
  onDiscard?: () => void
  onStay?: () => void
  onRetry?: () => void
}

export function RepairAsk({ model, actions }: { model: RepairAskModel; actions?: RepairAskActions }) {
  const { t, day } = useReturnWords()
  const r = useT(NS)
  const ds = useDsWords()
  const close = () => actions?.onClose?.()

  if (model.sent) {
    const sent = model.sent
    return (
      <Modal open onClose={close} size="lg" sheet icon={Wrench} tone="blue" title={r('portal.start.title')}>
        <EndState
          title={r('portal.start.sent', { number: sent.number })}
          body={sent.answerBy ? t('start.sent.answerBy', { date: day(sent.answerBy) }) : t('start.sent.answerSoon')}
          next={[r('portal.start.sentPhotos'), r('portal.start.sentNext')]}
          reference={{ value: sent.number, label: t('start.sent.reference') }}
          actions={[
            { label: r('portal.start.open'), href: sent.href, variant: 'primary' },
            { label: t('start.sent.close'), onClick: close },
          ]}
          labels={ds.endState}
        />
      </Modal>
    )
  }

  const footer = model.discard ? (
    <>
      <Button variant="secondary" data-autofocus onClick={() => actions?.onStay?.()}>
        {t('start.stay')}
      </Button>
      <Button variant="danger" onClick={() => actions?.onDiscard?.()}>
        {t('start.discard')}
      </Button>
    </>
  ) : (
    <>
      <Button variant="secondary" onClick={close} heldReason={model.busy ? t('held.busy') : null}>
        {t('start.cancel')}
      </Button>
      <Button variant="primary" onClick={() => actions?.onSend?.()} heldReason={model.held ? t(model.held) : null}>
        {model.busy ? t('start.sending') : r('portal.start.send')}
      </Button>
    </>
  )

  return (
    <Modal open onClose={close} size="lg" sheet icon={Wrench} tone="blue" title={r('portal.start.title')} subtitle={r('portal.start.typeBody')} footer={footer} busy={model.busy} closeHeld={model.busy ? t('held.busy') : null}>
      <div className="fw-pret-dialog">
        {model.discard ? (
          <Banner tone="warning" title={t('start.discardTitle')}>
            {r('portal.start.unsaved')}
          </Banner>
        ) : null}
        {model.problem ? <Banner tone="danger" title={r(model.problem)} /> : null}
        {model.state === 'loading' ? (
          <Loading rows={2} height={56} />
        ) : model.state === 'error' || !model.read ? (
          <EmptyState title={t('start.readFailed')} description={t('start.readFailedBody')} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{t('state.retry')}</Button>} />
        ) : (
          <Details draft={model.draft} read={model.read} problems={model.problems} onDraft={actions?.onDraft} />
        )}
      </div>
    </Modal>
  )
}

const name = (item: ReturnableItem, t: (key: string, params?: Record<string, string | number>) => string) => [item.style ? `${item.style.code} ${item.style.name}` : item.description, ...itemFacts(item, t)].join(' · ')

function Details({ draft, read, problems, onDraft }: { draft: RepairDraft; read: ReturnableRead; problems: RepairAskModel['problems']; onDraft?: (patch: Partial<RepairDraft>) => void }) {
  const r = useT(NS)
  const { t } = useReturnWords()
  const scoped = useScopedT(NS)
  const problem = (field: string) => (problems[field] ? scoped(problems[field]!, { max: field === 'repairSerial' ? LIMITS.serial : field === 'problem' ? LIMITS.problem : LIMITS.workWanted }) : undefined)
  return (
    <>
      <Field label={r('portal.start.garment')} hint={r('portal.start.garmentHint')} error={problem('repairItem')} required>
        <Select value={draft.repairItem} onChange={(event) => onDraft?.({ repairItem: event.target.value })}>
          <option value="">{r('portal.start.garmentPick')}</option>
          {repairItems(read).map((item) => (
            <option key={item.key} value={item.key}>
              {name(item, t)}
            </option>
          ))}
          <option value={OTHER_GARMENT}>{r('portal.start.garmentOther')}</option>
        </Select>
      </Field>
      <div className="fw-pret-fields">
        <Field label={t('start.serial')} hint={draft.repairItem === OTHER_GARMENT ? r('link.item.serialNeeded') : t('start.serialHint')} error={problem('repairSerial')} required={draft.repairItem === OTHER_GARMENT}>
          <Input value={draft.repairSerial} autoComplete="off" spellCheck={false} maxLength={LIMITS.serial + 20} onChange={(event) => onDraft?.({ repairSerial: event.target.value })} />
        </Field>
      </div>
      <fieldset className="fw-pret-choices">
        <legend className="fw-pret-h3">{r('common.kind.question')}</legend>
        {REPAIR_KINDS.map((kind) => (
          <RadioCard key={kind} variant="row" name="fw-pret-repair-kind" value={kind} checked={draft.repairKind === kind} selected={draft.repairKind === kind} onChange={() => onDraft?.({ repairKind: kind })} title={r(`common.kind.${kind}`)} description={r(`common.kind.${kind}Body`)} />
        ))}
      </fieldset>
      <Field label={r('common.problem')} hint={r('common.problemHint')} error={problem('problem')} required={draft.repairKind === 'REPAIR'}>
        <Textarea className="fw-pret-note" limit={LIMITS.problem} value={draft.problem} onChange={(event) => onDraft?.({ problem: event.target.value })} />
      </Field>
      <Field label={r('common.workWanted')} hint={r('common.workWantedHint')} error={problem('workWanted')} required={draft.repairKind === 'ALTERATION'}>
        <Textarea className="fw-pret-note" limit={LIMITS.workWanted} value={draft.workWanted} onChange={(event) => onDraft?.({ workWanted: event.target.value })} />
      </Field>
      <p className="fw-pret-hint">
        {r('common.noPayment')} {r('portal.start.photosAfter')}
      </p>
    </>
  )
}
