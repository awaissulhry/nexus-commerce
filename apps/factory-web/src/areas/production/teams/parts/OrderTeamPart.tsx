'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { useToast } from '@nexus/ui/components'
import type { ApiClient } from '../../../../lib/api/client'
import { useT } from '../../../../lib/i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { useOfficeScope } from '../../../../shell/scope/scope-context'
import { askAnotherTeam, getOrderTeams, type OrderTeams } from '../api'
import { ORDER_TEAMS_NS, partModelOf, problemKeyOf } from '../model'
import { useOfficeOrNull } from '../use-office'
import { useGiveWindow } from '../use-give'
import { tellOrderTeamsChanged, useOrderTeamsChanged } from '../teams-changed' // owr-a-f8b (the lead's (c)): the Order structure part reads the teams again; owr-a-f8c: and back
import { GiveTeamsWindow } from '../view/GiveTeamsWindow'
import { OrderTeamPartView } from '../view/OrderTeamPartView'

/**
 * SLOT — owner: S3 (owb-ss7); filled by ss7 step 7.3 (the order's team part: its teams as TeamChips, Give to a team…, Ask for another team).
 * Placed by the base (owb-b5 w5.5) with its FINAL export name and props, so the owner edits only this file. Where: MOUNTED by the base in
 * the office order page's Production tab (areas/sales/orders/record/view/ProductionTab.tsx), after Order structure. Office only: the
 * customer never reaches it.
 *
 * owb-ss7 7.3 (design § 5za; prototype teams.js teamSec) — reads GET /production/orders/:orderId/teams (owb-ss5) and draws the part
 * "Team": the production manager (`may.give`) gives or changes the teams in "Give to a team…" (the same window as the Teams page);
 * sales (`may.ask`) asks for another team (POST …/team-asks) and then reads "Asked: the production manager answers" — owr-s3-fin2 (finish
 * audit row 17; prototype teams.js:152 teamAskSales): ONE press, no window, no why; "The production manager is asked." A person
 * the API does not let read the order's teams (the designer, the floor: 403/404) sees no part at all. Outside the office (the design
 * index, the tab's server-drawn tests) there is no session: the part draws nothing.
 */
export interface OrderTeamPartProps {
  /** The company the page works in (the session's). */
  readonly companyId: string
  /** The order (SalesOrder id). */
  readonly orderId: string
}

export function OrderTeamPart(props: OrderTeamPartProps): ReactElement | null {
  const office = useOfficeOrNull()
  if (!office) return null
  return (
    <WithMessages namespaces={[ORDER_TEAMS_NS]}>
      <OrderTeamContainer api={office.api} orderId={props.orderId} />
    </WithMessages>
  )
}

function OrderTeamContainer({ api, orderId }: { api: ApiClient; orderId: string }): ReactElement | null {
  const scope = useOfficeScope()
  const [read, setRead] = useState<{ value: OrderTeams | null; problem: string | null; hidden: boolean }>({ value: null, problem: null, hidden: false })
  const [asked, setAsked] = useState(false)
  const [asking, setAsking] = useState(false)
  const t = useT(ORDER_TEAMS_NS)
  const { toast } = useToast()
  const readId = useRef(0)

  const load = useCallback(() => {
    const id = ++readId.current
    setRead((current) => ({ ...current, problem: null }))
    getOrderTeams(api, orderId)
      .then((value) => id === readId.current && setRead({ value, problem: null, hidden: false }))
      .catch((error: unknown) => {
        if (id !== readId.current) return
        const problem = problemKeyOf(error, false)
        // The designer and the floor have no such route (403/404): no part, no error line.
        setRead({ value: null, problem, hidden: problem === 'error.forbidden' || problem === 'error.notFound' })
      })
  }, [api, orderId])

  useEffect(() => {
    setRead({ value: null, problem: null, hidden: false })
    setAsked(false)
    load()
  }, [load])

  // owr-a-f8c (the lead's f8b follow-up 2): the Order structure part above changed the order's teams (a structure saved, back to the rules,
  // a rule saved: each re-plans a confirmed order) — read them again. Its own tell after a give is not read twice: the answer is here.
  const telling = useRef(false)
  const changedElsewhere = useCallback(() => {
    if (!telling.current) load()
  }, [load])
  useOrderTeamsChanged(orderId, changedElsewhere)

  const give = useGiveWindow(api, {
    siteId: scope.siteId,
    sites: scope.sites.map((site) => site.id),
    onSaved: (answer) => {
      setRead({ value: answer, problem: null, hidden: false })
      telling.current = true // owr-a-f8c: the window event runs its listeners at once (synchronously)
      tellOrderTeamsChanged(answer.orderId) // owr-a-f8b (the lead's (c) on f8a): the structure note above follows the give
      telling.current = false
    },
  })

  // owr-s3-fin2 (finish audit row 17; teams.js:152): one press asks the production manager; the page says it at once
  const sendAsk = () => {
    if (asking) return
    setAsking(true)
    askAnotherTeam(api, orderId)
      .then(() => {
        setAsked(true)
        toast(t('part.askedToast'), 'success')
      })
      .catch((error: unknown) => toast(t(problemKeyOf(error, true)), 'danger'))
      .finally(() => setAsking(false))
  }

  const part = useMemo(() => (read.value ? partModelOf(read.value, asked) : null), [read.value, asked])
  if (read.hidden) return null

  return (
    <>
      <OrderTeamPartView
        model={{ state: read.value ? 'ready' : read.problem ? 'failed' : 'reading', problem: read.problem, part }}
        actions={{ onGive: () => give.open(orderId), onAsk: sendAsk, onRetry: load }}
      />
      <GiveTeamsWindow model={give.model} actions={give.actions} />
    </>
  )
}
