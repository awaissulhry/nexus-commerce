'use client'

import { useUndo } from '../../../lib/undo/use-undo'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import type { DepartmentWork } from '@nexus/factory-domain/production/departments/ready'
import { newIdempotencyKey } from '../../../lib/api/client'
import type { DepartmentAnswer } from '../../../lib/department/model'
import { resetDepartments } from '../../../lib/department/use-departments'
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import { useLocale } from '../../../lib/i18n/provider'
import { companyPrefix, usesPart } from '../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { navAddresses, OFFICE_NAV, OFFICE_PAGES, officeNavFor } from '../../../shell/nav/office-nav'
import { actsFor, GROUPS, settingsFor, type CardId } from '../../../shell/palette/find-list'
import { NewBrand } from '../../sales/customers/new-brand/NewBrand'
import { BankWindow, type BankOf } from '../new-company/BankWindow'
import { NewCompany } from '../new-company/NewCompany'
import { addDepartment, addReadyDepartments, sayWork, setDepartmentOpen } from '../../products/styles/routing/builder/departments-api'
import { refusalOf } from '../../products/styles/routing/builder/model'
import { readAttention, type Attention, type AttentionItem } from '../security/api'
import { attentionWords } from '../security/view/AttentionSection'
import { putOutsideFiles, readSettingsFacts } from '../settings/api'
import { cardsFor, companiesCard, connectionsCard, floorCard, outsideFilesRow, papersCard, peopleCard, type CardAct, type CardContext, type CardFacts, type CardModel } from '../settings/cards'
import { LoginsCard, type LoginsHandle } from '../settings/LoginsCard'
import type { listCompanies, privacyOverview } from '../shared/api'
import { problemKey } from '../shared/model'
import { putEmergency, type EmergencySite } from '../shared/emergency/emergency'
import { EmergencyWindow } from '../shared/emergency/view/EmergencyWindow'
import { fillIn, switchPackages, type FillBody } from './api'
import { departmentTicks, fillPlanOf, firstTicks, readyOffers, type DepartmentTick, whyNothing } from './fill'
import { POINT_READ, READ_RIGHTS, readyLists, type OverviewFacts, type OverviewViewModel, type Point, type PackagesOf, type Read, type ReadName, type SetupNotice } from './model'
import { putLater } from './later/api'
import { keepPoint, walkMemory } from './next/walk'
import { overviewReads } from './reads'
import { useOfficeScope } from '../../../shell/scope/scope-context'
import { PartsWindow } from '../parts/PartsWindow'
import { readRules } from '../rules/api'
import { changedBySetting } from '../rules/cards'
import { AdminOverviewView } from './view/AdminOverviewView'
import { DepartmentWindow, type DepartmentDialog, type DepartmentWindowProps } from './view/DepartmentWindow'
import { FillWindow } from './view/FillWindow'
import { readsLists } from '../../../lib/i18n/program-lists'
import { scrollWay } from '../../../lib/less-motion/scroll-way'
import { useFirstReads } from '../../../lib/stand-still/FirstRead'

readsLists('admin-security', 'settings-page')

/** The acts of the search that belong to setting up the factory. */
const STARTED_HERE: ReadonlySet<string> = new Set(['newCompany', 'newBrand', 'giveLogin', 'addWorker', 'newPin', 'inviteOffice', 'addTablet', 'addPrinter'])
const CHECKING: Read<never> = { state: 'checking' }
/** What this page keeps of its reads: the points' facts and the cards' (the same reads, once). */
type Facts = CardFacts & { readonly identities: Read<ReadonlyArray<{ domain: string; ready: boolean; status: string }>>; readonly privacy: Read<Awaited<ReturnType<typeof privacyOverview>>>; readonly companies: Read<Awaited<ReturnType<typeof listCompanies>>>; readonly phones: OverviewFacts['phones']; readonly printing: OverviewFacts['printing']; readonly workers: OverviewFacts['workers']; readonly later: OverviewFacts['later'] }
type FactName = ReadName | 'more'
const RIGHTS: Readonly<Record<FactName, string | null>> = { ...READ_RIGHTS, more: null }
const NOTHING_READ: Facts = { companies: CHECKING, setup: CHECKING, identities: CHECKING, devices: CHECKING, printers: CHECKING, printing: CHECKING, privacy: CHECKING, accounts: CHECKING, later: CHECKING, workers: CHECKING, phones: CHECKING, more: CHECKING }
/** What went wrong and stands on a card already is not said a second time. */
const ON_A_CARD: Readonly<Partial<Record<AttentionItem['kind'], CardId>>> = { integrationFailing: 'connections', mailDomain: 'connections', tabletUnseen: 'floor' }

