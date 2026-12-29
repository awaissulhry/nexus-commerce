'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, CircleAlert, RotateCcw, UserCheck, WifiOff } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import type { Department } from '../../../lib/department/model'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import { DockChip } from '../dock/BasketDock'
import { basketNameOf } from '../model'
import { useFloorWindowLabels } from '../parts'
import { allGood, nowHolds, balanced, countsOf, notAllGoodHeld, type CountDraft } from './model'
import { joinTold, type Told } from './tell'
import { useCountReasons } from './use-reasons'
import { CountsBody, type ReasonAsk } from './view/CountsBody'

/**
 * "Not all good": one or more garments of the basket are bad or need a repair. The good ones follow by themselves (their sum is always the
 * basket's), each kind asks its one reason, and one press sends the report: the good ones go on to the next department. Many bad ones wait
 * for the team leader, as on the tablet. The page sends; this window counts.
 *
 * Nothing good in it: the basket goes nowhere, the team leader is told what is wrong (./tell.ts). A basket of ONE garment, the usual one,
 * counts nothing: one tap on what is wrong tells it.
 */
export function NotAllGood({ open, code, size, toMeasure, cameBack, garments, next, busy, problem, onClose, onSend, onTell }: {
  readonly open: boolean
  readonly code: string
  readonly size: string | null
  /** Made to measure: its size is only the one the pattern starts from. */
  readonly toMeasure: boolean
  /** It came back: its count stands already, so the new one goes to the team leader and the basket stays until their yes. */
  readonly cameBack: boolean
  /** How many reached this step. */
  readonly garments: number
  /** Where the good ones go; null: ready to ship. */
  readonly next: Department | null
  readonly busy: boolean
  readonly problem: string | null
  readonly onClose: () => void
  readonly onSend: (counts: ReturnType<typeof countsOf>) => void
  /** Nothing is good: what is wrong, in English and as it was tapped. */
  readonly onTell: (told: Told) => void
}) {
  const t = useT('floor-counts')
  const fw = useFloorWords('floor-counts')
  const labels = useFloorWindowLabels()
  const reasons = useCountReasons(open)
  const [draft, setDraft] = useState<CountDraft>(() => allGood(garments))
  const holds = useRef(garments)
  holds.current = garments
  useEffect(() => {
    if (open) setDraft(allGood(holds.current))
  }, [open])
  // The number changes while somebody counts (another place told its own): three bad never become all good by themselves.
  useEffect(() => setDraft((now) => nowHolds(now, garments)), [garments])

  const held = busy ? t('sending') : ((key) => (key ? t(`held.${key}`) : null))(notAllGoodHeld(draft))
  const asks: ReasonAsk[] = [
    ...(draft.bad > 0 ? [{ id: 'whyBad' as const, tiles: reasons.tiles('SCRAP'), value: draft.badReason }] : []),
    ...(draft.repair > 0 ? [{ id: 'whyRepair' as const, tiles: reasons.tiles('REWORK'), value: draft.repairReason }] : []),
  ]
  const one = garments === 1
  const noReasons = (one ? reasons.tiles('REWORK').length + reasons.tiles('SCRAP').length === 0 : asks.some((ask) => ask.tiles.length === 0)) && reasons.state !== 'loading'
  /** Each kind with its reason, and its number where there are several: a basket of three torn and two to repair says both. */
  const wordsOf = (kinds: readonly { readonly list: 'REWORK' | 'SCRAP'; readonly reason: string | null; readonly count: number | null }[]): Told | null => {
    const parts = kinds.flatMap(({ list, reason, count }) => {
      const tile = reasons.tiles(list).find((entry) => entry.id === reason)
      return tile ? [{ count, inEnglish: `${t(list === 'REWORK' ? 'one.office.repair' : 'one.office.bad')}: ${reasons.inEnglish(list, tile.id) ?? tile.label}`, asTapped: tile.label }] : []
    })
    return parts.length > 0 ? joinTold(parts) : null
  }
  const tell = (told: Told | null) => (told ? onTell(told) : undefined)
  const none = draft.good === 0 && !one
  const counted = () =>
    wordsOf([...(draft.bad > 0 ? [{ list: 'SCRAP' as const, reason: draft.badReason, count: draft.bad }] : []), ...(draft.repair > 0 ? [{ list: 'REWORK' as const, reason: draft.repairReason, count: draft.repair }] : [])])
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t(one ? 'one.title' : 'title')}
      size="md"
      sheet
      className="fw-floor-dialog"
      labels={labels}
      footer={
        one ? undefined : (
          <FloorButton size="lg" variant={none || cameBack ? 'primary' : 'success'} block icon={none || cameBack ? <UserCheck /> : <Check />} heldReason={held} onClick={() => (none ? tell(counted()) : onSend(countsOf(draft)))}>
            {none ? t('sendNone') : cameBack ? t('sendBack') : t('send', { count: draft.good })}
            {none || cameBack ? null : <DockChip dept={next} ready={t('ready')} />}
          </FloorButton>
        )
      }
    >
      <div className="fw-floor-dialog-body">
        <p className="fw-cnt-sub">{[basketNameOf(code), toMeasure ? t('toMeasure') : size ? t('size', { size }) : null, t('pieces', { count: garments })].filter(Boolean).join(' · ')}</p>
        {one ? (
          <>
            <p className="fw-floor-dialog-line">{t('one.stays')}</p>
            {(['REWORK', 'SCRAP'] as const).map((list) =>
              reasons.tiles(list).length > 0 ? (
                <section key={list} className="fw-floor-section" aria-labelledby={`fw-cnt-one-${list}`}>
                  <h3 id={`fw-cnt-one-${list}`} className="fw-floor-subtitle">
                    {fw(list === 'REWORK' ? 'one.repair' : 'one.bad')}
                  </h3>
                  <div className="fw-cnt-why">
                    {reasons.tiles(list).map((tile) => (
                      <FloorButton key={tile.id} size="md" variant="secondary" icon={tile.icon} heldReason={busy ? t('sending') : null} onClick={() => tell(wordsOf([{ list, reason: tile.id, count: null }]))}>
                        {tile.label}
                      </FloorButton>
                    ))}
                  </div>
                </section>
              ) : null,
            )}
          </>
        ) : (
          <>
            {cameBack ? (
              <TaskLine tone="info" icon={<RotateCcw />}>
                {t('cameBack')}
              </TaskLine>
            ) : null}
            <CountsBody
              draft={draft}
              fixed={['good']}
              most={garments}
              notes={{ good: cameBack ? t('note.stays') : next ? t('note.goes', { dept: next.shortName }) : t('note.ready'), bad: t('note.bad'), repair: t('note.repair') }}
              asks={asks}
              onStep={(row, by) => row !== 'good' && setDraft((now) => balanced(now, row, by, garments))}
              onReason={(ask, reason) => setDraft((now) => (ask === 'whyBad' ? { ...now, badReason: reason } : { ...now, repairReason: reason }))}
            />
          </>
        )}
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
      </div>
    </Modal>
  )
}
