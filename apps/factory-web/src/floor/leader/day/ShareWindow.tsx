'use client'

import { useEffect, useRef, useState } from 'react'
import { UserCheck } from 'lucide-react'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useT } from '../../../lib/i18n/provider'
import type { OverrideWarning } from '../../../lib/window-shell/override'
import type { BasketTeam } from '../../basket/api'
import { basketNameOf } from '../../basket/model'
import { BASKET_NS } from '../../basket/parts'
import { problemWordsOf } from '../../basket/refusal'
import { undoStore } from '../../basket/undo/store'
import { useFloor } from '../../FloorApp'
import { FloorDoItAnyway } from '../../tasks/shared/view/FloorDoItAnyway'
import { shareOut, shareOutAnyway, type ShareAnswer } from './api'
import { DAY_NS, fromNames, holderKeyNow, holderNow, pressOf, shareCount, sharePeopleOf, shareRowsOf, withPerson, withStops, type ShareFrom, type ShareRow } from './model'
import { ShareWindowView } from './view/ShareWindowView'

/**
 * "Share out n baskets": the app's proposal, one row a basket; the leader changes any name, and "Give all n" is ONE act with ONE Undo (the bar
 * at the foot of the page). The same window passes on the baskets of who is missing or goes home. All or nothing: a basket somebody took
 * meanwhile says so on its row, and the next press gives the others. With no network the press waits on this phone and says it is not sent.
 */
export function ShareWindow({ from, team, kept, onClose, onChanged }: { readonly from: ShareFrom; readonly team: BasketTeam; readonly kept: ReadonlySet<string>; readonly onClose: () => void; readonly onChanged: () => void }) {
  const { api, me, online, queue, sessionEnded, floorLocale: locale } = useFloor()
  const t = useT(DAY_NS)
  const tb = useT(BASKET_NS)
  const feedback = useConfirmFeedback()
  // The rows are the ones the leader looks at: a list read again behind the window never moves a name under the thumb.
  const [rows, setRows] = useState<readonly ShareRow[]>(() => shareRowsOf(team, from, kept))
  const [picking, setPicking] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const [asks, setAsks] = useState<readonly OverrideWarning[] | null>(null)
  const passed = useRef<readonly string[]>([])
  const sending = useRef(false)
  // One act, one id: the same press again after a lost answer is the same act; other names are another act.
  const act = useRef<{ readonly body: string; readonly id: string } | null>(null)

  const empty = rows.length === 0
  useEffect(() => {
    if (empty) onClose()
  }, [empty, onClose])
  if (!me || empty) return null

  const count = shareCount(rows)
  const ended = (share: { readonly groupId: string; readonly count: number; readonly kept?: { readonly clientEventId: string; readonly mayBeThere: boolean } }) => {
    feedback('success')
    undoStore.put(me.worker.id, { kind: 'give', shared: true, code: null, from: null, to: '', backTo: null, group: { id: share.groupId, count: share.count, names: Object.fromEntries(rows.flatMap((row) => (row.to !== null ? [[row.bundleId, basketNameOf(row.basket.code)]] : []))) }, ...(share.kept ? { kept: share.kept } : {}) })
    onChanged()
    onClose()
  }

  const failed = (answer: Extract<ShareAnswer, { ok: false }>) => {
    if (answer.problem.kind === 'signedOut') return void sessionEnded()
    const warnings = answer.warnings(tb)
    if (warnings) {
      feedback('warning')
      return setAsks(warnings)
    }
    setAsks(null)
    feedback('error')
    if (!answer.stopped) return setSaid(problemWordsOf(answer.problem, tb))
    const stopped = answer.stopped
    setRows((now) => withStops(now, stopped))
    setSaid(t('share.nothingGiven'))
    onChanged()
  }

  const press = async (override?: OverrideInput) => {
    if (sending.current) return
    if (count === 0) return setSaid(t('share.pickSomebody'))
    const body = pressOf(rows)
    const key = JSON.stringify([body, override ?? null])
    if (act.current?.body !== key) act.current = { body: key, id: newIdempotencyKey() }
    const { id } = act.current
    sending.current = true
    setBusy(true)
    setSaid(null)
    const asked = online
    try {
      if (override) {
        const answer = await shareOutAnyway(api, body, override, id)
        return answer.ok ? ended({ groupId: answer.value.groupId, count }) : failed(answer)
      }
      const sent = await shareOut(api, queue, online, body, id)
      if (sent.kept) return ended({ groupId: '', count, kept: { clientEventId: sent.kept.clientEventId, mayBeThere: asked } })
      return sent.answer.ok ? ended({ groupId: sent.answer.value.groupId, count }) : failed(sent.answer)
    } catch {
      feedback('error')
      setSaid(tb('dock.failed'))
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  const names = fromNames(team, rows)
  const title = from.kind === 'waiting' ? t('share.title', { count: rows.length }) : t('share.titleOf', { count: rows.length, names: names.join(', ') })
  return (
    <>
      <ShareWindowView
        model={{ open: asks === null, title, lead: t(from.kind === 'waiting' ? 'share.lead' : 'share.leadOf'), rows, people: sharePeopleOf(team, from, me.worker.id), picking, count, busy, said, online, today: team.day?.today ?? '', locale, readAt: Date.now(), holder: (bundleId) => holderNow(team, bundleId), of: (row) => (row.from ? (fromNames(team, [row])[0] ?? null) : null) }}
        onAction={(action) => {
          switch (action.type) {
            case 'close':
              return busy ? undefined : onClose()
            case 'pick':
              return setPicking((now) => (now === action.bundleId ? null : action.bundleId))
            case 'person':
              setSaid(null)
              setPicking(null)
              return setRows((now) => withPerson(now, action.bundleId, action.key, holderKeyNow(team, action.bundleId)))
            case 'give':
              return void press()
          }
        }}
      />
      <FloorDoItAnyway
        open={asks !== null}
        onClose={() => setAsks(null)}
        warnings={asks ?? []}
        act={{
          words: t('share.give', { count }),
          icon: <UserCheck />,
          busy,
          run: (override) => {
            passed.current = [...new Set([...passed.current, ...(asks ?? []).map((warning) => warning.code)])]
            void press({ ...override, codes: [...passed.current] })
          },
        }}
      />
    </>
  )
}
