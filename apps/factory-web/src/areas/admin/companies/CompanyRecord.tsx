'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { isApiError } from '../../../lib/api/errors'
import { companyPrefix } from '../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { editCompany, getCompany, type Company, type Site } from '../shared/api'
import { adminHref, adminReads, failed, loaded, loading, problemKey, problemNotice, type Loaded, type Notice } from '../shared/model'
import { AloneSetting } from '../../../lib/alone/AloneSetting'
import { CompanyCalendarsTab } from './calendars/CompanyCalendarsTab'
import { PutAway, useOpenAgain } from '../new-company/PutAway'
import { companyPatch, companyTabOf, fieldToType, countryStopOf, crossingOf, type CompanyDraft, type Crossing } from './model'
import { isStepUpCancelled, useStepUp } from '../shared/step-up'
import { CompanyRecordView } from './view/CompanyRecordView'
// ---- B-TH-269: the docked thread on the company (RecordFrame; Activity's tools in its "⋯") ----
import { OfficeRecordThread } from '../../_shared/record-thread/OfficeRecordThread'

/**
 * `/w/<company>/admin/companies/<id>` (SCR-008 Company record): reads the company and its sites
 * (`GET /org/companies/:id`), saves a form's changed fields with the version read (`PATCH`; a 409 reads it again and
 * says someone else changed it, COL-078), puts it away with its sites and opens it again (../new-company/PutAway), and docks the company's thread beside
 * every tab (B-TH-269: notes only — an admin record has no party, W03; with threads.read). `?tab=legal|sites|defaults|calendars`; the
 * old `activity` lands on Legal & tax with the thread opened. The Calendars tab (B-W2a-59) is its own container
 * (calendars/CompanyCalendarsTab.tsx), mounted only on that tab.
 */
export function CompanyRecord({ companyId }: { companyId: string }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const params = useSearchParams()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  const asked = companyTabOf(params?.get('tab'))
  // B-W2a-59: the Calendars tab is absent without calendars.view (the address falls back to Legal & tax).
  const viewCalendars = held.has('calendars.view')
  const tab = asked === 'calendars' && !viewCalendars ? 'legal' : asked
  const [company, setCompany] = useState<Company | null>(null)
  const [sites, setSites] = useState<Loaded<Site>>(loading())
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [away, setAway] = useState(false)
  const [crossing, setCrossing] = useState<Crossing | null>(null)
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)

  const load = useCallback(async () => {
    // gh-b-12: without companies.view the record says so at once and asks nothing (the read answered 403).
    if (adminReads(held, 'companies') === 'held') {
      setProblem('problem.forbidden')
      setSites(failed('problem.forbidden'))
      return
    }
    try {
      const answer = await getCompany(api, companyId)
      setCompany(answer.company)
      setSites(loaded(answer.sites))
      setProblem(null)
    } catch (error) {
      setProblem(problemKey(error))
      setSites(failed(problemKey(error)))
    }
  }, [api, companyId, held])
  useEffect(() => {
    void load()
  }, [load])

  const openAgain = useOpenAgain(useCallback(() => void load(), [load]))
  const reopen = async () => {
    if (!company || busy) return
    setBusy(true)
    const key = await openAgain({ id: company.id, name: company.tradeName ?? company.legalName, version: company.version })
    setNotice(key ? { key, tone: 'danger' } : null)
    setBusy(false)
  }

  // `?field=reaNumber` (All settings: what the papers of the company still need): the form opens at that field, once.
  const askedField = params?.get('field') ?? null
  const opened = useRef(false)
  useEffect(() => {
    if (!company || !askedField || opened.current) return
    opened.current = true
    const field = document.getElementById(`company-${fieldToType(company, askedField)}`)
    field?.scrollIntoView({ block: 'center' })
    field?.focus({ preventScroll: true })
  }, [company, askedField])

  const save = async (body: Record<string, unknown> & { version: number }, done: string): Promise<boolean> => {
    setBusy(true)
    setNotice(null)
    try {
      setCompany(await guard('stepUp.sentence.country', () => editCompany(api, companyId, body)))
      setNotice({ key: done, tone: 'success' })
      return true
    } catch (error) {
      if (isStepUpCancelled(error)) return false
      const stop = countryStopOf(error)
      if (stop) {
        setNotice({ key: stop, tone: 'warning' })
        return false
      }
      setNotice(problemNotice(error))
      if (isApiError(error) && error.kind === 'conflict') void load()
      return false
    } finally {
      setBusy(false)
    }
  }

  // B-TH-269: the company's thread docked beside every tab (notes only: no party on an admin record, W03), with threads.read (the
  // API asks nothing more of a Company thread); Activity's tools are in its "⋯" (R-ACT).
  const record = company ? { type: 'Company', id: company.id, companyId: company.id } : null
  const mayThread = held.has('threads.read')
  const thread = company && record && mayThread ? <OfficeRecordThread docked record={record} title={`${company.code} · ${company.legalName}`} recordLabel={company.code} party={null} /> : null

  return (
    <>
      <CompanyRecordView
        model={{
          prefix,
          tab,
          company,
          sites,
          problem,
          can: { manageCompanies: held.has('companies.manage'), viewSites: held.has('sites.view'), manageSites: held.has('sites.manage'), viewCalendars, manageCalendars: held.has('calendars.manage') },
          busy,
          notice,
          crossing: crossing?.way ?? null,
          stepUp,
          personId: session.user.id, // B-TH-269
        }}
        alone={tab === 'defaults' && company?.status === 'ACTIVE' ? <AloneSetting companyId={company.id} mayChange={held.has('companies.manage')} /> : null}
        thread={thread}
        calendars={company && tab === 'calendars' ? <CompanyCalendarsTab company={company} sites={sites.items ?? []} prefix={prefix} canManage={held.has('calendars.manage')} /> : null}
        actions={{
          onSave: async (before: CompanyDraft, after: CompanyDraft, fields) => {
            if (!company) return false
            const body = companyPatch(before, after, fields, company.version)
            const way = crossingOf(company, body)
            if (!way) return save(body, 'company.saved')
            // Another law makes its invoices from then on: asked once, then with a fresh code.
            setCrossing({ way, body })
            return false
          },
          onCross: async (yes: boolean) => {
            const asked = crossing
            setCrossing(null)
            return yes && asked ? save({ ...asked.body, countryConfirmed: true }, 'company.saved') : false
          },
          onStepUp: submitStepUp,
          onStepUpClose: cancelStepUp,
          onPutAway: () => setAway(true),
          onOpenAgain: () => void reopen(),
          onNewSite: () => router.push(`${adminHref(prefix, '/companies')}?new=site&company=${encodeURIComponent(companyId)}`),
          onOpen: (path) => router.push(path),
          onRetry: () => {
            setProblem(null)
            setCompany(null)
            void load()
          },
          onDismissNotice: () => setNotice(null),
        }}
      />
      {away && company && <PutAway company={{ id: company.id, name: company.tradeName ?? company.legalName }} onClose={() => setAway(false)} onChanged={() => void load()} />}
    </>
  )
}
