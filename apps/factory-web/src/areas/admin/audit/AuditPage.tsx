'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { companyPrefix } from '../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { listCompanies, listUsers } from '../shared/api'
import { failed, loaded, loading, problemKey, type Loaded } from '../shared/model'
import { listAudit, type AuditCounts, type AuditEntry } from './api'
import { hiddenGrains, paramsOf, queryOf, recordLabel, stateFromParams, tilesQueryOf, withQuery, type AuditFilters, type AuditMode, type AuditViewModel } from './model'
import { AuditView } from './view/AuditView'
import { AUDIT_READS_VIEW } from '@nexus/factory-domain/auth/permissions/catalogue'
import { useWhoLooked } from './reads/use-who-looked'
import { entryCountry, readAudit } from './search/api'
import { lookedAlone } from '../../../lib/alone/api'

/** Rows a page reads (Owner L3: 50). */
export const AUDIT_PAGE_SIZE = 50

/**
 * `/w/<company>/admin/audit` (SCR-018): the log (`GET /audit` with the address's filters, 50 a page, "Show older" with
 * the API's cursor), the tiles' counts over the last 30 days (`withCounts`), the office people for the Who filter
 * (`GET /auth/users`, only with users.view) and the companies for "Where" (`GET /org/companies`, only with
 * companies.view). `?open=<id>` opens an entry (a link: Back closes it); its request's other rows are read with
 * `requestId`; J / K and closing replace the address. The address is the state: Back undoes a filter or a mode. No
 * live event reports new audit rows yet: "Updated <time>" says how fresh the page is, and coming back to the tab reads
 * it again.
 */
const filtersOf = (key: string) => stateFromParams(new URLSearchParams(key)).filters