/**
 * `/w/<company>/admin` — Settings: the points to get ready, six cards and every other setting. Reads each fact only where the person holds
 * the right (a read they may not make says so instead of failing), and again when the tab comes back into view and after a press here.
 * "Fill in the usual things" shows its list first (FillWindow), then makes it in one command; the departments card ticks, opens, closes
 * and adds one at a time with the departments' own commands. "New brand…", "New link…" and "Invite…" open the windows of Customers here.
 * "New company…" and the bank account have their windows here too. `?show=points` opens the points, `?show=fill` the usual things, `?new=company` the new company.
 */
export function AdminOverview() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const locale = useLocale()
  const params = useSearchParams()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  const [facts, setFacts] = useState<Facts>(NOTHING_READ)
  const [readAt, setReadAt] = useState(() => new Date())
  // B-W2a-36: what went wrong since (any office session; each kind only where the person may read it).
  const [attention, setAttention] = useState<Attention | null>(null)
  const [attentionRead, setAttentionRead] = useState(false)
  const readsFirst = useFirstReads(!attentionRead || Object.values(facts).some((fact) => fact.state === 'checking'), 2500)
  const [ticks, setTicks] = useState<readonly number[] | null>(null)
  const [notice, setNotice] = useState<SetupNotice | null>(null)
  const [filling, setFilling] = useState(false)
  const [dialog, setDialog] = useState<DepartmentDialog | null>(null)
  const [busy, setBusy] = useState(false)
  const [fillProblem, setFillProblem] = useState<string | null>(null)
  const [departmentProblem, setDepartmentProblem] = useState<DepartmentWindowProps['problem']>(null)
  const [points, setPoints] = useState<boolean | undefined>(params?.get('show') === 'points' ? true : undefined)
  const [brand, setBrand] = useState(false)
  const [company, setCompany] = useState(false)
  const [bank, setBank] = useState<BankOf | null>(null)
  const [logins, setLogins] = useState<LoginsHandle | null>(null)
  const [numberOf, setNumberOf] = useState<EmergencySite | null>(null)
  const [numberProblem, setNumberProblem] = useState<string | null>(null)
  const router = useRouter()
  const { doneWithUndo } = useUndo()
  const laterTurn = useRef<Promise<void>>(Promise.resolve())
  const readAttentionList = useCallback(() => {
    readAttention(api)
      .then(setAttention, () => undefined)
      .finally(() => setAttentionRead(true))
  }, [api])

  /** `quiet`: a read again behind what is shown (no "Checking…" flicker). */
  const readOne = useCallback(
    async (name: FactName, quiet = false) => {
      const right = RIGHTS[name]
      if (right && !held.has(right)) {
        setFacts((current) => ({ ...current, [name]: { state: 'no-right', need: right } }))
        return
      }
      if (!quiet) setFacts((current) => ({ ...current, [name]: CHECKING }))
      const work: Record<FactName, () => Promise<unknown>> = { ...overviewReads(api), more: () => readSettingsFacts(api) }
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
      setReadAt(new Date())
      readAttentionList()
      for (const name of Object.keys(RIGHTS) as FactName[]) void readOne(name, quiet)
    }
    readAll(false)
    const onVisible = () => {
      if (document.visibilityState === 'visible') readAll(true)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [readOne, readAttentionList])

  // ---- the cards: which this person may change something on, each from the facts
  const context = useMemo<CardContext>(() => {
    const can = (right: string) => held.has(right)
    return { can, prefix, opens: navAddresses(officeNavFor(can, OFFICE_NAV)), locale, now: readAt }
  }, [held, prefix, locale, readAt])
  const shown = useMemo(() => new Set(cardsFor(context.can)), [context])
  // The rules that are not the usual ones, beside the settings they stand on (the company's, and the site's of the top bar or the first one).
  const scope = useOfficeScope()
  const ruleSite = (scope.site ?? scope.sites[0])?.id ?? null
  const seesRules = context.opens.has('/admin/rules')
  const companyId = session.company?.id ?? null
  const [rules, setRules] = useState<OverviewViewModel['rules']>(null)
  useEffect(() => {
    if (!seesRules || !companyId) return
    readRules(api, { companyId, siteId: ruleSite }).then(
      (answer) => {
        const changed = answer.rules.filter((rule) => rule.changed).map((rule) => rule.id)
        setRules({ count: changed.length, bySetting: changedBySetting(changed) })
      },
      () => setRules(null),
    )
  }, [api, seesRules, companyId, ruleSite, readAt])
  const makers: Readonly<Record<Exclude<CardId, 'logins'>, () => CardModel>> = {
    companies: () => companiesCard(facts, context),
    people: () => peopleCard(facts, context),
    connections: () => connectionsCard(facts, context),
    papers: () => papersCard(facts, context),
    floor: () => floorCard(facts, context),
  }
  const seesLogins = shown.has('logins') && held.has('partners.view')
  const cards = [...shown].flatMap((id) => (id === 'logins' ? (seesLogins && logins ? [{ ...logins.card, rows: [...logins.card.rows, ...outsideFilesRow(facts.more, context)] }] : []) : [makers[id]()])).filter((card) => card.rows.length > 0)
  // "Find a setting…" also finds what is started here: a company, a person, a login, a tablet.
  const find = useMemo(() => [...settingsFor(context.can, session.company?.id ?? null, (part) => usesPart(session, part)), ...actsFor(context.can).filter((act) => STARTED_HERE.has(act.id))], [context, session])
  // A page with a card stands on the card; a person without the card finds the page in the list.
  const others = [...GROUPS.map((id) => ({ id, entries: find.filter((entry) => entry.listed && !entry.off && entry.place === id) }))].filter((group) => group.entries.length > 0)
  const rest = find.filter((entry) => entry.listed && !entry.off && !(GROUPS as readonly string[]).includes(entry.place) && !shown.has(entry.place as CardId))
  if (rest.length > 0) {
    const app = others.find((group) => group.id === 'app')
    if (app) app.entries = [...rest, ...app.entries]
    else others.push({ id: 'app', entries: rest })
  }
  const wrong = attention?.items.filter((item) => !(ON_A_CARD[item.kind] && shown.has(ON_A_CARD[item.kind]!))) ?? []
  const settingsWords = createTranslator(locale, CATALOGUE[locale]['settings-page'] ?? {})
  const securityWords = createTranslator(locale, CATALOGUE[locale]['admin-security'] ?? {})

  const act = (press: CardAct) => {
    if (press.kind === 'login') logins?.act(press)
    else if (press.kind === 'fill') openFill()
    else if (press.kind === 'bank') setBank({ id: press.companyId, name: press.name })
    else if (press.kind === 'outsideFiles') void outsideFiles(press.allowed)
    else {
      setPoints(true)
      requestAnimationFrame(() => document.getElementById('departments')?.scrollIntoView({ behavior: scrollWay(), block: 'center' }))
    }
  }

  const setup = facts.setup.state === 'ok' ? facts.setup.value : null
  const own = setup?.departments ?? null
  const rows = own?.departments ?? []
  const chosen = ticks ?? firstTicks(rows)
  const plan = setup ? fillPlanOf(setup, chosen) : null

  const openFill = () => {
    setFillProblem(null)
    setFilling(true)
  }
  // `?show=fill` (a site that has nothing yet): the list of the usual things at once, as soon as it was read.
  const asksFill = params?.get('show') === 'fill' && plan !== null
  useEffect(() => {
    if (asksFill) setFilling(true)
  }, [asksFill])
  /** The window closes, and the address no longer asks for it: a reload would open it again. */
  const closeFill = () => {
    setFilling(false)
    if (params?.get('show') === 'fill') router.replace(`${prefix}/admin`)
  }
  const fill = async (body: FillBody) => {
    if (busy) return
    setBusy(true)
    setFillProblem(null)
    try {
      const answer = await fillIn(api, body, newIdempotencyKey())
      closeFill()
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

  /** The customers of a company can ask for a package: on with one press, and back from the message. */
  const packages = async (company: PackagesOf, on: boolean) => {
    if (busy) return
    setBusy(true)
    try {
      await switchPackages(api, company.companyId, on, newIdempotencyKey())
      setNotice({ kind: 'packages', on, companyId: company.companyId, name: company.name })
    } catch (error) {
      setNotice({ kind: 'problem', key: problemKey(error) })
    } finally {
      await readOne('setup', true)
      setBusy(false)
    }
  }

  /** Files from customers and suppliers: the Owner's one press, and its way back. */
  const outsideFiles = async (allowed: boolean) => {
    if (busy) return
    setBusy(true)
    try {
      await putOutsideFiles(api, allowed, newIdempotencyKey())
      doneWithUndo({ message: settingsWords(allowed ? 'files.saidYes' : 'files.saidNo'), undo: (key) => putOutsideFiles(api, !allowed, key), onAnswer: () => void readOne('more', true) })
    } catch (error) {
      setNotice({ kind: 'problem', key: problemKey(error) })
    } finally {
      await readOne('more', true)
      setBusy(false)
    }
  }

  /** "Later" and back: seen at once, kept on the server for this person alone. */
  const later = async (point: Point, on: boolean) => {
    if (facts.later.state !== 'ok') return
    const { ids, may } = facts.later.value
    const next = { ids: [...ids.filter((id) => id !== point.id), ...(on ? [point.id] : [])], may }
    setFacts((known) => ({ ...known, later: { state: 'ok', value: next } }))
    // One after the other: two quick presses would both write over the same version, and the second would be refused.
    const mine = (laterTurn.current = laterTurn.current.then(() => putLater(api, point.id, on)).then(
      () => undefined,
      (error: unknown) => setNotice({ kind: 'problem', key: problemKey(error) }),
    ))
    await mine
    if (laterTurn.current === mine) await readOne('later', true)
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
        now: readAt.toISOString(),
        lists: readyLists(facts, plan?.departments.length ?? 0, prefix, OFFICE_PAGES, locale),
        points: held.has('companies.view'),
        readsFirst,
        showPoints: points,
        plan,
        departments: own ? { rows: departmentTicks(rows, chosen, locale), may: own.may, busy } : null,
        cards,
        others,
        rules,
        find,
        newBrand: held.has('parties.manage'),
        notice,
        attention:
          wrong.length > 0
            ? {
                count: wrong.length,
                critical: wrong.some((item) => item.severity === 'critical'),
                first: attentionWords(wrong[0]!, securityWords, locale),
                href: wrong.length > 1 && context.opens.has('/admin/security') ? `${prefix}/admin/security#attention` : `${prefix}${wrong[0]!.href}`,
              }
            : null,
      }}
      actions={{
        onRetry: (point) => void readOne(POINT_READ[point.id]),
        onFill: openFill,
        onNumberRight: (site) => void sayNumber(site, site.number, false),
        onNumberChange: (site) => {
          setNumberProblem(null)
          setNumberOf(site)
        },
        onPackages: (company, on) => void packages(company, on),
        onGo: (point) => point.action && keepPoint(walkMemory(), prefix, { id: point.id, href: point.action.href }),
        ...(facts.later.state === 'ok' && facts.later.value.may ? { onLater: (point: Point, on: boolean) => void later(point, on) } : {}),
        onTick: tick,
        onSay: (entry) => openDialog({ kind: 'work', tick: entry }),
        onAnother: () => openDialog({ kind: 'new' }),
        onDismissNotice: () => setNotice(null),
        onPoints: setPoints,
        onOpen: (href) => router.push(href),
        onNewBrand: () => setBrand(true),
        cards: {
          onAct: act,
          onAdd: (card) => {
            if (card !== 'companies') return false
            setCompany(true)
            return true
          },
        },
      }}
    >
      {seesLogins && <LoginsCard context={context} onReady={setLogins} />}
      {held.has('parties.manage') && <NewBrand open={brand} onClose={() => setBrand(false)} onChanged={() => logins?.again()} />}
      {params?.get('show') === 'parts' && held.has('companies.view') && <PartsWindow onClose={() => router.replace(`${prefix}/admin`)} />}
      {held.has('companies.manage') && (
        <NewCompany
          open={company || params?.get('new') === 'company'}
          onClose={() => {
            setCompany(false)
            if (params?.get('new') === 'company') router.replace(`${prefix}/admin`)
          }}
          onChanged={() => {
            for (const name of ['companies', 'setup', 'more'] as const) void readOne(name, true)
          }}
        />
      )}
      {bank && <BankWindow company={bank} undo onClose={() => setBank(null)} onSaved={() => void readOne('more', true)} />}
      {filling && setup && plan && <FillWindow plan={plan} nothing={whyNothing(setup, chosen)} busy={busy} problem={fillProblem} onClose={closeFill} onFill={(body) => void fill(body)} />}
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
