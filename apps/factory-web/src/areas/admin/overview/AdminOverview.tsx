'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { DepartmentWork } from '@nexus/factory-domain/production/departments/ready'
import { newIdempotencyKey } from '../../../lib/api/client'
import type { DepartmentAnswer } from '../../../lib/department/model'
import { resetDepartments } from '../../../lib/department/use-departments'
import { useLocale } from '../../../lib/i18n/provider'
import { companyPrefix } from '../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { OFFICE_PAGES } from '../../../shell/nav/office-nav'
import { addDepartment, addReadyDepartments, sayWork, setDepartmentOpen } from '../../products/styles/routing/builder/departments-api'
import { refusalOf } from '../../products/styles/routing/builder/model'
import { listAccounts } from '../connections/api'
import { readAttention, type Attention } from '../security/api'
import type { Read as SecurityRead } from '../security/model'
import { listCompanies, listDevices, listIdentities, listPrinters, listWorkers, privacyOverview } from '../shared/api'
import { problemKey } from '../shared/model'
import { putEmergency, type EmergencySite } from '../shared/emergency/emergency'
import { EmergencyWindow } from '../shared/emergency/view/EmergencyWindow'
import { fillIn, readSetup, type FillBody } from './api'
import { departmentTicks, fillPlanOf, firstTicks, readyOffers, type DepartmentTick } from './fill'
import { POINT_READ, READ_RIGHTS, readyLists, type OverviewFacts, type Read, type ReadName, type SetupNotice } from './model'
import { AdminOverviewView } from './view/AdminOverviewView'
import { DepartmentWindow, type DepartmentDialog, type DepartmentWindowProps } from './view/DepartmentWindow'
import { FillWindow } from './view/FillWindow'

const CHECKING: Read<never> = { state: 'checking' }

/**
 * `/w/<company>/admin` — All settings: "Get the factory ready". Reads what each point rests on, only where the person holds the right (a
 * read they may not make says so instead of failing), and reads it again when the tab comes back into view and after a press here.
 * "Fill in the usual things" shows its list first (FillWindow), then makes it in one command; the departments card ticks, opens, closes
 * and adds one at a time with the departments' own commands.
 */
