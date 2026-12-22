'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { AlertTriangle, Check, Eye, Hourglass, Image as ImageIcon, Lock, PauseCircle, PlayCircle, Wrench, type LucideIcon } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { SelectableCard } from '@nexus/ui/components/SelectableCard/index'
import { Button, FilterChip, Input, Spinner } from '@nexus/ui/primitives'
import { REPAIR_FOUND, REPAIR_LIMITS } from '@nexus/factory-domain/plant/repairs/rules'
import { FileDropzone, Modal, Textarea } from '../../../../lib/i18n/ds-parts'
import { useDsLabels } from '../../../../lib/i18n/ds-labels'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { labelOf } from '../../_shared/model'
import { StepUpDialog } from '../../_shared/parts'
import { machineName, minutesFrom, NS } from '../model'
import type { Bad, MachineChoice, OnRepairs, RepairDialog, RepairsModel } from './model'

/** The windows of Repairs: each asks only what the server cannot know. */
export function RepairDialogs({ model, onAction }: { readonly model: RepairsModel; readonly onAction: OnRepairs }) {
  const { dialog } = model
  return (
    <>
      {dialog?.kind === 'works' ? <Works dialog={dialog} model={model} onAction={onAction} /> : null}
      {dialog?.kind === 'wait' ? <Wait dialog={dialog} model={model} onAction={onAction} /> : null}
      {dialog?.kind === 'which' ? <Which dialog={dialog} model={model} onAction={onAction} /> : null}
      {dialog?.kind === 'report' ? <Report dialog={dialog} model={model} onAction={onAction} /> : null}
      {dialog?.kind === 'photos' ? <Photos dialog={dialog} model={model} onAction={onAction} /> : null}
      <StepUpDialog state={model.stepUp} onSubmit={(code) => onAction({ type: 'code', code })} onCancel={() => onAction({ type: 'codeClose' })} />
    </>
  )
}

type Of<Kind extends RepairDialog['kind']> = { readonly dialog: Extract<RepairDialog, { readonly kind: Kind }>; readonly model: RepairsModel; readonly onAction: OnRepairs }

function Window({ title, sub, foot, send, icon, held = null, model, onAction, children }: { readonly title: string; readonly sub?: string; readonly foot?: string | null; readonly send?: ReactNode; readonly icon?: LucideIcon; /** Why the press waits (a word of this page), or null: it goes. */ readonly held?: string | null; readonly model: RepairsModel; readonly onAction: OnRepairs; readonly children: ReactNode }) {
  const t = useT(NS)
  const press = () => {
    if (!held && !model.dialogBusy) onAction({ type: 'send' })
  }
  return (
    <Modal
      open
      onClose={() => onAction({ type: 'close' })}
      icon={icon}
      title={title}
      subtitle={sub}
      size="md"
      footer={
        <>
          {foot ? <span className="fw-repair-foot">{foot}</span> : null}
          <Button onClick={() => onAction({ type: 'close' })}>{t('cancel')}</Button>
          {send ? (
            <Button variant="primary" heldReason={model.dialogBusy ? t('held.busy') : held ? t(held) : undefined} onClick={press}>
              {send}
            </Button>
          ) : null}
        </>
      }
    >
      <form
        className="fw-repair-form"
        onSubmit={(event) => {
          event.preventDefault()
          press()
        }}
      >
        {model.dialogProblem ? <Banner tone="danger" title={t(model.dialogProblem)} /> : null}
        {children}
      </form>
    </Modal>
  )
}

