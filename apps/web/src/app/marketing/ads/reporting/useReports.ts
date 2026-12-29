'use client'

/** What the page of reports reads: the reports of a person, their mails, the links and the days each ready report has. Each part comes and fails alone. */
import { useCallback, useEffect, useState } from 'react'
import { fetchReportingCoverage, type ReportingCoverage } from './coverage'
import { listSaved, type SavedReport } from './saved-api'
import { listSchedules, type Schedule } from './schedules-api'
import { listShareLinks, type ShareLink } from './shares-api'

export interface ReportsRead { saved: SavedReport[] | null; mails: Schedule[] | null; links: ShareLink[] | null; coverage: ReportingCoverage | null; failed: Partial<Record<'saved' | 'mails' | 'links' | 'coverage', string>> }
export function useReports() {
  const [d, setD] = useState<ReportsRead>({ saved: null, mails: null, links: null, coverage: null, failed: {} })
  const read = useCallback(async (what: ReadonlyArray<'saved' | 'mails' | 'links' | 'coverage'> = ['saved', 'mails', 'links', 'coverage']) => {
    const ask = { saved: () => listSaved(), mails: listSchedules, links: listShareLinks, coverage: () => fetchReportingCoverage() }
    await Promise.all(what.map(async (k) => { try { const x = await ask[k](); setD((o) => { const { [k]: _, ...failed } = o.failed; return { ...o, [k]: x, failed } }) } catch (e) { setD((o) => ({ ...o, failed: { ...o.failed, [k]: e instanceof Error ? e.message : String(e) } })) } }))
  }, [])
  useEffect(() => { void read() }, [read])
  return { ...d, read }
}
