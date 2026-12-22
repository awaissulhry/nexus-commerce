'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { useT } from '../../../lib/i18n/provider'
import { setFirst, tellLate, type BasketTeam } from '../../basket/api'
import type { SeenItem } from '../../basket/home/seen'
import { basketNameOf } from '../../basket/model'
import { BASKET_NS } from '../../basket/parts'
import { problemWordsOf } from '../../basket/refusal'
import { undoStore } from '../../basket/undo/store'
import { useFloor } from '../../FloorApp'
import { floorIntlOf } from '../../format'
import type { TaskProblem } from '../../tasks/shared/task-api'
import type { GiveFrom } from '../GiveWindow'
import type { LeaderHomeAction } from '../view/LeaderHomeView'
import { answerSeenItem, answersOf, awayWhy, DAY_NS, forTomorrowOf, freeNow, fromNames, halfDoneOf, keptBaskets, lateCardsOf, lateChoicesOf, refusedShare, rowsOf, SHARE_KIND, shareRowsOf, waitingShares, waitsForOffice, type LateChoice, type LateReason, type ShareFrom } from './model'
import { ShareWindow } from './ShareWindow'
import type { DayModel } from './view/DayPart'
import { LateDayWindow } from './view/LateDayWindow'

/**
 * The team leader's day for the leader's home: what the first screen shows (`model`), its acts (`act`: true when it was one of them) and their
 * windows. Sharing out, "Do it first" and "Will be late" are online first and wait on this phone with no network: the words then say that
 * they are not sent. Seen of the office's answer stays on this phone, as every "Seen" of the floor.
 */
interface LateDraft {
  readonly bundleId: string
  readonly code: string
  readonly choices: readonly LateChoice[]
  readonly days: LateChoice['days']
  readonly reason: LateReason | null
  readonly said: string | null
}

/** A short line stands this long. */
const SAID_MS = 5_000

export interface LeaderDayHost {
  readonly model: (canHandover: boolean) => DayModel | null
  readonly act: (action: LeaderHomeAction) => boolean
  /** The act "goes home" of a person's window: null when none of their baskets can be offered. */
  readonly passOn: (key: string, close: () => void) => (() => void) | null
  readonly windows: ReactNode
}

