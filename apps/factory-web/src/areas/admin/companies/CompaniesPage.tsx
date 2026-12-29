'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { companyPrefix } from '../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { createSite, editCompany, listCompanies, type CompanyWithSites } from '../shared/api'
import { adminHref, adminReads, failed, loaded, loading, problemKey, type Loaded, type Notice } from '../shared/model'
import { useNewParam } from '../shared/record-hooks'
import { asksCompanyToo, siteAddress, type OrgDialog } from './model'
import { NewCompany } from '../new-company/NewCompany'
import { useAwayFromHere } from '../new-company/PutAway'
import { CompaniesView } from './view/CompaniesView'

/**
 * `/w/<company>/admin/companies` (SCR-008): reads the tree (`GET /org/companies`, archived ones too: the toggle filters
 * here), makes a site (its record opens at once) and opens the window of a new company. `?new=company` or `?new=site` opens the
 * window (the checklist's "Do it", the palette).
 */
export function CompaniesPage() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  const asked = useNewParam()
  const askedCompany = useSearchParams()?.get('company') ?? null
  const [companies, setCompanies] = useState<Loaded<CompanyWithSites>>(loading())
  const [asOf, setAsOf] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [collapsed, setCollapsed] = useState<string[]>([])
  const [pages, setPages] = useState(1)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  const [dialogProblem, setDialogProblem] = useState<string | null>(null)
  const dialog: OrgDialog | null = asked === 'site' ? 'new-site' : null
  const [making, setMaking] = useState(false)

  const load = useCallback(async () => {
    // gh-b-12: without companies.view the page says so at once and asks nothing (the read answered 403).
    if (adminReads(held, 'companies') === 'held') return setCompanies(failed('problem.forbidden'))
    try {
      setCompanies(loaded(await listCompanies(api, true)))
      setAsOf(new Date().toISOString())
    } catch (error) {
      setCompanies(failed(problemKey(error)))
    }
  }, [api, held])
  useEffect(() => {
    void load()
  }, [load])

  // Taken here after the company one worked in was put away: its Undo came along.
  useAwayFromHere(useCallback(() => void load(), [load]))

  // Stable: the tree's columns are built with it.
  const onToggle = useCallback((id: string, expanded: boolean) => setCollapsed((current) => (expanded ? current.filter((item) => item !== id) : [...new Set([...current, id])])), [])

  const run = async <T,>(work: () => Promise<T>, open: (value: T) => string): Promise<boolean> => {
    setBusy(true)
    setDialogProblem(null)
    try {
      const value = await work()
      router.push(open(value))
      return true
    } catch (error) {
      setDialogProblem(problemKey(error))
      return false
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <CompaniesView
        model={{
          prefix,
          companies,
          asOf,
          can: { manageCompanies: held.has('companies.manage'), viewSites: held.has('sites.view'), manageSites: held.has('sites.manage'), viewCalendars: held.has('calendars.view') },
          currentCompanyId: session.company?.id ?? null,
          query,
          showArchived,
          collapsed,
          pages,
          notice,
          dialog,
          dialogCompanyId: askedCompany,
          busy,
          dialogProblem,
        }}
        actions={{
          onQuery: (next) => {
            setQuery(next)
            setPages(1)
          },
          onShowArchived: setShowArchived,
          onToggle,
          onMore: () => setPages((current) => current + 1),
          onOpen: (path) => router.push(path),
          onRetry: () => {
            setCompanies(loading())
            void load()
          },
          onDialog: (next) => {
            setDialogProblem(null)
            if (!next && asked) router.replace(adminHref(prefix, '/companies'))
          },
          onNewCompany: () => setMaking(true),
          onCreateSite: (draft) => {
            let companyWaits = false
            return run(
              async () => {
                const site = await createSite(api, { companyId: draft.companyId, code: draft.code, name: draft.name.trim(), kind: draft.kind, timezone: draft.timezone, address: siteAddress(draft) })
                // The site stands, whatever becomes of this: its page says that the registered office did not arrive.
                const company = companies.items?.find((entry) => entry.id === draft.companyId)
                if (draft.companyToo && held.has('companies.manage') && company && asksCompanyToo(draft, company)) await editCompany(api, company.id, { version: company.version, address: siteAddress(draft) }).catch(() => (companyWaits = true))
                return site
              },
              (site) => adminHref(prefix, `/companies/${site.companyId}/sites/${site.id}${companyWaits ? '?companyWaits=1' : ''}`),
            )
          },
          onDismissNotice: () => setNotice(null),
        }}
      />
      <NewCompany
        open={held.has('companies.manage') && (making || asked === 'company')}
        onClose={() => {
          setMaking(false)
          if (asked === 'company') router.replace(adminHref(prefix, '/companies'))
        }}
        onChanged={() => void load()}
      />
    </>
  )
}
