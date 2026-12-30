'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { companyPrefix } from '../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { whenRead } from '../../../lib/when-read'
import { CallPhones } from '../../production/calls/phones/CallPhones'
import { changeUser, createWorker, invite, issueBadge, listCompanies, listRoles, listUsers, listWorkers, setWorkerStatus, type Role, type User, type SavedWorker, type Worker } from '../shared/api'
import { runBulk, type BulkResult } from '../shared/bulk'
import { bulkNotice } from '../shared/reach'
import { adminHref, failed, loaded, loading, problemKey, type Loaded, type Notice, type ScopeOption } from '../shared/model'
import { isStepUpCancelled, useStepUp } from '../shared/step-up'
import type { RevealModel } from '../shared/view/OneTimeReveal'
import { FLOOR_BAR, OFFICE_BAR, tileAddressOf, usersQueryOf, type UsersAddress } from './bar' // N33
import { endOfDay, isPartnerUser, PARTNER_TILES } from './partners/model'
import { usePartnersAudience } from './partners/use-partners'
import { badgeAtOnce, FLOOR_TILES, inviteByHand, invitees, inviteWent, OFFICE_TILES, type Audience, type FloorAction, type FloorTile, type InviteDraft, type InviteResult, type OfficeAction, type OfficeTile, type SiteOption, type UsersDialog, type WorkerDraft } from './model'
import { UsersView } from './view/UsersView'
import { readAlone } from '../../../lib/alone/api'

/**
 * `/w/<company>/admin/users` (SCR-010): reads the office people (`GET /auth/users`), the floor workers
 * (`GET /auth/floor/workers`), the roles (names, grains, the invite's cards) and the companies with their sites (where a
 * role applies, the worker's site). Invites one person per call (each with its Idempotency-Key, so a retry never mails
 * twice) after a fresh code; adds a floor worker; runs a bulk action as one call per person (`POST /auth/users/:id/
 * suspend|reactivate|deactivate`, `POST /auth/floor/workers/:id/deactivate|reactivate`: the API has no bulk route).
 * `?audience=floor` opens the floor list, `?tile=` and `?f=` (N33) are its tile and its filter bar; `?new=invite` the invite, `&for=` what the person
 * is needed for (./model roleInvitedFor).
 */