export function useLeaderDay({ team, readAt, seen, mark, onChanged, onGive }: { readonly team: BasketTeam | null; readonly readAt: number; readonly seen: readonly string[]; readonly mark: (item: SeenItem) => void; readonly onChanged: () => void; readonly onGive: (from: GiveFrom) => void }): LeaderDayHost {
  const { me, api, queue, queueSnapshot, online, sessionEnded, floorLocale: locale } = useFloor()
  const t = useT(DAY_NS)
  const tb = useT(BASKET_NS)
  const feedback = useConfirmFeedback()
  const [share, setShare] = useState<ShareFrom | null>(null)
  const [late, setLate] = useState<LateDraft | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [said, setSaid] = useState<DayModel['said']>(null)
  const [dropped, setDropped] = useState<readonly string[]>([])
  const kept = useMemo(() => keptBaskets(queueSnapshot.items), [queueSnapshot.items])
  const meKey = me?.worker.id ?? null

  useEffect(() => {
    if (!said || said.tone === 'danger') return
    const timer = window.setTimeout(() => setSaid(null), SAID_MS)
    return () => window.clearTimeout(timer)
  }, [said])

  const problem = (one: TaskProblem): string | null => {
    if (one.kind === 'signedOut') {
      void sessionEnded()
      return null
    }
    feedback('error')
    return problemWordsOf(one, tb)
  }

  const first = async (bundleId: string, on: boolean) => {
    const row = team ? rowsOf(team).find((one) => one.bundleId === bundleId) : undefined
    if (busy || !row) return
    setBusy(bundleId)
    setSaid(null)
    const sent = await setFirst(api, queue, online, [bundleId], on).catch(() => null)
    setBusy(null)
    if (!sent) {
      feedback('error')
      return setSaid({ words: tb('dock.failed'), tone: 'danger' })
    }
    if (sent.kept) {
      feedback('success')
      return setSaid({ words: t('firstKept', { code: basketNameOf(row.code) }), tone: 'success' })
    }
    if (!sent.answer.ok) {
      const words = problem(sent.answer.problem)
      return words ? setSaid({ words, tone: 'danger' }) : undefined
    }
    feedback('success')
    onChanged()
  }

  const sendLate = async () => {
    if (!late || late.reason === null || busy) return
    setBusy(late.bundleId)
    const asked = online
    const sent = await tellLate(api, queue, online, [late.bundleId], late.days, late.reason).catch(() => null)
    setBusy(null)
    if (!sent) {
      feedback('error')
      return setLate({ ...late, said: tb('dock.failed') })
    }
    if (!sent.kept && !sent.answer.ok) {
      const words = problem(sent.answer.problem)
      return setLate(words ? { ...late, said: words } : null)
    }
    feedback('success')
    setLate(null)
    if (meKey) undoStore.put(meKey, { kind: 'told', what: 'late', code: late.code, toldId: sent.kept || !sent.answer.ok ? null : (sent.answer.value.warnings[0]?.id ?? null), ...(sent.kept ? { kept: { clientEventId: sent.kept.clientEventId, mayBeThere: asked } } : {}) })
    onChanged()
  }

  const canGive = me?.permissions.includes('production.dispatch.manage') ?? false

  const model = (canHandover: boolean): DayModel | null => {
    const day = team?.day
    if (!me || !team || !day) return null
    const away = shareRowsOf(team, { kind: 'away' }, kept)
    const refused = refusedShare(queueSnapshot.items, meKey)
    const own = team.people.find((person) => person.key === meKey)?.name
    return {
      day,
      name: own?.trim().split(/\s+/)[0] ?? null,
      shares: canGive ? waitingShares(team, kept) : 0,
      away: away.length > 0 ? { names: fromNames(team, away), count: away.length, why: awayWhy(team, away) } : null,
      keptCount: queueSnapshot.items.filter((item) => item.kind === SHARE_KIND && item.state === 'waiting' && item.workerId === meKey).length === 0 ? 0 : kept.size,
      refused: refused && !dropped.includes(refused.id) ? refused : null,
      answers: answersOf(team, seen),
      told: waitsForOffice(team),
      late: lateCardsOf(team),
      free: freeNow(team, meKey, day.waits),
      half: halfDoneOf(team),
      tomorrow: forTomorrowOf(team),
      problems: team.numbers.problem,
      total: rowsOf(team).length,
      canGive,
      canHandover,
      handedOver: team.handovers?.mine ?? null,
      read: team.handovers?.readAt ?? null,
      online,
      busy,
      said,
      readAt,
      locale,
    }
  }

  const act = (action: LeaderHomeAction): boolean => {
    switch (action.type) {
      case 'share':
        setShare({ kind: 'waiting' })
        return true
      case 'shareAway':
        setShare({ kind: 'away' })
        return true
      case 'dropRefused':
        setDropped((now) => [...now, action.id])
        void queue.discard(action.id).catch(() => undefined)
        return true
      case 'answerSeen':
        mark(answerSeenItem(action.answer))
        return true
      case 'first':
        void first(action.bundleId, action.on)
        return true
      case 'tellLate': {
        const row = team ? rowsOf(team).find((one) => one.bundleId === action.bundleId) : undefined
        if (!row || !team?.day) return true
        const choices = lateChoicesOf(row.due, team.day.today)
        setSaid(null)
        setLate({ bundleId: row.bundleId, code: row.code, choices, days: choices[0]!.days, reason: null, said: null })
        return true
      }
      case 'giveBasket': {
        const row = team ? rowsOf(team).find((one) => one.bundleId === action.bundleId) : undefined
        if (row) onGive({ kind: 'basket', bundleId: row.bundleId, code: row.code })
        return true
      }
      case 'givePerson':
        onGive({ kind: 'person', key: action.key })
        return true
      default:
        return false
    }
  }

  const passOn = (key: string, close: () => void) =>
    canGive && team && shareRowsOf(team, { kind: 'person', key }, kept).length > 0
      ? () => {
          close()
          setShare({ kind: 'person', key })
        }
      : null

  const weekday = (day: string): string => new Intl.DateTimeFormat(floorIntlOf(locale), { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00.000Z`))
  const windows = (
    <>
      {share && team ? <ShareWindow key={JSON.stringify(share)} from={share} team={team} kept={kept} onClose={() => setShare(null)} onChanged={onChanged} /> : null}
      {late ? (
        <LateDayWindow
          model={{ open: true, code: late.code, choices: late.choices, days: late.days, reason: late.reason, weekday, busy: busy !== null, online, said: late.said }}
          onAction={(action) => {
            switch (action.type) {
              case 'close':
                return busy ? undefined : setLate(null)
              case 'days':
                return setLate({ ...late, days: action.days, said: null })
              case 'reason':
                return setLate({ ...late, reason: action.reason, said: null })
              case 'send':
                return void sendLate()
            }
          }}
        />
      ) : null}
    </>
  )
  return { model, act, passOn, windows }
}
