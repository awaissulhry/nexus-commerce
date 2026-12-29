'use client'

import { useId } from 'react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, Input, Select, Spinner } from '@nexus/ui/primitives'
import { Modal, Textarea } from '../../../../../lib/i18n/ds-parts'
import { MailNowLine } from '../../../../../lib/mail-now/view/MailNowLine'
import { ddtProblems, MOVE_OF, noteKeyOf } from '../../model'
import type { RepairActions, RepairDialog, RepairModel } from '../../view-model'
import { DdtFields } from '../../view/DdtFields'
import { InstantText, say, useWords } from '../../view/parts'
import { sized } from '../../../../../lib/size'

/**
 * The repair record's dialogs (SCR-112): Receive the garment (the customer's DDT), a stage move with the note it needs
 * (estimated: what was estimated; approved: how the customer approved; back into repair: what still needs doing), Make
 * repair work order (Production's routing steps of the garment's style, each available at the site or said why not),
 * Send back (its DDT, reason repair, issued in the same step; or the live DDT issued under Shipping; unrepaired needs
 * a note) and Cancel. Each primary button is held with its reason.
 */
export function RepairDialogs({ model, actions }: { model: RepairModel; actions?: RepairActions }) {
  const dialog = model.dialog
  if (!dialog) return null
  switch (dialog.kind) {
    case 'receive':
      return <ReceiveDialog model={model} dialog={dialog} actions={actions} />
    case 'move':
      return <MoveDialog model={model} dialog={dialog} actions={actions} />
    case 'workOrder':
      return <WorkOrderDialog model={model} dialog={dialog} actions={actions} />
    case 'ship':
      return <ShipDialog model={model} dialog={dialog} actions={actions} />
    case 'cancel':
      return <CancelDialog model={model} dialog={dialog} actions={actions} />
    case 'scrap':
      return <ScrapDialog model={model} dialog={dialog} actions={actions} />
    case 'takeBack':
      return <TakeBackDialog model={model} dialog={dialog} actions={actions} />
    case 'sheet':
      return <SheetDialog model={model} dialog={dialog} actions={actions} />
  }
}

function Footer({ held, busy, label, actions }: { held: string | null; busy: boolean; label: string; actions?: RepairActions }) {
  const t = useWords()
  return (
    <>
      <span className="grow" />
      <Button size="sm" onClick={() => actions?.onDialog?.(null)}>
        {t('quality:common.cancel')}
      </Button>
      <Button size="sm" variant="primary" heldReason={held} onClick={() => actions?.onDialogSubmit?.()}>
        {busy ? <Spinner size={12} /> : null} {label}
      </Button>
    </>
  )
}

function ReceiveDialog({ model, dialog, actions }: { model: RepairModel; dialog: Extract<RepairDialog, { kind: 'receive' }>; actions?: RepairActions }) {
  const t = useWords()
  const ids = { ddt: useId(), date: useId(), note: useId() }
  const set = (patch: Partial<typeof dialog>) => actions?.onDialog?.({ ...dialog, ...patch })
  const held = model.dialogBusy ? t('quality:common.working') : null
  return (
    <Modal open onClose={() => actions?.onDialog?.(null)} title={t('repairReceive.title', { number: model.repair.number })} size="md" footer={<Footer held={held} busy={model.dialogBusy} label={t('repairReceive.submit')} actions={actions} />}>
      <div className="fw-q-stack">
        {model.dialogProblem && <Banner tone="danger" title={say(t, model.dialogProblem)} />}
        <p className="fw-q-hint">{t('repairReceive.body')}</p>
        <div className="fw-q-form-two">
          <Field label={t('newRepair.ddt')} hint={t('repairReceive.ddtHint')} htmlFor={ids.ddt}>
            <Input id={ids.ddt} value={dialog.ddtNumber} onChange={(event) => set({ ddtNumber: event.target.value })} />
          </Field>
          <Field label={t('newRepair.ddtDate')} htmlFor={ids.date}>
            <Input id={ids.date} type="date" max={model.today} value={dialog.ddtDate} onChange={(event) => set({ ddtDate: event.target.value })} />
          </Field>
        </div>
        <Field label={t('receive.note')} htmlFor={ids.note}>
          <Textarea id={ids.note} rows={2} value={dialog.note} onChange={(event) => set({ note: event.target.value })} />
        </Field>
      </div>
    </Modal>
  )
}