export function AuditPage() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  const canRead = held.has('audit.read')
  const { filters, mode, open: openId } = stateFromParams(params)
  const filterKey = paramsOf(filters, 'story')

  const [entries, setEntries] = useState<Loaded<AuditEntry>>(loading())
  const [nextBefore, setNextBefore] = useState<string | null>(null)
  const [older, setOlder] = useState<{ loading: boolean; problem: string | null }>({ loading: false, problem: null })
  const [counts, setCounts] = useState<AuditCounts | null>(null)
  const [asOf, setAsOf] = useState<string | null>(null)
  const [people, setPeople] = useState<AuditViewModel['people']>(null)
  const [companies, setCompanies] = useState<AuditViewModel['companies']>([])
  const [find, setFind] = useState('')
  const [siblings, setSiblings] = useState<{ requestId: string; rows: Loaded<AuditEntry> } | null>(null)
  const seq = useRef(0)

  /** A filter or the mode is a step Back undoes (push); moving inside or closing the open entry replaces it. */
  const go = useCallback(
    (next: AuditFilters, nextMode: AuditMode, open: string | null, how: 'push' | 'replace' = 'push') => {
      const target = withQuery(pathname ?? '', paramsOf(next, nextMode, open))
      if (how === 'push') router.push(target, { scroll: false })
      else router.replace(target, { scroll: false })
    },
    [pathname, router],
  )

  const companyId = session.company?.id ?? null
  const load = useCallback(async () => {
    if (!canRead) return
    const mine = ++seq.current
    const now = new Date()
    setEntries(loading())
    setOlder({ loading: false, problem: null })
    // Today's line to a second person is answered: they open what was said yes to alone (their own stays for somebody else). Before the list is read, so
    // that a yes said in between is either in the list or still told.
    if (filtersOf(filterKey).view === 'alone' && companyId) await lookedAlone(api, companyId).catch(() => undefined)
    if (mine !== seq.current) return
    try {
      const page = await readAudit(api, { ...queryOf(filtersOf(filterKey)), limit: AUDIT_PAGE_SIZE })
      if (mine !== seq.current) return
      setEntries(loaded(page.entries))
      setNextBefore(page.nextBefore)
      setAsOf(now.toISOString())
    } catch (error) {
      if (mine === seq.current) setEntries(failed(problemKey(error)))
    }
    const tiles = tilesQueryOf(filtersOf(filterKey), now)
    if (!tiles) return setCounts(null)
    listAudit(api, tiles).then(
      (page) => mine === seq.current && setCounts(page.counts),
      () => mine === seq.current && setCounts(null),
    )
  }, [api, canRead, companyId, filterKey])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [load])

  useEffect(() => {
    if (!canRead) return
    if (held.has('users.view'))
      listUsers(api).then(
        (users) => setPeople(users.map((user) => ({ id: user.id, name: user.displayName })).sort((a, b) => a.name.localeCompare(b.name))),
        () => setPeople(null),
      )
    if (held.has('companies.view'))
      listCompanies(api).then(
        (list) => setCompanies(list.map((company) => ({ id: company.id, name: company.legalName, sites: company.sites.map((site) => ({ id: site.id, name: site.name })) }))),
        () => setCompanies([]),
      )
  }, [api, canRead, held])

  const showOlder = async () => {
    if (!nextBefore || older.loading) return
    const mine = seq.current
    setOlder({ loading: true, problem: null })
    try {
      const page = await readAudit(api, { ...queryOf(filters), before: nextBefore, limit: AUDIT_PAGE_SIZE })
      if (mine !== seq.current) return
      setEntries((current) => loaded([...(current.items ?? []), ...page.entries]))
      setNextBefore(page.nextBefore)
      setOlder({ loading: false, problem: null })
    } catch (error) {
      if (mine === seq.current) setOlder({ loading: false, problem: problemKey(error) })
    }
  }

  const openEntry = openId ? (entries.items?.find((entry) => entry.id === openId) ?? null) : null
  const requestId = openEntry?.requestId ?? null
  useEffect(() => {
    if (!requestId) return
    setSiblings({ requestId, rows: loading() })
    listAudit(api, { requestId, limit: AUDIT_PAGE_SIZE }).then(
      (page) => setSiblings((current) => (current?.requestId === requestId ? { requestId, rows: loaded(page.entries) } : current)),
      (error: unknown) => setSiblings((current) => (current?.requestId === requestId ? { requestId, rows: failed(problemKey(error)) } : current)),
    )
  }, [api, requestId])

  // B-W2b-413 ("IP in the table"): the open entry's session country (GET /audit/entries/:id).
  const [country, setCountry] = useState<{ id: string; country: string | null } | null>(null)
  useEffect(() => {
    if (!openId) return
    let stale = false
    entryCountry(api, openId).then(
      (value) => !stale && setCountry({ id: openId, country: value }),
      () => !stale && setCountry({ id: openId, country: null }),
    )
    return () => {
      stale = true
    }
  }, [api, openId])
  // B-W2b-413: Who looked (audit.reads.view), people from the Who filter's list.
  const reads = useWhoLooked(api, held.has(AUDIT_READS_VIEW), people)

  const named = filters.recordId ? (entries.items?.find((entry) => entry.recordId === filters.recordId) ?? null) : null
  const model: AuditViewModel = {
    prefix,
    mode,
    filters,
    entries,
    nextBefore,
    older,
    counts,
    asOf,
    people,
    companies,
    canRead,
    hiddenGrains: hiddenGrains(session.permissions),
    find,
    open: openId ? { id: openId, entry: openEntry, siblings: siblings && requestId === siblings.requestId ? siblings.rows : loading(), country: country?.id === openId ? country.country : undefined } : null,
    recordWords: named ? recordLabel(named) : null,
    reads: reads.model,
  }

  return (
    <AuditView
      model={model}
      actions={{
        onFilters: (next) => go(next, mode, null),
        onBar: (f) => go({ ...filters, f }, mode, null, 'replace'),
        onMode: (next) => go(filters, next, openId),
        onFind: setFind,
        onOpen: (id) => go(filters, mode, id, 'replace'),
        onOlder: () => void showOlder(),
        onRetry: () => void load(),
        reads: reads.actions,
      }}
    />
  )
}
