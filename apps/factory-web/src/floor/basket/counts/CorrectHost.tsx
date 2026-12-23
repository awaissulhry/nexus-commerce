'use client'

import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, CircleAlert, History, Hourglass, MessageCircleQuestion, Pencil, SearchCheck, Send, Tags } from 'lucide-react'
import { FloorButton, FloorList, FloorListRow, useConfirmFeedback } from '@nexus/ui/floor'
import type { ReasonTile } from '@nexus/ui/floor/ReasonGrid/index'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { useFloor } from '../../FloorApp'
import { floorTime } from '../../format'
import { FloorState } from '../../frame/view/FloorState'
import { useFloorFormatLocale } from '../../use-floor-locale'
import { fetchMine } from '../../tasks/scans/api'
import { CORRECTION_REASONS, totalOfTarget, type CorrectionReason, type CorrectionTarget } from '../../tasks/scans/model'
import { queuedView } from '../../tasks/shared/queued'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import { basketNameOf } from '../model'
import { useFloorWindowLabels } from '../parts'
import { correctDoor } from './correct-door'
import { CorrectionSent } from './CorrectionSent'
import { correctHeld, correctPayload, counted, draftOf, partsOf, type CountDraft } from './model'
import { useCountReasons } from './use-reasons'
import { CountsBody, type ReasonAsk } from './view/CountsBody'

/**
 * "Correct the count": the person's own reports of today; one of them gets its right numbers and why, and goes to the team leader, who says
 * yes or no. The old report stands until then and stays in the history. Opened by the Undo bar after a Done (that report at once) and by
 * "Done today" on the home (the list). Mounted once by the floor app. The ask goes through the phone's queue.
 */
type Step =
  | { readonly kind: 'closed' }
  | { readonly kind: 'loading'; readonly scanId: string | null }
  | { readonly kind: 'list'; readonly rows: readonly CorrectionTarget[] }
  | { readonly kind: 'one'; readonly target: CorrectionTarget; readonly rows: readonly CorrectionTarget[]; readonly draft: CountDraft; readonly why: CorrectionReason | null; readonly busy: boolean }
  | { readonly kind: 'sent'; readonly clientEventId: string }
  | { readonly kind: 'problem'; readonly offline: boolean }

const WHY_ICON: Readonly<Record<CorrectionReason, ReasonTile['icon']>> = { count: <History />, reason: <Tags />, found: <SearchCheck />, other: <MessageCircleQuestion /> }