function MoveDialog({ model, dialog, actions }: { model: RepairModel; dialog: Extract<RepairDialog, { kind: 'move' }>; actions?: RepairActions }) {
  const t = useWords()
  const id = useId()
  const to = MOVE_OF[dialog.action]
  const noteKey = noteKeyOf(model.repair.stage, to)
  const held = model.dialogBusy ? t('quality:common.working') : noteKey && !dialog.note.trim() ? t('move.noteNeeded') : null
  return (
    <Modal
      open
      onClose={() => actions?.onDialog?.(null)}
      title={t(`move.title.${dialog.action}`, { number: model.repair.number })}
      size="md"
      footer={<Footer held={held} busy={model.dialogBusy} label={t(`repair.action.${dialog.action}`)} actions={actions} />}
    >
      <div className="fw-q-stack">
        {model.dialogProblem && <Banner tone="danger" title={say(t, model.dialogProblem)} />}
        <p className="fw-q-hint">{t(`move.body.${dialog.action}`)}</p>
        <Field label={t('move.noteLabel')} required={!!noteKey} hint={noteKey ? t(noteKey) : undefined} htmlFor={id}>
          <Textarea id={id} rows={3} value={dialog.note} onChange={(event) => actions?.onDialog?.({ ...dialog, note: event.target.value })} />
        </Field>
      </div>
    </Modal>
  )
}

function WorkOrderDialog({ model, dialog, actions }: { model: RepairModel; dialog: Extract<RepairDialog, { kind: 'workOrder' }>; actions?: RepairActions }) {
  const t = useWords()
  const options = dialog.options
  const held = model.dialogBusy ? t('quality:common.working') : !options ? t('quality:common.loading') : options.blockers.length > 0 ? t('workOrder.blocked') : dialog.seqs.length === 0 ? t('workOrder.pickSteps') : null
  const toggle = (seq: number, on: boolean) => actions?.onDialog?.({ ...dialog, seqs: on ? [...dialog.seqs, seq].sort((a, b) => a - b) : dialog.seqs.filter((value) => value !== seq) })
  return (
    <Modal open onClose={() => actions?.onDialog?.(null)} title={t('workOrder.title', { number: model.repair.number })} size="lg" footer={<Footer held={held} busy={model.dialogBusy} label={t('workOrder.submit', { count: dialog.seqs.length })} actions={actions} />}>
      <div className="fw-q-stack">
        {model.dialogProblem && <Banner tone="danger" title={say(t, model.dialogProblem)} />}
        {dialog.problem && <Banner tone="danger" title={t(dialog.problem)} />}
        <p className="fw-q-hint">{t('workOrder.body')}</p>
        {!options && !dialog.problem && (
          <p className="fw-q-loading" role="status">
            <Spinner size={12} /> {t('quality:common.loading')}
          </p>
        )}
        {options && (
          <>
            {options.garment.orderNumber && <p className="fw-q-hint">{t('workOrder.soldOn', { number: options.garment.orderNumber, seq: options.garment.lineSeq ?? '—', size: options.garment.size ?? '—' })}</p>}
            {options.revision && <p className="fw-q-hint">{t('workOrder.revision', { revision: options.revision.revision })}</p>}
            {options.blockers.length > 0 && <Banner tone="warning" title={t('workOrder.blockedTitle', { count: options.blockers.length })}>{t('workOrder.blockedBody')}</Banner>}
            {options.garment.problems.length > 0 && <Banner tone="warning" title={t('workOrder.garmentProblems', { count: options.garment.problems.length })} />}
            <fieldset className="fw-q-stack">
              <legend className="fw-q-hint">{t('workOrder.steps')}</legend>
              {options.steps.length === 0 && <p className="fw-q-hint">{t('workOrder.noSteps')}</p>}
              {options.steps.map((step) => (
                <Checkbox
                  key={step.seq}
                  checked={dialog.seqs.includes(step.seq)}
                  disabled={!step.available}
                  onChange={(event) => toggle(step.seq, event.target.checked)}
                  label={`${step.seq} · ${step.code} · ${step.name}${step.available ? '' : ` — ${t('workOrder.notAtSite')}`}`}
                />
              ))}
            </fieldset>
          </>
        )}
      </div>
    </Modal>
  )
}

