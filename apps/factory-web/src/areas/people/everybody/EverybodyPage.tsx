'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useToast } from '@nexus/ui/components'
import { nameKey } from '@nexus/factory-domain/people/everybody/rules'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { formatDate } from '../../../lib/i18n/format'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { roleNames } from '../../../lib/role-name/role-name'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { useLiveBus } from '../../../shell/live/use-live'
import { useOfficeScope } from '../../../shell/scope/scope-context'
import { changeUser, invite, listRoles, listUsers, setWorkerStatus, signInLink, editWorker } from '../../admin/shared/api'
import { isStepUpCancelled, useStepUp } from '../../admin/shared/step-up'
import { applyMoves } from '../_shared/api'
import {
  addPeople,
  comeBack,
  giveFloorSignIn,
  letChoosePin,
  linkRecord,
  makeRecord,
  newPhone,
  tellPin,
  openLoginAgain,
  printBadges,
  readAddOptions,
  readEverybody,
  readLeaving,
  saveLastDay,
  setDepartments,
  setRecordLanguage,
  stays,
  takeBackAdded,
  takeBackComeBack,
  type AddOptions,
  type BadgePaper,
  type Everybody,
  type LinkAnswer,
  type PinToTell,
  type Person,
} from './api'
import { badgeless, EVENTS, newDraft, NS, problemOf, readNames, shownPeople, showOf, staysAdded } from './model'
import { EverybodyView } from './view/EverybodyView'
import type { Dialog, EverybodyAction, EverybodyModel, OfficeRole } from './view/model'
import { pageTimeZone } from '../../../lib/i18n/clock'

/**
 * The page of People › Everybody (`/w/<company>/people/employees`; `?show=`, `?who=<row>`, `?print=<staff ids>`): one read of everybody,
 * and each act through the route that always did it. An act with a way back is written at once and says its Undo at the foot; a badge
 * code goes from the answer to the paper on the screen and is forgotten with it. The site is the top bar's.
 */
export function EverybodyPage() {
  return (
    <WithMessages namespaces={[NS, 'people', 'admin', 'ds-words']}>
      <Container />
    </WithMessages>
  )
}

const LIVE_WAIT_MS = 1200

