'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { defaultSectionLayout, readSectionLayout, writeSectionLayout, type SectionLayoutValue } from '@nexus/ui/patterns'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { useOfficeScope } from '../../../shell/scope/scope-context'
import { PinDialog } from '../../home/dashboards/pin/view/PinDialog'
import { usePinToDashboard } from '../../home/dashboards/pin/usePinToDashboard'
import { useLive } from '../../_shared/buying/hooks'
import { readProblem } from '../../_shared/stock/model'
import { liveMatches } from '../../quality/_shared/hooks'
import { getBacklog, getHeadline, getIntake, getReturns, type Backlog, type Headline, type Intake, type Returns } from './api'
// B-TH-235: the intake panel's request figure.
import { getRequests, type Requests } from './api'
import { csvName, csvOf, LAYOUT_KEY, LIVE_EVERY_MS, LIVE_TYPES, rangeShown, reportsAddressOf, reportsAddressText, reportsCan, companyToday, sectionSpecs, type DrillTarget, type ReportsAddress, type ReportSection } from './model'
import { ReportsView, type Read } from './view/ReportsView'

const saveCsv = (name: string, text: string) => {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([`﻿${text}`], { type: 'text/csv;charset=utf-8' }))
  link.download = name
  link.click()
  URL.revokeObjectURL(link.href)
}

/** At most one read per `ms` while changes keep coming (design: panels refresh with AsOf), the first at once when the last is older. */
function useAtMostEvery(run: () => void, ms: number): () => void {
  const last = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latest = useRef(run)
  latest.current = run
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  return useCallback(() => {
    if (timer.current) return
    const wait = Math.max(0, last.current + ms - Date.now())
    timer.current = setTimeout(() => {
      timer.current = null
      last.current = Date.now()
      latest.current()
    }, wait)
  }, [ms])
}

/**
 * `/w/<company>/sales/reports?from=&to=&by=&split=&backlog=&also=` (SCR-250): the top bar's company, the period of the address
 * (else this month so far: the monthly sales review), four panels each read on its own (a failed one says so and the others
 * stay), what a tile, a bar or a cell counts (from the panel's own answer; J / K to the next bar), live re-reads on order, quote,
 * return, shipment and request changes at most once a minute, the intake panel's request figure (B-TH-235, each number a door to
 * Sales › Incoming), Arrange saved per person on this device, a panel's rows as a CSV file, the
 * print view (SCR-427) in a new tab.
 */