function ShipDialog({ model, dialog, actions }: { model: RepairModel; dialog: Extract<RepairDialog, { kind: 'ship' }>; actions?: RepairActions }) {
  const t = useWords()
  const id = useId()
  const repair = model.repair
  const live = repair.ddts.find((ddt) => ddt.live) ?? null
  const noteKey = noteKeyOf(repair.stage, 'SHIPPED')
  const unrepairedPpe = repair.safety.required && (repair.stage === 'RECEIVED' || repair.stage === 'ESTIMATED')
  const problems = dialog.useLive ? [] : ddtProblems(dialog.draft)
  const ddtRight = dialog.useLive || model.can.ddtIssue
  const held = model.dialogBusy
    ? t('quality:common.working')
    : !ddtRight
      ? t('held.right.ddtIssue')
      : noteKey && !dialog.note.trim()
        ? t('move.noteNeeded')
        : problems[0]
          ? say(t, problems[0])
          : null
  return (
    <Modal open onClose={() => actions?.onDialog?.(null)} title={t('send.title', { number: repair.number })} size="lg" footer={<Footer held={held} busy={model.dialogBusy} label={t('repair.action.ship')} actions={actions} />}>
      <div className="fw-q-stack">
        {model.dialogProblem && <Banner tone="danger" title={say(t, model.dialogProblem)} />}
        <p className="fw-q-hint">{t('send.body')}</p>
        <Banner tone="info" title={t('send.stays')} />
        {model.repair.hearsOfIt &&
          (model.repair.hearsOfIt.people > 0 ? (
            <>
              <p className="fw-q-hint">{t('send.told', { count: model.repair.hearsOfIt.people, customer: model.repair.party.legalName })}</p>
              <MailNowLine hand="message" quiet />
            </>
          ) : (
            <Banner tone="warning" title={t(model.repair.hearsOfIt.inPortal > 0 ? 'send.nobodyReads' : 'send.nobody', { customer: model.repair.party.legalName })} />
          ))}
        {unrepairedPpe && <Banner tone="warning" title={t('send.unrepairedPpe')} />}
        {live && <Checkbox checked={dialog.useLive} onChange={(event) => actions?.onDialog?.({ ...dialog, useLive: event.target.checked })} label={t('send.useLive', { number: live.number })} />}
        {!dialog.useLive && (
          <>
            <DdtFields draft={dialog.draft} preview={dialog.preview} previewing={dialog.previewing} onDraft={(draft) => actions?.onDialog?.({ ...dialog, draft })} />
            <span className="fw-q-actions">
              <Button size="sm" heldReason={problems[0] ? say(t, problems[0]) : dialog.previewing ? t('quality:common.working') : null} onClick={() => actions?.onShipPreview?.()}>
                {t('send.preview')}
              </Button>
            </span>
          </>
        )}
        <Field label={t('move.noteLabel')} required={!!noteKey} hint={noteKey ? t(noteKey) : t('send.noteHint')} htmlFor={id}>
          <Textarea id={id} rows={2} value={dialog.note} onChange={(event) => actions?.onDialog?.({ ...dialog, note: event.target.value })} />
        </Field>
      </div>
    </Modal>
  )
}

function CancelDialog({ model, dialog, actions }: { model: RepairModel; dialog: Extract<RepairDialog, { kind: 'cancel' }>; actions?: RepairActions }) {
  const t = useWords()
  const id = useId()
  const held = model.dialogBusy ? t('quality:common.working') : !dialog.reason.trim() ? t('cancel.reasonNeeded') : null
  return (
    <Modal open onClose={() => actions?.onDialog?.(null)} title={t('repairCancel.title', { number: model.repair.number })} size="md" footer={<Footer held={held} busy={model.dialogBusy} label={t('repairCancel.submit')} actions={actions} />}>
      <div className="fw-q-stack">
        {model.dialogProblem && <Banner tone="danger" title={say(t, model.dialogProblem)} />}
        <p className="fw-q-hint">{t(model.repair.receivedAt ? 'repairCancel.bodyHere' : 'repairCancel.body')}</p>
        <Field label={t('cancel.reason')} required htmlFor={id}>
          <Textarea id={id} rows={3} value={dialog.reason} onChange={(event) => actions?.onDialog?.({ ...dialog, reason: event.target.value })} />
        </Field>
      </div>
    </Modal>
  )
}

/** The longest text of a sheet (the server's own limit). */
const SHEET_WORDS = 1000