function Works({ dialog, model, onAction }: Of<'works'>) {
  const t = useT(NS)
  const ds = useDsLabels()
  const { repair } = dialog
  const change = (patch: Partial<typeof dialog>) => onAction({ type: 'dialog', dialog: { ...dialog, ...patch } })
  const minutes = repair.state === 'GOING' && model.all ? minutesFrom(repair.since, model.all.asOf) : null
  const ready = !repair.notSafe || dialog.checked.trim().length >= REPAIR_LIMITS.checkedMin
  return (
    <Window
      title={t('works.title', { machine: machineName(repair) })}
      sub={t('works.told')}
      foot={minutes ? t('works.time', { minutes }) : null}
      icon={Wrench}
      held={ready ? null : 'held.checked'}
      send={
        <>
          {repair.notSafe ? <Lock size={14} aria-hidden /> : <Check size={14} aria-hidden />} {t(repair.notSafe ? 'works.sign' : 'works.send')}
        </>
      }
      model={model}
      onAction={onAction}
    >
      <div className="fw-repair-cards" role="radiogroup" aria-label={t('works.found')}>
        {REPAIR_FOUND.map((found) => (
          <SelectableCard labels={ds.selectableCard} key={found} role="radio" selected={dialog.found === found} onSelect={() => change({ found })} title={t(`works.${found}`)} aside={found === 'REPAIRED' ? <Check size={16} aria-hidden /> : <Eye size={16} aria-hidden />}>
            <span className="fw-repair-hint">{t(`works.${found}Sub`)}</span>
          </SelectableCard>
        ))}
      </div>
      {repair.notSafe ? (
        <Field label={t('works.checked')} hint={t('works.checkedWhy')} required>
          <Textarea honourRows value={dialog.checked} rows={2} maxLength={REPAIR_LIMITS.checked} data-autofocus onChange={(event) => change({ checked: event.target.value })} />
        </Field>
      ) : null}
      <Field label={t('works.done')}>
        <Input value={dialog.done} maxLength={REPAIR_LIMITS.done} onChange={(event) => change({ done: event.target.value })} />
      </Field>
    </Window>
  )
}

function Wait({ dialog, model, onAction }: Of<'wait'>) {
  const t = useT(NS)
  return (
    <Window title={t('wait.title', { machine: machineName(dialog.repair) })} sub={t('wait.sub')} icon={Hourglass} held={dialog.part.trim() ? null : 'held.part'} send={t('wait.send')} model={model} onAction={onAction}>
      <Field label={t('wait.part')} required>
        <Input value={dialog.part} maxLength={REPAIR_LIMITS.part} data-autofocus onChange={(event) => onAction({ type: 'dialog', dialog: { ...dialog, part: event.target.value } })} />
      </Field>
    </Window>
  )
}

/** A machine by its number or its place: what is typed is asked of the server, one press picks. */
function MachinePick({ query, found, machineId, onAction, onPick }: { readonly query: string; readonly found: readonly MachineChoice[] | null; readonly machineId: string | null; readonly onAction: OnRepairs; readonly onPick: (machine: MachineChoice) => void }) {
  const t = useT(NS)
  const locale = useLocale()
  const latest = useRef(onAction)
  latest.current = onAction
  useEffect(() => {
    const timer = setTimeout(() => latest.current({ type: 'find', query }), 250)
    return () => clearTimeout(timer)
  }, [query])
  return (
    <div className="fw-repair-pick">
      {found === null ? <Spinner size={14} /> : null}
      {found?.length === 0 ? <span className="fw-repair-hint">{t('report.none')}</span> : null}
      {(found ?? []).slice(0, 8).map((machine) => (
        <FilterChip key={machine.id} size="md" pressed={machine.id === machineId} onClick={() => onPick(machine)}>
          {[machine.assetNumber, labelOf(machine.class, locale), machine.station?.name].filter(Boolean).join(' · ')}
        </FilterChip>
      ))}
    </div>
  )
}

function Which({ dialog, model, onAction }: Of<'which'>) {
  const t = useT(NS)
  return (
    <Window title={t('which.title')} sub={t('which.sub')} icon={Wrench} held={dialog.machineId ? null : 'held.machine'} send={t('which.send')} model={model} onAction={onAction}>
      <Field label={t('report.find')}>
        <Input type="search" value={dialog.query} data-autofocus onChange={(event) => onAction({ type: 'dialog', dialog: { ...dialog, query: event.target.value } })} />
      </Field>
      <MachinePick query={dialog.query} found={dialog.found} machineId={dialog.machineId} onAction={onAction} onPick={(machine) => onAction({ type: 'dialog', dialog: { ...dialog, machineId: machine.id } })} />
    </Window>
  )
}

const BAD: readonly { readonly id: Bad; readonly key: string; readonly icon: LucideIcon }[] = [
  { id: 'RUNS', key: 'runs', icon: PlayCircle },
  { id: 'STANDS', key: 'stands', icon: PauseCircle },
  { id: 'UNSAFE', key: 'unsafe', icon: Lock },
]