function Container() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const scope = useOfficeScope()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const t = useT(NS)
  const locale = useLocale()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const siteId = scope.siteId

  const [all, setAll] = useState<Everybody | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [dialog, setDialogState] = useState<Dialog | null>(null)
  const [busy, setBusy] = useState(false)
  const [dialogProblem, setDialogProblem] = useState<string | null>(null)
  const [options, setOptions] = useState<AddOptions | null>(null)
  const [officeRoles, setOfficeRoles] = useState<readonly OfficeRole[] | null>(null)
  const [papers, setPapers] = useState<EverybodyModel['papers']>(null)
  /** One key for one press of the window's button, kept while the same window stands: sent twice, it is done once. */
  const pressKey = useRef(newIdempotencyKey())
  /** What is said after the paper is closed: an open sheet would hide it. */
  const afterPapers = useRef<(() => void) | null>(null)

  const show = showOf(params?.get('show'))
  const openKey = params?.get('who') ?? null
  const address = useCallback(
    (patch: { readonly show?: string | null; readonly who?: string | null; readonly print?: null; readonly add?: null; readonly team?: null }) => {
      const next = new URLSearchParams(params?.toString() ?? '')
      for (const [name, value] of Object.entries(patch)) {
        if (value === null || value === 'all') next.delete(name)
        else if (value !== undefined) next.set(name, value)
      }
      const text = next.toString()
      router.replace(text ? `${pathname}?${text}` : (pathname ?? ''), { scroll: false })
    },
    [params, pathname, router],
  )

  // ---- the list ----
  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setAll(await readEverybody(api, siteId, signal))
        setProblem(null)
      } catch (error) {
        if (!signal?.aborted) setProblem(isApiError(error) && error.kind === 'forbidden' ? 'problem.forbidden' : 'problem.read')
      }
    },
    [api, siteId],
  )
  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const soon = useCallback(() => {
    timer.current ??= setTimeout(() => {
      timer.current = null
      void load()
    }, LIVE_WAIT_MS)
  }, [load])
  useEffect(() => () => (timer.current ? clearTimeout(timer.current) : undefined), [])
  useLiveBus({ onChange: (change) => ((EVENTS as readonly string[]).includes(change.type) ? soon() : undefined), onReconnect: soon })

  // ---- what the windows offer: read when the first one opens ----
  const readOptions = useCallback(async (): Promise<AddOptions | null> => {
    if (options) return options
    try {
      const answer = await readAddOptions(api)
      setOptions(answer)
      return answer
    } catch {
      return null
    }
  }, [api, options])
  const readRoles = useCallback(() => {
    if (officeRoles || !held.has('roles.view')) return
    listRoles(api).then(
      (roles) => setOfficeRoles(roles.filter((role) => role.audience === 'office').map(({ id, key, name }) => ({ id, key, name }))),
      () => setOfficeRoles([]),
    )
  }, [api, held, officeRoles])

  const setDialog = useCallback((next: Dialog | null) => {
    setDialogState((current) => {
      if (next === null || current === null || next.kind !== current.kind) pressKey.current = newIdempotencyKey()
      return next
    })
    setDialogProblem(null)
  }, [])

  const day = (value: string) => formatDate(`${value}T12:00:00Z`, { locale, timeZone: pageTimeZone() })
  const people = useMemo(() => (all ? shownPeople(all, show, query) : []), [all, show, query])

  // ---- saying it ----
  const print = (badges: readonly BadgePaper[], pins: readonly { readonly workerId: string }[], paperLocale: string, after: (() => void) | null = null) => {
    if (badges.length === 0) return after?.()
    afterPapers.current = after
    setPapers({ badges, locale: paperLocale, signs: pins.map((one) => one.workerId) })
  }
  /** After the papers: the PINs of those who sign with it, to be told. */
  const tell = (pins: readonly PinToTell[]) => (pins.length > 0 ? setDialog({ kind: 'officePin', pins }) : undefined)
  const sayLink = (name: string, answer: LinkAnswer) => {
    if (answer.delivery === 'link' || answer.delivery === 'link_given') return setDialog({ kind: 'link', name, link: answer.link ?? null })
    if (answer.code) return setDialog({ kind: 'phoneCode', name, code: answer.code })
    if (answer.codeGone) return toast(t('said.codeGone', { name }), 'warning')
    toast(t(answer.delivery === 'not_sent' ? 'said.notSent' : 'said.sent', { name }), answer.delivery === 'not_sent' ? 'danger' : 'success')
  }
  const undoOf = (message: string, undo: (key: string) => Promise<unknown>) =>
    doneWithUndo({ message, undo: async (key) => void (await guard('stepUp.sentence.default', () => undo(key))), refusal: (error) => t(problemOf(error)), onAnswer: () => void load() })

  /** Runs one act: the code is asked when the server wants it, the page reads again, a no is said where the person looks. */
  const run = async (sentence: string, work: () => Promise<void>) => {
    setBusy(true)
    setDialogProblem(null)
    try {
      await guard(sentence, work)
      void load()
    } catch (error) {
      if (!isStepUpCancelled(error)) {
        if (dialog) setDialogProblem(problemOf(error))
        else toast(t(problemOf(error)), 'danger')
        if (isApiError(error) && error.kind === 'conflict') void load()
      }
    } finally {
      setBusy(false)
    }
  }

  // ---- the windows open ----
  const ask = async (kind: Extract<EverybodyAction, { type: 'ask' }>['ask'], person: Person) => {
    const today = all?.today ?? ''
    if (kind === 'badge' || kind === 'pin' || kind === 'newPhone') return setDialog({ kind, person })
    if (kind === 'leaves') return setDialog({ kind, person, lastDay: today, facts: null })
    const offered = await readOptions()
    if (kind === 'comeBack') return setDialog({ kind, person, firstDay: today, teamId: '' })
    if (kind === 'team') return setDialog({ kind, person, teamId: person.team?.id ?? '' })
    if (kind === 'departments') return setDialog({ kind, person, chosen: person.departments.map((row) => row.id) })
    if (kind === 'language') return setDialog({ kind, person, locale: person.locale })
    if (kind === 'giveFloor') return setDialog({ kind, person, floorRoleId: offered ? newDraft(offered, null, false).floorRoleId : '' })
    if (kind === 'giveOffice') {
      readRoles()
      return setDialog({ kind, person, email: '', roleId: '' })
    }
    // A staff record of the same name without a floor sign-in: most likely the same person, so it is offered first.
    const match = all?.people.find((one) => one.employeeId !== null && one.floor === null && one.state !== 'LEFT' && nameKey(one.name) === nameKey(person.name)) ?? null
    const [firstName = '', ...rest] = person.name.split(' ')
    setDialog({ kind: 'record', person, firstName, lastName: rest.join(' '), firstDay: today, match })
  }
  const start = async (what: 'add' | 'badges', teamId: string | null = null) => {
    if (!all) return
    if (what === 'badges') return setDialog({ kind: 'badges', chosen: badgeless(all.people).map((person) => person.floor!.workerId).slice(0, 100) })
    const offered = all.mayAdd.records || all.mayAdd.floor ? await readOptions() : { sites: [], departments: [], floorRoles: [] }
    if (!offered) return toast(t('problem.read'), 'danger')
    if (!options) setOptions(offered)
    if (all.mayAdd.office) readRoles()
    const draft = newDraft(offered, siteId, all.mayAdd.office, teamId)
    setDialog({ kind: 'add', draft, read: readNames('', all.people, true) })
  }

  // An old link to a sheet of badges (`?print=<staff ids>`): the window with those people ticked. A badge is made when it is printed.
  const asked = params?.get('print') ?? null
  useEffect(() => {
    if (!asked || !all) return
    const wanted = new Set(asked.split(','))
    setDialog({ kind: 'badges', chosen: all.people.filter((person) => person.may.badge && person.employeeId && wanted.has(person.employeeId)).map((person) => person.floor!.workerId).slice(0, 100) })
    address({ print: null })
  }, [asked, all, address, setDialog])

  // From another page's "Add somebody new…" (`?add=1`, `&team=`): the window is open, with that team.
  const wantsAdd = params?.get('add') === '1'
  const forTeam = params?.get('team') ?? null
  useEffect(() => {
    if (!wantsAdd || !all) return
    address({ add: null, team: null })
    void start('add', forTeam)
    // Once, when the people are read.
  }, [wantsAdd, all !== null])

  // What the last day means for this person, read again for each day chosen.
  const leavesFor = dialog?.kind === 'leaves' && dialog.facts === null && dialog.lastDay !== '' ? `${dialog.person.employeeId}|${dialog.lastDay}` : null
  useEffect(() => {
    if (!leavesFor) return
    const [employeeId, lastDay] = leavesFor.split('|') as [string, string]
    let live = true
    readLeaving(api, employeeId, lastDay).then(
      (facts) => live && setDialogState((current) => (current?.kind === 'leaves' && current.lastDay === lastDay ? { ...current, facts } : current)),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [api, leavesFor])

  // ---- the windows' button ----
  const send = async () => {
    if (!dialog || !all) return
    const key = pressKey.current
    switch (dialog.kind) {
      case 'add': {
        const { draft, read } = dialog
        if (draft.place === 'office') {
          return run('stepUp.sentence.default', async () => {
            const answer = await invite(api, { email: draft.email.trim(), displayName: draft.officeName.trim(), locale, roles: roleBody(draft.roleId) }, key)
            setDialog(null)
            sayLink(draft.officeName.trim(), answer)
          })
        }
        return run('stepUp.sentence.badge', async () => {
          const made = await addPeople(api, { siteId: draft.siteId, people: read.good.map(({ firstName, lastName }) => ({ firstName, lastName })), departmentId: draft.departmentId || null, teamId: draft.teamId || null, floorRoleId: draft.floorRoleId, locale: draft.locale }, key)
          setDialog(null)
          print(made.badges, made.pins, draft.locale, () => {
            tell(made.pins)
            undoOf(t('said.added', { count: made.people.length }), async (undoKey) => {
              await takeBackAdded(api, made.people, false, undoKey)
              // The PINs that are told go with the people: a window that still showed them would tell a dead one.
              setDialogState((open) => (open?.kind === 'officePin' ? null : open))
            })
          })
        })
      }
      case 'takeBack':
        return run('stepUp.sentence.badge', async () => {
          const answer = await takeBackAdded(api, dialog.people.map((person) => ({ employeeId: person.employeeId, workerId: person.floor?.workerId ?? null })), dialog.people.some(staysAdded), key)
          setDialog(null)
          toast(answer.stayed.length > 0 ? t('said.takenBackSome', { count: answer.takenBack, names: answer.stayed.map((one) => one.name).join(', ') }) : t('said.takenBack', { count: answer.takenBack }), 'success')
        })
      case 'badge':
        return run('stepUp.sentence.badge', async () => {
          const { badges, pins } = await printBadges(api, [dialog.person.floor!.workerId], key)
          setDialog(null)
          print(badges, pins, dialog.person.locale, () => {
            tell(pins)
            toast(t('said.badge', { name: dialog.person.name }), 'success')
          })
        })
      case 'badges':
        return run('stepUp.sentence.badge', async () => {
          const { badges, pins } = await printBadges(api, dialog.chosen, key)
          setDialog(null)
          const languages = new Set(all.people.filter((person) => person.floor && dialog.chosen.includes(person.floor.workerId)).map((person) => person.locale))
          print(badges, pins, languages.size === 1 ? [...languages][0]! : locale, () => {
            tell(pins)
            toast(t('said.badges', { count: badges.length }), 'success')
          })
        })
      case 'pin':
        return dialog.person.floor?.badge && !dialog.person.floor.signs ? choose(dialog.person, key) : officePin(dialog.person, false, key)
      case 'leaves':
        return run('stepUp.sentence.default', async () => {
          const leaving = await saveLastDay(api, dialog.person.employeeId!, dialog.lastDay, key)
          setDialog(null)
          const said = t(dialog.lastDay < all.today ? 'said.left' : 'said.leaves', { name: dialog.person.name, day: day(dialog.lastDay) })
          // A last day that has passed is final here: "Came back" is its way back.
          if (dialog.lastDay < all.today) return void toast(said, 'success')
          undoOf(said, (undoKey) => stays(api, { caseId: leaving.id, version: leaving.version }, t('reason.stays'), undoKey))
        })
      case 'comeBack':
        return run('stepUp.sentence.badge', async () => {
          const { person } = dialog
          const back = await comeBack(api, person.employeeId!, { version: person.employeeVersion!, firstDay: dialog.firstDay, teamId: dialog.teamId || null }, key)
          setDialog(null)
          print(back.badges, back.pins, person.locale, () => {
            tell(back.pins)
            undoOf(t(back.floor === 'NEEDED' ? 'said.backNoBadge' : 'said.back', { name: person.name }), (undoKey) => takeBackComeBack(api, person.employeeId!, back.stayId, undoKey))
          })
        })
      case 'team':
        return run('stepUp.sentence.default', async () => {
          const { person, teamId } = dialog
          await applyMoves(api, [{ employeeId: person.employeeId!, teamId: teamId || null }], key)
          setDialog(null)
          undoOf(t('said.team', { name: person.name }), (undoKey) => applyMoves(api, [{ employeeId: person.employeeId!, teamId: person.team?.id ?? null }], undoKey))
        })
      case 'departments':
        return run('stepUp.sentence.default', async () => {
          const { person, chosen } = dialog
          await setDepartments(api, person.employeeId!, chosen, key)
          setDialog(null)
          undoOf(t('said.departments', { name: person.name }), (undoKey) => setDepartments(api, person.employeeId!, person.departments.map((row) => row.id), undoKey))
        })
      case 'language':
        return run('stepUp.sentence.default', async () => {
          const { person } = dialog
          await language(person, dialog.locale)
          setDialog(null)
          toast(t('said.language', { name: person.name }), 'success')
        })
      case 'giveFloor':
        return run('stepUp.sentence.badge', async () => {
          const { badges, pins } = await giveFloorSignIn(api, dialog.person.employeeId!, dialog.floorRoleId, key)
          setDialog(null)
          print(badges, pins, dialog.person.locale, () => {
            tell(pins)
            toast(t('said.badge', { name: dialog.person.name }), 'success')
          })
        })
      case 'giveOffice':
        return run('stepUp.sentence.default', async () => {
          const answer = await invite(api, { email: dialog.email.trim(), displayName: dialog.person.name, locale, roles: roleBody(dialog.roleId) }, key)
          setDialog(null)
          sayLink(dialog.person.name, answer)
        })
      case 'record':
        return run('stepUp.sentence.default', async () => {
          const { person, match } = dialog
          if (match) await linkRecord(api, match.employeeId!, match.employeeVersion!, person.floor!.workerId, key)
          else await makeRecord(api, { workerId: person.floor!.workerId, firstName: dialog.firstName.trim(), lastName: dialog.lastName.trim(), startDate: dialog.firstDay }, key)
          setDialog(null)
          toast(t(match ? 'said.linked' : 'said.record', { name: person.name }), 'success')
        })
      case 'newPhone':
        return run('stepUp.sentence.default', async () => {
          const answer = await newPhone(api, dialog.person.office!.userId, key)
          setDialog(null)
          sayLink(dialog.person.name, answer)
        })
      case 'openLogin':
        return run('stepUp.sentence.default', async () => {
          const answer = await openLoginAgain(api, dialog.person.office!.userId, key)
          setDialog(null)
          if (answer.rolesLeft.length > 0) toast(t('said.rolesLeft', { roles: roleNames(answer.rolesLeft.join(', '), locale) }), 'warning')
          sayLink(dialog.person.name, answer)
        })
      case 'link':
      case 'phoneCode':
      case 'officePin':
        return setDialog(null)
    }
  }
  const roleBody = (roleId: string) => (roleId ? [{ roleId, allCompanies: true, companyIds: [], siteIds: [] }] : [])

  const choose = (person: Person, key: string) =>
    run('stepUp.sentence.pin', async () => {
      await letChoosePin(api, person.floor!.workerId, key)
      setDialog(null)
      toast(t('said.pin', { name: person.name }), 'success')
    })
  const officePin = (person: Person, badgeLost: boolean, key: string) =>
    run('stepUp.sentence.pin', async () => {
      const answer = await tellPin(api, person.floor!.workerId, badgeLost, key)
      setDialog({ kind: 'officePin', pins: [{ name: person.name, pin: answer.pin }] })
    })

  /** The language stands in two places for a person of the floor: the record (papers) and the sign-in (tablets). Who keeps one, sets it. */
  const language = async (person: Person, next: string) => {
    if (person.employeeId && held.has('people.employees.manage')) await setRecordLanguage(api, person.employeeId, person.employeeVersion!, next)
    if (person.floor && held.has('workers.manage')) await editWorker(api, person.floor.workerId, { version: person.floor.version, locale: next })
  }

  // ---- the acts of one press ----
  const now = (what: Extract<EverybodyAction, { type: 'now' }>['now'], person: Person) => {
    const { floor, office, leaving } = person
    const name = person.name
    switch (what) {
      case 'stays':
        return run('stepUp.sentence.default', async () => {
          await stays(api, { caseId: leaving!.caseId, version: leaving!.version }, t('reason.stays'))
          undoOf(t('said.stays', { name }), (key) => saveLastDay(api, person.employeeId!, leaving!.lastWorkingDay, key))
        })
      case 'pauseFloor':
        return run('stepUp.sentence.default', async () => {
          await setWorkerStatus(api, floor!.workerId, 'deactivate', { version: floor!.version })
          undoOf(t('said.paused', { name }), () => setWorkerStatus(api, floor!.workerId, 'reactivate', {}))
        })
      case 'openFloor':
        return run('stepUp.sentence.default', async () => {
          await setWorkerStatus(api, floor!.workerId, 'reactivate', { version: floor!.version })
          undoOf(t(floor!.badge ? 'said.opened' : 'said.openedNoBadge', { name }), () => setWorkerStatus(api, floor!.workerId, 'deactivate', {}))
        })
      case 'pauseOffice':
      case 'openOffice': {
        const pause = what === 'pauseOffice'
        return run('stepUp.sentence.default', async () => {
          await changeUser(api, office!.userId, pause ? 'suspend' : 'reactivate', { version: office!.version })
          undoOf(t(pause ? 'said.paused' : 'said.opened', { name }), () => changeUser(api, office!.userId, pause ? 'reactivate' : 'suspend', { version: office!.version + 1 }))
        })
      }
      case 'closeOffice':
        // Shut for good, as every old account: "Open again" invites them anew with the roles that end here.
        return run('stepUp.sentence.default', async () => {
          await changeUser(api, office!.userId, 'deactivate', { version: office!.version, reason: t('reason.left') })
          toast(t('said.officeClosed', { name }), 'success')
        })
      case 'undoComeBack':
        return run('stepUp.sentence.default', async () => {
          await takeBackComeBack(api, person.employeeId!, person.cameBack!.stayId, newIdempotencyKey())
          toast(t('said.backUndone', { name }), 'success')
        })
      case 'sendAgain':
        // The person joined already: a new sign-in link. Not yet: the same invitation again, with the same roles.
        return run('stepUp.sentence.default', async () => {
          const user = office!.status === 'INVITED' ? await invitedAgain(office!.userId) : await signInLink(api, office!.userId, newIdempotencyKey())
          sayLink(name, user)
        })
    }
  }
  const invitedAgain = async (userId: string): Promise<LinkAnswer> => {
    const user = (await listUsers(api)).find((one) => one.id === userId)
    if (!user) throw new Error('The person is not in the list any more.')
    return invite(
      api,
      { email: user.email, displayName: user.displayName, locale: user.locale, roles: user.roles.map((role) => ({ roleId: role.roleId, allCompanies: role.allCompanies, companyIds: role.companyIds, siteIds: role.siteIds, ...(role.partyIds?.length ? { partyIds: role.partyIds } : {}), ...(role.validTo ? { validTo: role.validTo } : {}) })) },
      newIdempotencyKey(),
    )
  }

  const onAction = (action: EverybodyAction) => {
    switch (action.type) {
      case 'show':
        setQuery('')
        return address({ show: action.show, who: null })
      case 'query':
        return setQuery(action.text)
      case 'open':
        return address({ who: action.key === openKey ? null : action.key })
      case 'dialog':
        return setDialog(action.dialog)
      case 'start':
        return void start(action.start)
      case 'ask':
        return void ask(action.ask, action.person)
      case 'send':
        return void send()
      case 'now':
        return void now(action.now, action.person)
      case 'officePin':
        return void officePin(action.person, true, pressKey.current)
      case 'closePapers': {
        setPapers(null)
        afterPapers.current?.()
        afterPapers.current = null
        return
      }
      case 'retry':
        setProblem(null)
        return void load()
      case 'code':
        return void submitStepUp(action.code)
      case 'cancelCode':
        return cancelStepUp()
    }
  }

  return (
    <EverybodyView
      model={{ prefix: companyPrefix(session.company?.code ?? ''), all, problem, people, show, query, openKey, dialog, busy, dialogProblem, options, officeRoles, papers, stepUp, timeZone: pageTimeZone(), byCustomer: held.has('roles.assign'), register: held.has('people.view') }}
      onAction={onAction}
    />
  )
}