export function UsersPage() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const params = useSearchParams()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  const can = {
    viewUsers: held.has('users.view'),
    invite: held.has('users.invite'),
    assign: held.has('roles.assign'),
    viewWorkers: held.has('workers.view'),
    manageWorkers: held.has('workers.manage'),
    workerRoles: held.has('workers.roles'),
    suspend: held.has('users.suspend'),
    reactivate: held.has('users.reactivate'),
    deactivate: held.has('users.deactivate'),
    writeLetter: held.has('privacy.manage'),
    credentials: held.has('workers.credentials'),
  }
  // N33: the list, its tile and its filter bar are the address (`bar.ts`), so a filtered list can be shared and Back works.
  const audience: Audience = params?.get('audience') === 'partners' && held.has('partners.view') ? 'partners' : params?.get('audience') === 'floor' || !can.viewUsers ? 'floor' : 'office'
  const address = tileAddressOf(params, audience === 'partners' ? PARTNER_TILES : audience === 'floor' ? FLOOR_TILES : OFFICE_TILES)
  const tile = address.tile === 'all' ? null : (address.tile as OfficeTile | FloorTile)
  const go = (next: Partial<UsersAddress<Audience>>) => {
    const query = usersQueryOf({ audience, ...address, ...next }, can.viewUsers ? 'office' : 'floor')
    router.replace(`${adminHref(prefix, '/users')}${query ? `?${query}` : ''}`, { scroll: false })
  }
  const [users, setUsers] = useState<Loaded<User>>(loading())
  // B-W2b-180: the people of the partner organisations (audience PARTNER) are the Partners audience, never office people.
  const [partnerUsers, setPartnerUsers] = useState<Loaded<User>>(loading())
  const [workers, setWorkers] = useState<Loaded<Worker>>(loading())
  const [roles, setRoles] = useState<Role[] | null>(null)
  const [companies, setCompanies] = useState<ScopeOption[]>([])
  const [sites, setSites] = useState<SiteOption[] | null>(null)
  const [query, setQuery] = useState('')
  const [pages, setPages] = useState(1)
  const [asOf, setAsOf] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  const [dialogProblem, setDialogProblem] = useState<string | null>(null)
  const [inviteResults, setInviteResults] = useState<InviteResult[] | null>(null)
  const [workerMade, setWorkerMade] = useState<SavedWorker | null>(null)
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  // One Idempotency-Key per invitee for as long as the dialog is open: a retry after a refusal never mails twice.
  const inviteKeys = useRef(new Map<string, string>())
  // owr-b-95: the links to give by hand, while the invite window is open (a press again answers link_given): never kept.
  const inviteLinks = useRef(new Map<string, string>())
  const inviteCodes = useRef(new Map<string, string>())
  const workerKey = useRef<string | null>(null)
  /** The badge of the worker just added, and the PIN of who signs with it: each is shown once, the PIN after the badge. */
  const [reveal, setReveal] = useState<RevealModel | null>(null)
  const badgeKey = useRef<string | null>(null)
  const signerPin = useRef<string | null>(null)
  // "Add a worker" starts with the first site, so it opens when they are read.
  const dialog: UsersDialog | null = params?.get('new') === 'invite' ? 'invite' : params?.get('new') === 'worker' ? whenRead<UsersDialog>('add-worker', sites) : null

  const load = useCallback(async () => {
    const reads: Array<Promise<void>> = []
    if (held.has('users.view'))
      reads.push(
        listUsers(api).then(
          (items) => {
            setUsers(loaded(items.filter((user) => !isPartnerUser(user))))
            setPartnerUsers(loaded(items.filter(isPartnerUser)))
          },
          (error: unknown) => {
            setUsers(failed(problemKey(error)))
            setPartnerUsers(failed(problemKey(error)))
          },
        ),
      )
    else {
      // gh-b-18 (S2's visual review V01-P21, P1): without users.view the office and partner lists say why at once — before, they
      // stayed "Loading…" over grey rows for ever (Sales, Planner); nothing is asked (owr-a-gh10's shape).
      setUsers(failed('problem.forbidden'))
      setPartnerUsers(failed('problem.forbidden'))
    }
    if (held.has('workers.view'))
      reads.push(
        listWorkers(api).then(
          (items) => setWorkers(loaded(items)),
          (error: unknown) => setWorkers(failed(problemKey(error))),
        ),
      )
    else setWorkers(failed('problem.forbidden')) // gh-b-18: the same for the floor workers without workers.view
    if (held.has('roles.view')) reads.push(listRoles(api).then(setRoles, () => setRoles(null)))
    if (held.has('companies.view'))
      reads.push(
        listCompanies(api).then(
          (items) => {
            setCompanies(items.map((company) => ({ id: company.id, name: company.legalName, sites: company.sites.map((site) => ({ id: site.id, name: site.name })) })))
            setSites(items.flatMap((company) => company.sites.filter((site) => site.status === 'ACTIVE').map((site) => ({ id: site.id, name: site.name, companyId: company.id }))))
          },
          () => setSites((now) => now ?? []),
        ),
      )
    else setSites([])
    await Promise.all(reads)
    setAsOf(new Date().toISOString())
  }, [api, held])
  useEffect(() => {
    void load()
  }, [load])
  const partners = usePartnersAudience({ api, permissions: session.permissions, prefix, users: partnerUsers, query, address, onAddress: go, guard, reload: () => void load() })

  const closeDialog = () => {
    setDialogProblem(null)
    setInviteResults(null)
    setWorkerMade(null)
    inviteKeys.current.clear()
    inviteLinks.current.clear()
    inviteCodes.current.clear()
    workerKey.current = null
    badgeKey.current = null
    if (dialog) go({})
  }

  const onInvite = async (draft: InviteDraft): Promise<boolean> => {
    setBusy(true)
    setDialogProblem(null)
    // B-W2b-180: "until" ends every role of the invite at the end of that day (the site's zone).
    const until = draft.until ? { validTo: endOfDay(draft.until) } : {}
    const roleInputs = draft.roleIds.map((roleId) => ({ roleId, allCompanies: draft.scope.allCompanies, companyIds: draft.scope.allCompanies ? [] : draft.scope.companyIds, siteIds: draft.scope.allCompanies ? [] : draft.scope.siteIds, ...until }))
    const results: InviteResult[] = []
    try {
      for (const person of invitees(draft)) {
        const email = person.email.trim()
        const key = inviteKeys.current.get(email.toLowerCase()) ?? newIdempotencyKey()
        inviteKeys.current.set(email.toLowerCase(), key)
        try {
          const answer = await guard('stepUp.sentence.invite', () => invite(api, { email, displayName: person.name.trim(), locale: draft.locale, roles: roleInputs }, key))
          if (answer.link) inviteLinks.current.set(email.toLowerCase(), answer.link)
          if (answer.code) inviteCodes.current.set(email.toLowerCase(), answer.code)
          const code = answer.code ?? (answer.delivery === 'already_sent' ? inviteCodes.current.get(email.toLowerCase()) : undefined)
          const codeGone = answer.codeGone === true && !code
          // Nothing went, or its code is lost: the next press is a new invitation, not a repeat of this one.
          if (codeGone || answer.delivery === 'not_sent') inviteKeys.current.delete(email.toLowerCase())
          const link = answer.link ?? (answer.delivery === 'link_given' ? inviteLinks.current.get(email.toLowerCase()) : undefined)
          results.push({ email, outcome: answer.delivery, ...(link ? { link } : {}), ...(code ? { code } : {}), ...(codeGone ? { codeGone } : {}), ...(answer.because === 'BLOCKED_ADDRESS' ? { blocked: true } : {}) })
        } catch (error) {
          if (isStepUpCancelled(error)) throw error
          results.push({ email, outcome: 'refused', problem: isApiError(error) && error.kind === 'conflict' && problemKey(error) !== 'user.held.moneyFurther' ? 'users.invite.exists' : problemKey(error) })
        }
      }
    } catch (error) {
      if (!isStepUpCancelled(error)) setDialogProblem(problemKey(error))
      setBusy(false)
      return false
    }
    setBusy(false)
    void load()
    // owr-b-94: "sent" only when every link reached the mail; a not-sent one stays in the dialog's results with why.
    // owr-b-95: a link to give by hand keeps the window open too, so it can be copied.
    // The same for a code to tell: it is shown once.
    if (results.every(inviteWent) && !results.some((result) => inviteByHand(result) || result.code || result.codeGone)) {
      setNotice({ key: 'users.invite.done', tone: 'success', params: { count: results.length } })
      closeDialog()
      return true
    }
    setInviteResults(results)
    return false
  }

  const onAddWorker = async (draft: WorkerDraft): Promise<boolean> => {
    setBusy(true)
    setDialogProblem(null)
    workerKey.current ??= newIdempotencyKey()
    try {
      // "I work here too", of an Owner who is alone in a company that switched it on: the worker and the login are one person from the start.
      const site = draft.self ? (sites ?? []).find((entry) => entry.id === draft.siteId) : undefined
      const self = site ? await readAlone(api, site.companyId).then((alone) => alone.joinsNew, () => false) : false
      const worker = await guard('stepUp.sentence.workerRoles', () =>
        createWorker(api, { ...(self ? { userId: session.user.id } : {}), siteId: draft.siteId, displayName: draft.displayName.trim(), locale: draft.locale, ...(draft.employeeCode.trim() ? { employeeCode: draft.employeeCode.trim() } : {}), ...(draft.roleIds.length ? { roleIds: draft.roleIds } : {}) }, workerKey.current!),
      )
      setWorkerMade(worker)
      void load()
      // A new worker needs their badge next, so it is made with the same press. What a person must read first (the same name twice, a language
      // that waits for its letter) keeps its window, with the badge as the button.
      if (badgeAtOnce(worker, can)) await badgeFor(worker)
      return true
    } catch (error) {
      if (!isStepUpCancelled(error)) setDialogProblem(problemKey(error))
      return false
    } finally {
      setBusy(false)
    }
  }

  /**
   * The badge of the worker just added. With it they choose a PIN of their own at the tablet (auth/floor/first-pin); who signs with the PIN
   * hears theirs right after the badge.
   */
  const onMakeBadge = async (): Promise<void> => {
    if (workerMade && !busy) await badgeFor(workerMade)
  }
  const badgeFor = async (made: SavedWorker): Promise<void> => {
    setBusy(true)
    setDialogProblem(null)
    badgeKey.current ??= newIdempotencyKey()
    try {
      const answer = await guard('stepUp.sentence.badge', () => issueBadge(api, made.id, badgeKey.current!))
      badgeKey.current = null
      // The answer of the first press got lost on its way: nobody has that code. The person stays without a badge here, and the next press makes a new one.
      if (answer.code === null || (answer.signs && answer.pin === null)) return setDialogProblem('reveal.repeat')
      signerPin.current = answer.signs ? answer.pin : null
      setWorkerMade({ ...made, badge: answer.badge, hasPin: answer.signs })
      setReveal({ kind: 'badge', value: answer.code, printed: answer.printed, owner: made.displayName })
    } catch (error) {
      if (!isStepUpCancelled(error)) setDialogProblem(problemKey(error))
    } finally {
      setBusy(false)
    }
  }
  /** True: there is nothing more to show, and the window of the new worker closes. */
  const onRevealClose = (): boolean => {
    const pin = signerPin.current
    signerPin.current = null
    const owner = reveal?.owner ?? ''
    if (reveal?.kind === 'badge' && pin !== null) {
      setReveal({ kind: 'pin', value: pin, owner })
      return false
    }
    // "Can start" is said only when it is true: without a role the tablet has nothing for them.
    if (workerMade && workerMade.roles.length === 0) setNotice({ key: 'users.worker.canSignIn.noRole', tone: 'warning', params: { name: owner } })
    else setNotice({ key: `users.worker.canSignIn.${reveal?.kind === 'pin' ? 'told' : 'chooses'}`, tone: 'success', params: { name: owner } })
    setReveal(null)
    void load()
    return true
  }

  /** A bulk run: one call per row, one after the other (one code covers them); its ONE notice; the list read again. */
  const runRows = async <T,>(rows: readonly T[], sentence: string, call: (row: T) => Promise<unknown>, done: (result: BulkResult<T>) => Notice): Promise<boolean> => {
    setBusy(true)
    setDialogProblem(null)
    try {
      const result = await runBulk(rows, (row) => guard(sentence, () => call(row)))
      setNotice(done(result))
      return true
    } catch (error) {
      if (!isStepUpCancelled(error)) setDialogProblem(problemKey(error))
      return false
    } finally {
      setBusy(false)
      void load()
    }
  }
  const onOfficeBulk = (action: OfficeAction, rows: readonly User[], reason: string) =>
    runRows(
      rows,
      `stepUp.sentence.${action}`,
      (user) => changeUser(api, user.id, action, { version: user.version, ...(reason ? { reason } : {}) }),
      (result) => bulkNotice(result, action === 'suspend' ? 'users.bulk.done.suspend' : action === 'reactivate' ? 'users.bulk.done.reactivate' : 'users.bulk.done.deactivate', (user) => user.displayName),
    )
  const onFloorBulk = (action: FloorAction, rows: readonly Worker[], reason: string) =>
    runRows(
      rows,
      'stepUp.sentence.default',
      (worker) => setWorkerStatus(api, worker.id, action, { version: worker.version, ...(reason ? { reason } : {}) }),
      (result) => bulkNotice(result, action === 'deactivate' ? 'users.bulk.done.workerDeactivate' : 'users.bulk.done.workerReactivate', (worker) => worker.displayName),
    )

  return (
    <>
    {/* Which of these people's phones ring when somebody needs help. */}
    {audience === 'floor' ? <CallPhones siteId={null} siteName={null} prefix={prefix} /> : null}
    <UsersView
      model={{ prefix, audience, users, workers, roles, companies, sites: sites ?? [], tile, f: address.f, query, pages, asOf, me: session.user.id, meName: session.user.displayName, can, notice, dialog, busy, dialogProblem, inviteResults, inviteFor: params?.get('for') ?? null, workerMade, reveal, stepUp, partners: partners.model }}
      actions={{
        onAudience: (next) => {
          go({ audience: next, tile: 'all', f: '' })
          setPages(1)
        },
        onTile: (next) => {
          go((audience === 'floor' ? FLOOR_BAR : OFFICE_BAR).view(address, next ?? 'all'))
          setPages(1)
        },
        onBar: (term) => {
          go((audience === 'floor' ? FLOOR_BAR : OFFICE_BAR).change(address, term))
          setPages(1)
        },
        onQuery: (next) => {
          setQuery(next)
          setPages(1)
        },
        onMore: () => setPages((current) => current + 1),
        onOpen: (href) => router.push(href),
        onRetry: () => {
          setUsers(loading())
          setWorkers(loading())
          void load()
        },
        onDialog: (next) => {
          if (!next) closeDialog()
        },
        onInvite,
        onAddWorker,
        onMakeBadge: () => void onMakeBadge(),
        onRevealClose,
        onOfficeBulk,
        onFloorBulk,
        onBulkClose: () => setDialogProblem(null),
        onStepUp: (code) => void submitStepUp(code),
        onStepUpClose: cancelStepUp,
        onDismissNotice: () => setNotice(null),
        partners: partners.actions,
      }}
    />
    </>
  )
}
