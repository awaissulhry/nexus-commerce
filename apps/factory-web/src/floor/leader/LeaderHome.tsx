'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useFloor, useFloorRouter } from '../FloorApp'
import { TASK_ROUTES } from '../tasks/routes'
import { fetchTeam, type BasketTeam } from '../basket/api'
import { phoneJobsOf, useDepartmentPick, useSeen } from '../basket/home/home-kit'
import { basketPath } from '../basket/model'
import { BASKET_NS } from '../basket/parts'
import { StepsWindowOf, type StepsTarget } from '../basket/steps/StepsWindow'
import { useUndoChanges } from '../basket/undo/use-undo'
import { useT } from '../../lib/i18n/provider'
import { GiveWindow } from './GiveWindow'
import { givePeopleOf, namesNoWorkers } from './give'
import { asksOf, deptOfBasket, groupLate, groupsOf, holdersOf, leaderForYouOf, loadOf, rowLookOf, teamBasketsOf, teamNumbersOf, type TeamFilter } from './model'
import { LeaderHomeView, type LeaderGroup, type LeaderHomeAction, type LeaderPerson } from './view/LeaderHomeView'

/**
 * owb-fl6 step 3 — the team leader's home (a phone's Home for a person with floor.lead; a tablet's Baskets tile too): it reads
 * `GET /production/baskets/team` (server B's fl4; again when the network comes back, after a change, after an Undo) and opens the Steps
 * window of one basket (its step button) or of an order (Change all), and Give to… from a person (Who has what). The department pick
 * stays in the top bar (help calls need its station). owb-fl-lm3a (look match, P/fsteps.js leaderHome): no scan box and no pin on a row
 * here (the phone's Scan is in the bottom bar; Do this first is on the basket's page), no old tablet links; the Team part opens the
 * chain and the handover note (the line view's note).
 */

type Load = { readonly state: 'loading' | 'offline' | 'unavailable' } | { readonly state: 'ready'; readonly team: BasketTeam; readonly at: number }

export function LeaderHome() {
  const store = useFloor()
  const router = useFloorRouter()
  const tb = useT(BASKET_NS)
  const { me, api, online, sessionEnded } = store
  const phone = me?.device.mode === 'PHONE'
  const { frame, onFrame } = store.frame('tile.baskets', { showHome: !phone })
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [part, setPart] = useState<'baskets' | 'team'>('baskets')
  const [filter, setFilter] = useState<TeamFilter | null>(null)
  const [steps, setSteps] = useState<StepsTarget | null>(null)
  const [giveTo, setGiveTo] = useState<string | null>(null)
  const person = me?.worker.id ?? null
  const { seen, mark } = useSeen(person)
  const undone = useUndoChanges()

  const read = useCallback(async () => {
    if (!navigator.onLine) return setLoad({ state: 'offline' })
    const answer = await fetchTeam(api)
    if (answer.ok) return setLoad({ state: 'ready', team: answer.value, at: Date.now() })
    if (answer.problem.kind === 'signedOut') return void sessionEnded()
    setLoad({ state: answer.problem.kind === 'offline' ? 'offline' : 'unavailable' })
  }, [api, sessionEnded])

  useEffect(() => {
    if (!person) return
    void read()
  }, [read, person, online, undone])

  // The team read names no department: the pick shows the one this phone stands in once it is chosen here (null until then).
  const pick = useDepartmentPick(null, () => void read())
  const team = load.state === 'ready' ? load.team : null
  const groups = useMemo(() => (team ? groupsOf(team, filter) : []), [team, filter])
  if (!me) return null

  const words = (n: number) => tb('give.person', { n })
  const locale = store.floorLocale
  const holders = team ? holdersOf(team) : new Map<string, string>()
  const looks: LeaderGroup[] = groups.map((group) => ({ group, late: groupLate(group), rows: group.rows.map((row) => rowLookOf(row, locale, holders.get(row.bundleId) ?? null)) }))
  const people: LeaderPerson[] = team
    ? givePeopleOf(team, '', words).map(({ key, label }) => {
        const holds = team.people.find((one) => one.key === key)?.holds ?? null
        return { key, label, holds: holds ? { code: holds.code, tone: deptOfBasket(team, holds.bundleId, locale)?.tone ?? 'slate' } : null }
      })
    : []
  const jobs = phoneJobsOf(me)

  const onAction = (action: LeaderHomeAction) => {
    switch (action.type) {
      case 'part':
        return setPart(action.part)
      case 'filter':
        return setFilter(action.filter)
      case 'open':
        if (action.item) mark(action.item)
        return router.push(basketPath(action.code))
      case 'step':
        return setSteps({ kind: 'code', code: action.code })
      case 'changeAll': {
        const group = groups.find((one) => one.key === action.key)
        return group ? setSteps({ kind: 'order', salesOrderId: group.order.salesOrderId, label: group.order.customerCode, codes: group.order.baskets.map((row) => row.code) }) : undefined
      }
      case 'person':
        return setGiveTo(action.key)
      case 'chain':
        return router.push('/floor/chains')
      case 'handover':
        return router.push(TASK_ROUTES.lineview)
      case 'retry':
        setLoad({ state: 'loading' })
        return void read()
      default:
        return pick.act(action)
    }
  }

  return (
    <>
      <LeaderHomeView
        model={{
          frame,
          pick: pick.model,
          part,
          state: load.state,
          team,
          numbers: team ? teamNumbersOf(team) : null,
          filter,
          forYou: team ? leaderForYouOf(team, seen) : [],
          groups: looks,
          total: team ? teamBasketsOf(team) : 0,
          readAt: load.state === 'ready' ? load.at : 0,
          people,
          noNames: team ? namesNoWorkers(team) : false,
          load: team ? loadOf(team) : { orders: 0, baskets: 0 },
          asks: team ? asksOf(team) : 0,
          chain: me.line?.name ?? null,
          canHandover: jobs.includes('lineview'),
          locale,
        }}
        onFrame={onFrame}
        onAction={onAction}
      />
      {steps ? <StepsWindowOf open onClose={() => setSteps(null)} target={steps} leader onChanged={() => void read()} /> : null}
      {giveTo ? <GiveWindow open onClose={() => setGiveTo(null)} from={{ kind: 'person', key: giveTo }} team={team} onChanged={() => void read()} /> : null}
    </>
  )
}
