'use client'

import { useEffect, useMemo, useState } from 'react'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { WithMessages } from '../../../record-panels/i18n'
import { useOfficeScope } from '../../../shell/scope/scope-context'
import { dueListHead } from '../../people/skills/training/api'
import { tabsFor } from '../_tabs/MachineTabs'
import { readCounts as readDates } from '../calendar/api'
import { readCounts as readChemicals } from '../chemicals/api'
import { readFrame } from '../health/api'
import { readCounts as readPpe } from '../ppe/api'
import { readCounts as readRisk } from '../risk/api'
import { linesOf, papersFor, type Paper, type PapersRead } from './model'
import { PapersView } from './PapersView'

/**
 * `/w/<company>/plant/calendar/papers`: one line for each paper the law asks for the people of the plant. Every line is its own page's count, read
 * with that page's right: no line for what a role may not read, and one that did not answer says so without taking the others with it.
 * The counts name nobody (health visits only for who may see them).
 */
export function PapersPage() {
  return (
    <WithMessages namespaces={['plant-repairs']}>
      <Container />
    </WithMessages>
  )
}

function Container() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const { siteId } = useOfficeScope()
  const papers = useMemo(() => papersFor(session.permissions), [session.permissions])
  const [read, setRead] = useState<PapersRead | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const ask: Readonly<Record<Paper, () => Promise<unknown>>> = {
      risk: () => readRisk(api, siteId, undefined, signal),
      ppe: () => readPpe(api, siteId, null, signal),
      health: () => readFrame(api, siteId, signal).then((frame) => frame.tiles),
      training: () => dueListHead(api, { siteId, companyId: null }).then((answer) => answer.tiles),
      chemicals: () => readChemicals(api, siteId, undefined, signal),
      dates: () => readDates(api, siteId, undefined, signal),
    }
    void Promise.all(papers.map(async (paper) => [paper, await ask[paper]().catch(() => 'unread')] as const)).then((answers) => {
      if (!signal.aborted) setRead(Object.fromEntries(answers) as PapersRead)
    })
    return () => controller.abort()
  }, [api, papers, siteId])

  return <PapersView model={{ lines: read ? linesOf(papers, read) : null, prefix: companyPrefix(session.company?.code ?? ''), tabs: tabsFor(session.permissions) }} />
}
