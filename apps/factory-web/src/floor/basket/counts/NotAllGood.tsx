'use client'

import { useEffect, useState } from 'react'
import { Check, CircleAlert, WifiOff } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import type { Department } from '../../../lib/department/model'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import { DockChip } from '../dock/BasketDock'
import { basketNameOf } from '../model'
import { useFloorWindowLabels } from '../parts'
import { allGood, balanced, countsOf, notAllGoodHeld, type CountDraft } from './model'
import { useCountReasons } from './use-reasons'
import { CountsBody, type ReasonAsk } from './view/CountsBody'

/**
 * "Not all good": one or more garments of the basket are bad or need a repair. The good ones follow by themselves (their sum is always the
 * basket's), each kind asks its one reason, and one press sends the report: the good ones go on to the next department. Many bad ones wait
 * for the team leader, as on the tablet. The page sends; this window counts.
 */
export function NotAllGood({ open, code, size, garments, next, busy, problem, onClose, onSend }: {
  readonly open: boolean
  readonly code: string
  readonly size: string | null
  /** How many reached this step. */
  readonly garments: number
  /** Where the good ones go; null: ready to ship. */
  readonly next: Department | null
  readonly busy: boolean
  readonly problem: string | null
  readonly onClose: () => void
  readonly onSend: (counts: ReturnType<typeof countsOf>) => void
}) {
  const t = useT('floor-counts')
  const labels = useFloorWindowLabels()
  const reasons = useCountReasons(open)
  const [draft, setDraft] = useState<CountDraft>(() => allGood(garments))
  useEffect(() => {
    if (open) setDraft(allGood(garments))
  }, [open, garments])

  const held = busy ? t('sending') : ((key) => (key ? t(`held.${key}`) : null))(notAllGoodHeld(draft))
  const asks: ReasonAsk[] = [
    ...(draft.bad > 0 ? [{ id: 'whyBad' as const, tiles: reasons.tiles('SCRAP'), value: draft.badReason }] : []),
    ...(draft.repair > 0 ? [{ id: 'whyRepair' as const, tiles: reasons.tiles('REWORK'), value: draft.repairReason }] : []),
  ]
  const noReasons = asks.some((ask) => ask.tiles.length === 0) && reasons.state !== 'loading'
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('title')}
      size="md"
      sheet
      className="fw-floor-dialog"
      labels={labels}
      footer={
        <FloorButton size="lg" variant="success" block icon={<Check />} heldReason={held} onClick={() => onSend(countsOf(draft))}>
          {draft.good === 0 ? t('sendNone') : t('send', { count: draft.good })}
          {draft.good === 0 ? null : <DockChip dept={next} ready={t('ready')} />}
        </FloorButton>
      }
    >
      <p className="fw-cnt-sub">{[basketNameOf(code), size ? t('size', { size }) : null, t('pieces', { count: garments })].filter(Boolean).join(' · ')}</p>
      <CountsBody
        draft={draft}
        fixed={['good']}
        most={garments}
        notes={{ good: next ? t('note.goes', { dept: next.shortName }) : t('note.ready'), bad: t('note.bad'), repair: t('note.repair') }}
        asks={asks}
        onStep={(row, by) => row !== 'good' && setDraft((now) => balanced(now, row, by, garments))}
        onReason={(ask, reason) => setDraft((now) => (ask === 'whyBad' ? { ...now, badReason: reason } : { ...now, repairReason: reason }))}
      />
      {noReasons ? (
        <TaskLine tone="warning" icon={<WifiOff />}>
          {t('noReasons')}
        </TaskLine>
      ) : null}
      {problem ? (
        <TaskLine tone="danger" icon={<CircleAlert />} alert>
          {problem}
        </TaskLine>
      ) : null}
    </Modal>
  )
}