function Report({ dialog, model, onAction }: Of<'report'>) {
  const t = useT(NS)
  const ds = useDsLabels()
  const locale = useLocale()
  const change = (patch: Partial<typeof dialog>) => onAction({ type: 'dialog', dialog: { ...dialog, ...patch } })
  const symptom = dialog.symptoms?.find((one) => one.id === dialog.symptomId) ?? null
  const words = dialog.words.trim()
  const ready = dialog.machine !== null && (symptom ? !symptom.needsDetail || words !== '' : words !== '')
  const bad: Bad = symptom?.unsafe ? 'UNSAFE' : dialog.bad
  return (
    <Window
      title={t('report.title')}
      icon={AlertTriangle}
      held={!dialog.machine ? 'held.machine' : ready ? null : 'held.wrong'}
      send={
        <>
          <AlertTriangle size={14} aria-hidden /> {t('report.send')}
        </>
      }
      model={model}
      onAction={onAction}
    >
      <Field label={t('report.machine')} required>
        <Input type="search" value={dialog.query} placeholder={t('report.find')} data-autofocus onChange={(event) => change({ query: event.target.value })} />
      </Field>
      <MachinePick query={dialog.query} found={dialog.found} machineId={dialog.machine?.id ?? null} onAction={onAction} onPick={(machine) => change({ machine, symptoms: machine.class.id === dialog.machine?.class.id ? dialog.symptoms : null, symptomId: null })} />
      {dialog.machine ? (
        <>
          <div className="fw-repair-pick" role="group" aria-label={t('report.wrong')}>
            <span className="fw-repair-label">{t('report.wrong')}</span>
            {dialog.symptoms === null ? <Spinner size={14} /> : null}
            {(dialog.symptoms ?? []).map((one) => (
              <FilterChip key={one.id} size="md" pressed={one.id === dialog.symptomId} onClick={() => change({ symptomId: one.id === dialog.symptomId ? null : one.id })}>
                {labelOf(one, locale)}
              </FilterChip>
            ))}
          </div>
          <Field label={t('report.words')} hint={ready ? undefined : t('report.wordsNeeded')}>
            <Textarea honourRows value={dialog.words} rows={2} maxLength={2000} onChange={(event) => change({ words: event.target.value })} />
          </Field>
          <div className="fw-repair-cards" role="radiogroup" aria-label={t('report.how')}>
            {BAD.map(({ id, key, icon: Icon }) => (
              <SelectableCard labels={ds.selectableCard} key={id} role="radio" selected={bad === id} heldReason={symptom?.unsafe === true && id !== 'UNSAFE' ? t('report.unsafeSub') : undefined} onSelect={() => change({ bad: id })} title={t(`report.${key}`)} aside={<Icon size={16} aria-hidden />}>
                <span className="fw-repair-hint">{t(`report.${key}Sub`)}</span>
              </SelectableCard>
            ))}
          </div>
          <Field label={t('report.photo')}>
            {dialog.photo ? (
              <span className="fw-repair-row-acts" data-file>
                {dialog.photo.name}
                <Button size="sm" onClick={() => change({ photo: null })}>
                  {t('file.remove')}
                </Button>
              </span>
            ) : (
              <FileDropzone accept=".jpg,.jpeg,.png,.webp" onFiles={(files) => change({ photo: files[0] ?? null })} />
            )}
          </Field>
        </>
      ) : null}
    </Window>
  )
}

function Photos({ dialog, model, onAction }: Of<'photos'>) {
  const t = useT(NS)
  return (
    <Window icon={ImageIcon} title={machineName(dialog.repair)} model={model} onAction={onAction}>
      {dialog.addresses === null ? <Spinner size={16} /> : null}
      <div className="fw-repair-photos">
        {(dialog.addresses ?? []).map((address) => (
          // The address is a short-lived one of the file store: Next's image service could not read it again.
          // eslint-disable-next-line @next/next/no-img-element
          <img key={address} src={address} alt={t('row.photo')} />
        ))}
      </div>
    </Window>
  )
}