export function CorrectHost() {
  const { api, me, online, queue, queueSnapshot, sessionEnded } = useFloor()
  const t = useT('floor-counts')
  const td = useT('floor-data')
  const labels = useFloorWindowLabels()
  const locale = useFloorFormatLocale()
  const feedback = useConfirmFeedback()
  const [step, setStep] = useState<Step>({ kind: 'closed' })
  const reasons = useCountReasons(step.kind === 'one')
  const person = me?.worker.id ?? null

  const openOne = (target: CorrectionTarget, rows: readonly CorrectionTarget[]): Step => ({ kind: 'one', target, rows, draft: draftOf(target), why: null, busy: false })
  const load = useCallback(
    async (scanId: string | null) => {
      setStep({ kind: 'loading', scanId })
      if (!navigator.onLine) return setStep({ kind: 'problem', offline: true })
      const answer = await fetchMine(api)
      if (!answer.ok) {
        if (answer.problem.kind === 'signedOut') {
          setStep({ kind: 'closed' })
          return void sessionEnded()
        }
        return setStep({ kind: 'problem', offline: answer.problem.kind === 'offline' })
      }
      const rows = answer.value.targets
      const target = scanId ? rows.find((row) => row.scanId === scanId && !row.pending) : undefined
      setStep(target ? openOne(target, rows) : { kind: 'list', rows })
    },
    [api, sessionEnded],
  )
  useEffect(() => correctDoor.stand(({ scanId }) => void load(scanId)), [load])
  // Another person on the device: nothing of the one before stays open.
  useEffect(() => setStep({ kind: 'closed' }), [person])

  const close = () => setStep({ kind: 'closed' })
  const send = async () => {
    if (step.kind !== 'one' || step.busy || step.why === null || correctHeld(step.target, step.draft, step.why)) return
    setStep({ ...step, busy: true })
    try {
      const item = await queue.enqueue('production.scan.ask', correctPayload(step.target, step.draft, t(`why.${step.why}`)))
      feedback('success')
      setStep({ kind: 'sent', clientEventId: item.clientEventId })
    } catch {
      feedback('error')
      setStep({ kind: 'problem', offline: false })
    }
  }

  let body = null
  let footer
  let title = t('correct.list')
  switch (step.kind) {
    case 'closed':
      break
    case 'loading':
      body = <FloorState tone="info" icon={<Hourglass />} title={t('correct.loading')} busy />
      break
    case 'problem':
      body = (
        <FloorState tone="warning" icon={<CircleAlert />} title={t(step.offline ? 'correct.offline' : 'correct.failed')} alert>
          <FloorButton size="lg" variant="secondary" onClick={() => void load(null)}>
            {t('correct.again')}
          </FloorButton>
        </FloorState>
      )
      break
    case 'sent': {
      title = t('correct.title')
      body = <CorrectionSent view={queuedView(queueSnapshot, step.clientEventId)} online={online} />
      break
    }
    case 'list':
      body =
        step.rows.length === 0 ? (
          <FloorState tone="info" icon={<History />} title={t('correct.empty')} />
        ) : (
          <FloorList label={t('correct.list')}>
            {step.rows.map((row) => (
              <FloorListRow
                key={row.key}
                icon={row.pending ? <Hourglass /> : <Pencil />}
                title={basketNameOf(row.bundleCode)}
                meta={partsOf([row.operation.name, t('correct.good', { count: row.good }), floorTime(row.at, { locale }), ...(row.pending ? [t('correct.pending')] : row.saidNo ? [t('correct.saidNo'), row.saidNo.reason ? td(`CORRECTION_REFUSAL.${row.saidNo.reason}`) : null, row.saidNo.words] : [])])}
                tone={row.saidNo && !row.pending ? 'warning' : 'neutral'}
                onPress={row.pending ? undefined : () => setStep(openOne(row, step.rows))}
              />
            ))}
          </FloorList>
        )
      break
    case 'one': {
      const { target, draft } = step
      const most = totalOfTarget(target)
      const heldKey = correctHeld(target, draft, step.why)
      const held = step.busy ? t('sending') : heldKey ? t(`held.${heldKey}`) : null
      const badChanged = draft.bad > 0 && (draft.bad !== draftOf(target).bad || draft.badReason === null)
      const repairChanged = draft.repair > 0 && (draft.repair !== draftOf(target).repair || draft.repairReason === null)
      const asks: ReasonAsk[] = [
        ...(badChanged ? [{ id: 'whyBad' as const, tiles: reasons.tiles('SCRAP'), value: draft.badReason }] : []),
        ...(repairChanged ? [{ id: 'whyRepair' as const, tiles: reasons.tiles('REWORK'), value: draft.repairReason }] : []),
        { id: 'why', tiles: CORRECTION_REASONS.map((code): ReasonTile => ({ id: code, label: t(`why.${code}`), icon: WHY_ICON[code], tone: 'neutral' })), value: step.why },
      ]
      const was = draftOf(target)
      title = t('correct.title')
      body = (
        <>
          <p className="fw-cnt-sub">{partsOf([basketNameOf(target.bundleCode), target.operation.name, t('correct.good', { count: target.good })])}</p>
          <CountsBody
            draft={draft}
            most={most}
            notes={{ good: t('note.sent', { count: was.good }), bad: t('note.sent', { count: was.bad }), repair: t('note.sent', { count: was.repair }) }}
            asks={asks}
            onStep={(row, by) => setStep({ ...step, draft: counted(draft, row, by, most) })}
            onReason={(ask, code) =>
              setStep(ask === 'why' ? { ...step, why: code as CorrectionReason } : { ...step, draft: ask === 'whyBad' ? { ...draft, badReason: code } : { ...draft, repairReason: code } })
            }
          />
          {!online ? (
            <TaskLine tone="warning" icon={<CircleAlert />}>
              {t('correct.kept')}
            </TaskLine>
          ) : null}
          <p className="fw-cnt-sub">{t('correct.leader')}</p>
        </>
      )
      footer = (
        <>
          {step.rows.length > 1 ? (
            <FloorButton size="lg" variant="secondary" icon={<ChevronLeft />} onClick={() => setStep({ kind: 'list', rows: step.rows })}>
              {t('correct.other')}
            </FloorButton>
          ) : null}
          <FloorButton size="lg" variant="primary" icon={<Send />} heldReason={held} onClick={() => void send()}>
            {t('correct.send')}
          </FloorButton>
        </>
      )
      break
    }
  }
  return (
    <Modal open={step.kind !== 'closed'} onClose={close} title={title} size="md" sheet className="fw-floor-dialog" labels={labels} footer={footer}>
      <div className="fw-floor-stack">{body}</div>
    </Modal>
  )
}
