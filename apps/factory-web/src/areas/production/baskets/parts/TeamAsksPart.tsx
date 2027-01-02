'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { isApiError, issuePath } from '../../../../lib/api/errors'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { useLiveBus } from '../../../../shell/live/use-live'
import { useCoalesced } from '../../_shared/hooks'
import { doneTeamAsk, readTeamAsks, type TeamAsk } from '../api'
import { BASKETS_NAMESPACE, BASKETS_NAMESPACES } from '../model'
// The base's slot rule (as OrderTeamPart / FromTheFloorPart): no office session (a server-drawn page, a test) → draw nothing.
import { useOfficeOrNull } from '../../teams/use-office'
import { readsTeamAsks, showsTeamAsks } from './team-asks/model'
import { TeamAsksView } from './team-asks/TeamAsksView'

/**
 * owb-fl-lm4 (S5 LM round; design prototype teams.js teamsPage "Asked by a team leader") — the office's line of the team leaders' open
 * asks ("Ask the office for help" on the leader's Team card): one row per ask, team · "asks: more people today" · when · Done. Owner:
 * S5. MOUNTED by S3 on the Teams page (areas/production/teams/TeamsPage.tsx: `<TeamAsksPart siteId={siteId} />`, asked in
 * LF/shared-asks.md), right after the page's answer line, as the prototype. Drawn only while an ask is open (never an empty section);
 * nothing for a reader without production.calls.view (gh-s4: not even the read, which answers 403); Done only for production.calls.answer (`canDone`).
 * Done is today's POST /production/calls/:callId/solve: the leader's card shows its button again.
 */
export interface TeamAsksPartProps {
  /** The site the page shows; null or absent: every site the reader reaches. */
  readonly siteId?: string | null
}

export function TeamAsksPart(props: TeamAsksPartProps) {
  const office = useOfficeOrNull()
  // gh-s4 (glitch hunt SW-4): without production.calls.view nothing is asked (the read answers 403) and nothing is drawn, as before.
  if (!office || !readsTeamAsks(office.session.permissions)) return null
  return (
    <WithMessages namespaces={BASKETS_NAMESPACES}>
      <Part {...props} />
    </WithMessages>
  )
}

type Read = { readonly state: 'reading' | 'hidden' | 'failed' } | { readonly state: 'ready'; readonly asks: readonly TeamAsk[] }

const refusalOf = (error: unknown): string | null => (isApiError(error) ? (error.issues.find((issue) => issuePath(issue).startsWith('refusal/'))?.message ?? null) : null)

function Part({ siteId = null }: TeamAsksPartProps) {
  const t = useT(BASKETS_NAMESPACE)
  const api = useOfficeApi()
  const [read, setRead] = useState<Read>({ state: 'reading' })
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  const turn = useRef(0)
  const load = useCallback(() => {
    // Asked again meanwhile: the older answer says nothing any more. One that did not come leaves what is shown.
    const mine = ++turn.current
    readTeamAsks(api, siteId)
      .then((value) => mine === turn.current && setRead({ state: 'ready', asks: value.asks }))
      // A reader without production.calls.view sees nothing here; a failed read stays quiet too (the page has its own answer line):
      // the line only ever says what is asked, never an empty or broken box.
      .catch((error: unknown) => mine === turn.current && setRead((now) => (isApiError(error) && error.kind === 'forbidden' ? { state: 'hidden' } : now.state === 'ready' ? now : { state: 'failed' })))
  }, [api, siteId])

  useEffect(() => {
    load()
  }, [load])
  // A leader asks, or a colleague gives the answer, while the page is open.
  const again = useCoalesced(load)
  useLiveBus({ onChange: (change) => void (change.type.startsWith('help_call.') && again()), onReconnect: load })

  const done = async (ask: TeamAsk) => {
    if (busy) return
    setBusy(ask.callId)
    setProblem(null)
    try {
      await doneTeamAsk(api, ask)
    } catch (error) {
      setProblem(refusalOf(error) ?? t('teamAsks.doneFailed'))
    } finally {
      setBusy(null)
      load()
    }
  }

  if (read.state !== 'ready' || !showsTeamAsks(read.asks)) return null
  return <TeamAsksView model={{ asks: read.asks, busy, problem }} actions={{ onDone: (ask) => void done(ask) }} />
}
