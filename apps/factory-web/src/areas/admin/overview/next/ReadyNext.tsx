'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { onWritten } from '../../../../lib/api/asked-once'
import { useLocale } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { WithMessages } from '../../../../record-panels/i18n'
import { OFFICE_PAGES } from '../../../../shell/nav/office-nav'
import { putLater } from '../later/api'
import { readyLists, ROAD_IDS, type PointId } from '../model'
import { readOverviewFacts } from '../reads'
import { NextLine } from './view/NextLine'
import { forgetPoint, keepPoint, keptPoint, nextAfter, walkMemory, type Kept, type NextStep } from './walk'

/**
 * On the page a person came to from "Get the factory ready": nothing, while they work there; once the point is done, one line with the press
 * that leads to the next point. Asked again after each change of this tab, and when a window closes or another page opens (a tablet scanned its
 * code meanwhile). News of the server ask nothing: a busy factory has many.
 */
export function ReadyNext() {
  const session = useOfficeSession()
  const prefix = companyPrefix(session.company?.code ?? '')
  const path = usePathname() ?? ''
  const [point, setPoint] = useState<Kept | null>(null)
  /** The page was loaded with a kept point: what was done before is asked once. */
  const [loaded, setLoaded] = useState(true)
  const first = useRef(true)
  useEffect(() => {
    setLoaded(first.current)
    first.current = false
    // The list and Today say themselves what is next: the walk ends there, and a press on a point begins it again.
    if (path === `${prefix}/admin` || path === `${prefix}/home/today`) forgetPoint(walkMemory())
    setPoint(keptPoint(walkMemory(), prefix))
  }, [path, prefix])
  if (point === null) return null
  return (
    <WithMessages namespaces={['factory-setup']}>
      <Watch
        key={`${point.id} ${point.href}`}
        point={point}
        prefix={prefix}
        loaded={loaded}
        onGo={(next) => {
          if ('href' in next) keepPoint(walkMemory(), prefix, next)
          else forgetPoint(walkMemory())
          setPoint('href' in next ? next : null)
        }}
        onClose={() => {
          forgetPoint(walkMemory())
          setPoint(null)
        }}
      />
    </WithMessages>
  )
}

const SOON_MS = 500
/** The steps to the first basket do not wait. */
const ON_ROAD: readonly PointId[] = ROAD_IDS

function Watch({ point, prefix, loaded, onGo, onClose }: { point: Kept; prefix: string; loaded: boolean; onGo: (next: NextStep) => void; onClose: () => void }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const locale = useLocale()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const [next, setNext] = useState<NextStep | null>(null)
  const [mayWait, setMayWait] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const turn = useRef(0)
  /** One question for many changes at once; the answer of an older question is not drawn over a newer one's. */
  const ask = () => {
    if (timer.current !== null) return
    timer.current = setTimeout(() => {
      timer.current = null
      const mine = ++turn.current
      void readOverviewFacts(api, held).then((facts) => {
        if (mine !== turn.current) return
        setMayWait(facts.later.state === 'ok' && facts.later.value.may)
        const step = nextAfter(readyLists(facts, 0, prefix, OFFICE_PAGES, locale), point)
        // The next one is done on this very page (the confirmed order is printed where it stands): no press leads there, and its own "done" is waited for.
        if (step && 'href' in step && step.href === window.location.pathname) onGo(step)
        else setNext(step)
      })
    }, SOON_MS)
  }
  const latest = useRef(ask)
  latest.current = ask
  useEffect(() => {
    if (loaded) latest.current()
    const off = onWritten(() => latest.current())
    return () => {
      off()
      turn.current = -1
      if (timer.current !== null) clearTimeout(timer.current)
    }
  }, [])
  const path = usePathname()
  const address = `${path}?${useSearchParams()}`
  const came = useRef(address)
  useEffect(() => {
    if (came.current !== address) latest.current()
    came.current = address
  }, [address])
  return next && <NextLine done={point.id} next={next} whole={'href' in next && next.href.split(/[?#]/)[0] === path} listHref={`${prefix}/admin`} onGo={onGo} onLater={mayWait && next.kind === 'point' && !ON_ROAD.includes(next.id) ? (id) => void putLater(api, id, true).then(ask, ask) : undefined} onClose={onClose} />
}