/** The sheet for whoever alters the garment: the points of the fitting as they will stand on it, and what somebody writes for it. */
function SheetDialog({ model, dialog, actions }: { model: RepairModel; dialog: Extract<RepairDialog, { kind: 'sheet' }>; actions?: RepairActions }) {
  const t = useWords()
  const ids = { words: useId(), language: useId() }
  const fitting = model.repair.fitting
  if (!fitting) return null
  const garment = model.repair.garment
  const held = model.dialogBusy ? t('quality:common.working') : dialog.words.length > SHEET_WORDS ? t('sheet.tooLong', { count: SHEET_WORDS }) : fitting.points.length === 0 && !dialog.words.trim() ? t('sheet.needed') : null
  return (
    <Modal open onClose={() => actions?.onDialog?.(null)} title={t('sheet.title')} size="md" footer={<Footer held={held} busy={model.dialogBusy} label={t('sheet.go')} actions={actions} />}>
      <div className="fw-q-stack">
        {model.dialogProblem && <Banner tone="danger" title={say(t, model.dialogProblem)} />}
        <p className="fw-q-hint">{t('sheet.what')}</p>
        <p>
          <strong>{[garment.style ? `${garment.style.code} ${garment.style.name}` : null, garment.colourway?.name, sized(garment.size), garment.serial].filter(Boolean).join(' · ') || model.repair.number}</strong>
        </p>
        {!garment.serial && <Banner tone="warning" title={t('sheet.noSerial', { number: model.repair.number })} />}
        {fitting.points.length > 0 && (
          <div>
            <p className="fw-q-hint">{t('sheet.points')}</p>
            <ul className="fw-q-lines">
              {fitting.points.map((point) => (
                <li key={point.name}>
                  {point.name} <strong>{point.change}</strong>
                  {point.noted ? ` · ${t('sheet.noted')}` : ''}
                </li>
              ))}
            </ul>
          </div>
        )}
        {fitting.notes && (
          <div>
            <p className="fw-q-hint">{t('sheet.notes')}</p>
            <p className="fw-rr-said-lines">{fitting.notes}</p>
            <Button size="sm" onClick={() => actions?.onDialog?.({ ...dialog, words: [dialog.words.trim(), fitting.notes].filter(Boolean).join('\n') })}>
              {t('sheet.take')}
            </Button>
            <p className="fw-q-hint">{t('sheet.untaken')}</p>
          </div>
        )}
        <Field label={t('sheet.words')} hint={t('sheet.wordsHint')} required={fitting.points.length === 0} htmlFor={ids.words}>
          <Textarea id={ids.words} rows={3} value={dialog.words} onChange={(event) => actions?.onDialog?.({ ...dialog, words: event.target.value })} />
        </Field>
        <Field label={t('sheet.language')} htmlFor={ids.language}>
          <Select id={ids.language} value={dialog.language} onChange={(event) => actions?.onDialog?.({ ...dialog, language: event.target.value === 'en' ? 'en' : 'it' })}>
            <option value="it">{t('sheet.it')}</option>
            <option value="en">{t('sheet.en')}</option>
          </Select>
        </Field>
      </div>
    </Modal>
  )
}

/**
 * B-W2b-GF5 (G513; Owner 11-15: A): a protective garment whose safety check after the repair failed is scrapped, never
 * returned unsafe. The repair ends here with what failed and the reason; the customer is told in writing.
 */
function TakeBackDialog({ model, dialog, actions }: { model: RepairModel; dialog: Extract<RepairDialog, { kind: 'takeBack' }>; actions?: RepairActions }) {
  const t = useWords()
  const id = useId()
  const note = model.repair.backNote
  const held = model.dialogBusy ? t('quality:common.working') : dialog.reason.trim().length < 3 ? t('takeBack.reasonNeeded') : null
  return (
    <Modal open onClose={() => actions?.onDialog?.(null)} title={t('takeBack.title', { number: model.repair.number })} size="md" footer={<Footer held={held} busy={model.dialogBusy} label={t('takeBack.submit')} actions={actions} />}>
      <div className="fw-q-stack">
        {model.dialogProblem && <Banner tone="danger" title={say(t, model.dialogProblem)} />}
        {model.repair.shippedAt && (
          <p>
            {t('takeBack.sentOn')} <InstantText value={model.repair.shippedAt} />
          </p>
        )}
        <p className="fw-q-hint">{t('takeBack.body')}</p>
        {note && <p className="fw-q-hint">{t(note.annulled ? 'takeBack.note' : 'takeBack.noteStays', { number: note.number })}</p>}
        <Field label={t('takeBack.reason')} required htmlFor={id}>
          <Textarea id={id} rows={2} maxLength={500} value={dialog.reason} onChange={(event) => actions?.onDialog?.({ ...dialog, reason: event.target.value })} />
        </Field>
      </div>
    </Modal>
  )
}

function ScrapDialog({ model, dialog, actions }: { model: RepairModel; dialog: Extract<RepairDialog, { kind: 'scrap' }>; actions?: RepairActions }) {
  const t = useWords()
  const id = useId()
  const held = model.dialogBusy ? t('quality:common.working') : !dialog.reason.trim() ? t('repairScrap.reasonNeeded') : null
  return (
    <Modal open onClose={() => actions?.onDialog?.(null)} title={t('repairScrap.title', { number: model.repair.number })} size="md" footer={<Footer held={held} busy={model.dialogBusy} label={t('repairScrap.submit')} actions={actions} />}>
      <div className="fw-q-stack">
        {model.dialogProblem && <Banner tone="danger" title={say(t, model.dialogProblem)} />}
        <Banner tone="warning" title={t('repairScrap.never')}>
          {model.repair.safety.failures.length > 0 ? t('repairScrap.failed', { points: model.repair.safety.failures.join(', ') }) : null}
        </Banner>
        <p className="fw-q-hint">{t('repairScrap.body')}</p>
        <Field label={t('repairScrap.reason')} required htmlFor={id}>
          <Textarea id={id} rows={3} value={dialog.reason} onChange={(event) => actions?.onDialog?.({ ...dialog, reason: event.target.value })} />
        </Field>
      </div>
    </Modal>
  )
}