export function ReportsPage() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const scope = useOfficeScope()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const prefix = pathname.replace(/\/sales\/reports\/?$/, '')
  const pin = usePinToDashboard(api, 'sales', prefix)
  const can = useMemo(() => reportsCan(session.permissions), [session.permissions])
  const address = useMemo(() => reportsAddressOf(params), [params])
  const enabled = can.view

  const [headline, setHeadline] = useState<Read<Headline>>({ status: 'idle' })
  const [intake, setIntake] = useState<Read<Intake>>({ status: 'idle' })
  const [backlog, setBacklog] = useState<Read<Backlog>>({ status: 'idle' })
  const [returns, setReturns] = useState<Read<Returns>>({ status: 'idle' })
  const [requests, setRequests] = useState<Read<Requests>>({ status: 'idle' }) // B-TH-235
  const [asOf, setAsOf] = useState<string | null>(null)
  const [arranging, setArranging] = useState(false)
  const [drill, setDrill] = useState<DrillTarget | null>(null)
  const specs = useMemo(() => sectionSpecs((id) => id), [])
  const [layout, setLayout] = useState<SectionLayoutValue>(() => defaultSectionLayout(specs))
  useEffect(() => setLayout(readSectionLayout(LAYOUT_KEY, specs)), [specs])

  const period = useMemo(() => ({ from: address.from, to: address.to }), [address.from, address.to])
  const companyId = scope.company?.id ?? null

  const readHeadline = useCallback(async () => {
    if (!enabled) return
    try {
      const value = await getHeadline(api, period)
      setHeadline({ status: 'ready', value })
      setAsOf(value.asOf)
    } catch (error) {
      setHeadline({ status: 'error', problem: readProblem(error) })
    }
    // The company in the top bar is part of every read (the session's company).
  }, [api, enabled, period, companyId])
  const readIntake = useCallback(async () => {
    if (!enabled) return
    try {
      const value = await getIntake(api, period, address.by, address.split)
      setIntake({ status: 'ready', value })
      setAsOf(value.asOf)
    } catch (error) {
      setIntake({ status: 'error', problem: readProblem(error) })
    }
  }, [api, enabled, period, address.by, address.split, companyId])
  const readBacklog = useCallback(async () => {
    if (!enabled) return
    try {
      const value = await getBacklog(api, address.backlog)
      setBacklog({ status: 'ready', value })
      setAsOf(value.asOf)
    } catch (error) {
      setBacklog({ status: 'error', problem: readProblem(error) })
    }
  }, [api, enabled, address.backlog, companyId])
  const readReturns = useCallback(async () => {
    if (!enabled) return
    try {
      const value = await getReturns(api, period)
      setReturns({ status: 'ready', value })
      setAsOf(value.asOf)
    } catch (error) {
      setReturns({ status: 'error', problem: readProblem(error) })
    }
  }, [api, enabled, period, companyId])

  // B-TH-235: the requests received, quoted and ordered, by the intake's buckets (its own read: it fails on its own).
  const readRequests = useCallback(async () => {
    if (!enabled) return
    try {
      const value = await getRequests(api, period, address.by)
      setRequests({ status: 'ready', value })
      setAsOf(value.asOf)
    } catch (error) {
      setRequests({ status: 'error', problem: readProblem(error) })
    }
  }, [api, enabled, period, address.by, companyId])

  // One read after another (five answers per refresh, never five at once).
  const readAll = useCallback(() => {
    void (async () => {
      await readHeadline()
      await readIntake()
      await readRequests()
      await readBacklog()
      await readReturns()
    })()
  }, [readHeadline, readIntake, readRequests, readBacklog, readReturns])

  useEffect(() => {
    if (!enabled) return
    setHeadline({ status: 'loading' })
    void readHeadline()
  }, [enabled, readHeadline])
  useEffect(() => {
    if (!enabled) return
    setIntake({ status: 'loading' })
    void readIntake()
  }, [enabled, readIntake])
  useEffect(() => {
    if (!enabled) return
    setRequests({ status: 'loading' })
    void readRequests()
  }, [enabled, readRequests])
  useEffect(() => {
    if (!enabled) return
    setBacklog({ status: 'loading' })
    void readBacklog()
  }, [enabled, readBacklog])
  useEffect(() => {
    if (!enabled) return
    setReturns({ status: 'loading' })
    void readReturns()
  }, [enabled, readReturns])

  const refresh = useAtMostEvery(readAll, LIVE_EVERY_MS)
  const live = useLive((change) => (liveMatches(change, LIVE_TYPES) ? refresh() : undefined), readAll, enabled)

  const go = (change: Partial<ReportsAddress>) => router.replace(`${pathname}${reportsAddressText({ ...address, ...change })}`, { scroll: false })
  const answered = headline.status === 'ready' ? headline.value : intake.status === 'ready' ? intake.value : null
  const today = answered?.today ?? (backlog.status === 'ready' ? backlog.value.today : companyToday())
  const range = rangeShown(address, answered, today)
  useEffect(() => setDrill(null), [period, address.by, address.split, address.backlog])

  const retry: Record<ReportSection | 'requests', () => void> = {
    requests: () => {
      setRequests({ status: 'loading' })
      void readRequests()
    },
    strip: () => {
      setHeadline({ status: 'loading' })
      void readHeadline()
    },
    intake: () => {
      setIntake({ status: 'loading' })
      void readIntake()
    },
    backlog: () => {
      setBacklog({ status: 'loading' })
      void readBacklog()
    },
    returns: () => {
      setReturns({ status: 'loading' })
      void readReturns()
    },
  }

  return (
    <>
      <ReportsView
        model={{ prefix, can, address, scope, range, today, headline, intake, backlog, returns, requests, live, asOf, layout, specs, arranging, drill }}
        actions={{
          onAddress: go,
          onRetry: (panel) => retry[panel](),
          onArrange: setArranging,
          onArranged: (next) => {
            setLayout(next)
            writeSectionLayout(LAYOUT_KEY, next)
            setArranging(false)
          },
          onExport: (panel, header, rows) => saveCsv(csvName(panel, range), csvOf(header, rows)),
          onDrill: setDrill,
          onSaveAsDashboard: pin.open,
        }}
      />
      {/* B-W2b-434 (DB1:01): Save as dashboard — this page's panels pinned to a Home dashboard, saved for me on the server. */}
      <PinDialog model={pin.model} actions={pin.actions} />
    </>
  )
}