export function AdminOverview() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const locale = useLocale()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  const [facts, setFacts] = useState<OverviewFacts>({ companies: CHECKING, setup: CHECKING, identities: CHECKING, devices: CHECKING, printers: CHECKING, privacy: CHECKING, accounts: CHECKING, workers: CHECKING })
  // B-W2a-36: Needs attention (any office session; each kind only where the person may read it).
  const [attention, setAttention] = useState<SecurityRead<Attention>>({ state: 'loading' })
  const [ticks, setTicks] = useState<readonly number[] | null>(null)
  const [notice, setNotice] = useState<SetupNotice | null>(null)
  const [filling, setFilling] = useState(false)
  const [dialog, setDialog] = useState<DepartmentDialog | null>(null)
  const [busy, setBusy] = useState(false)
  const [fillProblem, setFillProblem] = useState<string | null>(null)
  const [departmentProblem, setDepartmentProblem] = useState<DepartmentWindowProps['problem']>(null)
  const [numberOf, setNumberOf] = useState<EmergencySite | null>(null)
  const [numberProblem, setNumberProblem] = useState<string | null>(null)
  const router = useRouter()
  const readAttentionList = useCallback(() => {
    readAttention(api).then(
      (value) => setAttention({ state: 'ok', value }),
      (error: unknown) => setAttention({ state: 'failed', problem: problemKey(error) }),
    )
  }, [api])

  /** `quiet`: a read again behind what is shown (no "Checking…" flicker). */
  const readOne = useCallback(
    async (name: ReadName, quiet = false) => {
      const right = READ_RIGHTS[name]
      if (right && !held.has(right)) {
        setFacts((current) => ({ ...current, [name]: { state: 'no-right', need: right } }))
        return
      }
      if (!quiet) setFacts((current) => ({ ...current, [name]: CHECKING }))
      const work: Record<ReadName, () => Promise<unknown>> = {
        companies: () => listCompanies(api),
        setup: () => readSetup(api),
        identities: () => listIdentities(api),
        devices: () => listDevices(api),
        printers: () => listPrinters(api),
        privacy: () => privacyOverview(api),
        accounts: () => listAccounts(api, { provider: 'SDI' }),
        workers: () => listWorkers(api),
      }
      try {
        const value = await work[name]()
        setFacts((current) => ({ ...current, [name]: { state: 'ok', value } }))
      } catch (error) {
        setFacts((current) => ({ ...current, [name]: { state: 'failed', problem: problemKey(error) } }))
      }
    },
    [api, held],
  )

  useEffect(() => {
    const readAll = (quiet: boolean) => {
      readAttentionList()
      for (const name of Object.keys(READ_RIGHTS) as ReadName[]) void readOne(name, quiet)
    }
    readAll(false)
    const onVisible = () => {
      if (document.visibilityState === 'visible') readAll(true)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [readOne, readAttentionList])

  const setup = facts.setup.state === 'ok' ? facts.setup.value : null
  const own = setup?.departments ?? null
  const rows = own?.departments ?? []
  const chosen = ticks ?? firstTicks(rows)
  const plan = setup ? fillPlanOf(setup, chosen) : null

  const openFill = () => {
    setFillProblem(null)
    setFilling(true)
  }
  const fill = async (body: FillBody) => {
    if (busy) return
    setBusy(true)
    setFillProblem(null)
    try {
      const answer = await fillIn(api, body, newIdempotencyKey())
      setFilling(false)
      setTicks(null)
      setNotice({ kind: 'made', answer })
      resetDepartments()
      await readOne('setup', true)
    } catch (error) {
      // Pressed again it makes only what is still missing, also when the first answer was lost.
      setFillProblem(problemKey(error))
      void readOne('setup', true)
    } finally {
      setBusy(false)
    }
  }

  /** The number to call when someone is badly hurt: as it stands ("Yes, right"), or the one typed in its window. */
  const sayNumber = async (site: EmergencySite, number: string, inWindow: boolean) => {
    if (busy) return
    setBusy(true)
    setNumberProblem(null)
    setNotice(null)
    try {
      const saved = await putEmergency(api, site.siteId, number)
      setNumberOf(null)
      setNotice({ kind: 'emergency', name: site.name, number: saved.number })
    } catch (error) {
      if (inWindow) setNumberProblem(problemKey(error))
      else setNotice({ kind: 'problem', key: problemKey(error) })
    } finally {
      await readOne('setup', true)
      setBusy(false)
    }
  }

  /** One act on the departments: its words, then the parts read again (a new kind of work may bring a work centre). */
  const departmentAct = async (act: () => Promise<unknown>, done: { key: string; params?: Record<string, string> }, inWindow: boolean) => {
    if (busy) return
    setBusy(true)
    setDepartmentProblem(null)
    setNotice(null)
    try {
      await act()
      setDialog(null)
      setNotice({ kind: 'said', tone: 'success', ...done })
      resetDepartments()
    } catch (error) {
      const refusal = refusalOf(error)
      if (inWindow) setDepartmentProblem(refusal)
      else setNotice({ kind: 'said', tone: 'danger', ...refusal })
    } finally {
      await readOne('setup', true)
      setBusy(false)
    }
  }

  /** A tick: of a ready department not made yet a choice for "Fill in"; of one that is there, open it again or close it. */
  const tick = (entry: DepartmentTick, on: boolean) => {
    const { row, ready } = entry
    if (row === null) {
      if (ready !== null) setTicks(on ? [...chosen, ready] : chosen.filter((number) => number !== ready))
      return
    }
    void departmentAct(() => setDepartmentOpen(api, row, on), { key: on ? 'manage.done.opened' : 'manage.done.closed', params: { name: entry.dept.shortName } }, false)
  }
  const say = (entry: DepartmentTick, work: DepartmentWork) => {
    const row: DepartmentAnswer | null = entry.row
    if (row) void departmentAct(() => sayWork(api, row, work), { key: 'manage.done.work', params: { name: entry.dept.shortName } }, true)
  }
  const openDialog = (next: DepartmentDialog) => {
    setDepartmentProblem(null)
    setDialog(next)
  }

  return (
    <AdminOverviewView
      model={{
        prefix,
        lists: readyLists(facts, plan?.departments.length ?? 0, prefix, OFFICE_PAGES),
        showAll: false,
        plan,
        departments: own ? { rows: departmentTicks(rows, chosen, locale), may: own.may, busy } : null,
        notice,
        attention,
        logins: { mayMake: held.has('parties.manage'), maySee: held.has('partners.view') },
      }}
      actions={{
        onAttentionRetry: readAttentionList,
        onOpen: (href) => router.push(href),
        onRetry: (point) => void readOne(POINT_READ[point.id]),
        onFill: openFill,
        onNumberRight: (site) => void sayNumber(site, site.number, false),
        onNumberChange: (site) => {
          setNumberProblem(null)
          setNumberOf(site)
        },
        onTick: tick,
        onSay: (entry) => openDialog({ kind: 'work', tick: entry }),
        onAnother: () => openDialog({ kind: 'new' }),
        onDismissNotice: () => setNotice(null),
      }}
    >
      {filling && plan && <FillWindow plan={plan} busy={busy} problem={fillProblem} onClose={() => setFilling(false)} onFill={(body) => void fill(body)} />}
      {numberOf && <EmergencyWindow site={numberOf} busy={busy} problem={numberProblem} onClose={() => setNumberOf(null)} onSave={(number) => void sayNumber(numberOf, number, true)} />}
      {dialog && (
        <DepartmentWindow
          dialog={dialog}
          offers={readyOffers(rows, locale)}
          busy={busy}
          problem={departmentProblem}
          onClose={() => setDialog(null)}
          onAdd={(name, work) => void departmentAct(() => addDepartment(api, name, work), { key: 'manage.done.made', params: { name } }, true)}
          onReady={(number, name) => void departmentAct(() => addReadyDepartments(api, [number]), { key: 'manage.done.made', params: { name } }, true)}
          onWork={say}
        />
      )}
    </AdminOverviewView>
  )
}
