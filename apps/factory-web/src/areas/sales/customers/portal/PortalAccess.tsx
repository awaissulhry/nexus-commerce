'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation' // F-SA-274; F-CA-fx5: + the address leaves `?invite=`
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { recordAddress } from '../../../../lib/records/record-links'
import { companyPrefix } from '../../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import type { Translate } from '../../../../lib/i18n/messages'
import { writeHref } from '../../../admin/privacy/model'
import type { RulesMissing } from '../new-brand/model'
import { useAskToPublish } from '../new-brand/use-ask-to-publish'
import { useLiveBus } from '../../../../shell/live/use-live'
import { OFFICE_PAGES } from '../../../../shell/nav/office-nav'
import { isStepUpCancelled, useStepUp } from '../../../admin/shared/step-up'
import {
  askPartner,
  cancelRequest,
  changePartnerPerson,
  changePartnerStatus,
  changeSettings,
  getPortalAccess,
  invitePartner,
  listRequests,
  portalPasswordLink,
  portalSignInLink, // glitch hunt C1
  resendInvitation,
  revokeInvitation,
  type Invited, // glitch hunt C1–C2
  type PartnerPerson,
  type PortalAccess as Access,
} from '../../../admin/users/partners/api'
import { dayOf, endOfDay, inviteBody, opensPortal, partnerCan, partnerChangeOf, partnerProblem, personBody, portalAddress, settingsBody, signedInOf, type PartnerInviteDraft, type RowAction } from '../../../admin/users/partners/model'
import { openPreview } from '../../../admin/users/partners/preview'
import { limitsApply, productionPreviewAddress } from './limits/model' // F-PR-07
import { useLimits } from './limits/use-limits' // F-PR-07
import type { PortalAccessActions, PortalAccessModel, PortalDialog, PortalNotice, PortalSide, RequestRow } from './model'
import { queryWithoutInvite } from './model' // F-CA-fx5 (walk W-11)
import { invitedNotice, resendNotice } from './mail-off' // glitch hunt C1–C2
import { PORTAL_PARTS, PortalAccessView, type PortalPart } from './view/PortalAccessView' // F-SA-274: + the parts
import type { PortalFace } from './design' // owr-s2-10b step 2 (O9)
import { pictureReader } from '../../../../lib/record-picture/api' // owr-s2-19 step 1: the waits' order pictures (the ONE batch read)
import { readBeforeOrderCounts } from '../record/quotes-tab/api' // owr-s4-f3 (PRODUCTS row 14): the offers count (the page's ONE count read)
import { ordersOfParty, readCustomerWaits, type CustomerWaitOrder, type CustomerWaits } from './waits' // owr-s2-19 step 1 (O9)

const SENTENCE: Readonly<Record<RowAction, string>> = {
  resend: 'stepUp.sentence.invite',
  revoke: 'stepUp.sentence.invite',
  suspend: 'stepUp.sentence.status',
  reactivate: 'stepUp.sentence.status',
  deactivate: 'stepUp.sentence.status',
}

/**
 * The Portal access tab of a customer (`/w/<company>/sales/customers/<id>?tab=portal`) and of a supplier
 * (`/w/<company>/purchasing/suppliers/<id>?tab=portal`), mounted through the party record's `portal` slot: reads the
 * party's portal (`GET /partners/:partyId`: switch, limits, roles, people) and its open requests (`GET /partners/:partyId/
 * tasks`), each on its own; every change after a fresh code when the API asks (A1 §3.10), with the version read (a 409
 * reads again); an invitation keeps ONE Idempotency-Key while its dialog is open (a retry never mails twice). Live: the
 * party's partner events read the tab again; a sign-in names the person in the live line; a request's events read the
 * requests again.
 * F-PR-07: for a customer, the production limits card (`limits/use-limits.ts`): its own reads (the card, who may supervise, the
 * freeze points), Apply after a fresh code, the freeze dialog; "Open My production as …" previews `/p/<code>/production`.
 */
/**
 * F-SA-274: `parts` — what this mount draws (a customer's Portal settings draws its own; default every part); an address
 * `?invite=<e-mail>&inviteName=` opens the invitation filled in, once (People & addresses, through usePortalAccess below).
 * F-CA-229 (customer People & addresses ca-w2 W2.5): the e-mail tags between contacts and portal people went — People draws ONE row
 * per person (cu/record/people).
 */
export function PortalAccess({ side, party, parts, face }: { side: PortalSide; party: { id: string; name: string; companyId: string | null }; parts?: readonly PortalPart[]; face?: PortalFace /* owr-s2-10b step 2 (O9) */ }) {
  // F-CA-102 (customer People & addresses, lane ca-; 13-backend §3; Z13): the container's state and acts live in usePortalAccess (below,
  // moved as is) so People & addresses opens the same windows in place; this mount draws them with the tab's view, as before.
  // owr-s2-19 step 1 (O9): the design face reads what waits on the customer (owr-s2-9c's read) for its "Asks that wait for the customer".
  const { model, actions } = usePortalAccess({ side, party, parts, waits: face === 'design' && side === 'customers' })
  return <PortalAccessView parts={parts} model={model} actions={actions} face={face} />
}

/** F-CA-102: what a mount of the portal container asks — its side, the party, the parts it draws; `enabled` false reads nothing (absent: on). */
export interface PortalAccessInput {
  readonly side: PortalSide
  readonly party: { id: string; name: string; companyId: string | null }
  readonly parts?: readonly PortalPart[] | undefined
  /** F-CA-102: a mount that is not shown yet (People & addresses on another tab) reads and listens to nothing. Absent: on. */
  readonly enabled?: boolean | undefined
  /** owr-s2-19 step 1 (O9): read what waits on the customer per open order (the customer's Portal settings, design face). Absent: no read. */
  readonly waits?: boolean | undefined
}

/**
 * F-CA-102 (moved as is from PortalAccess above): the portal of one party — its reads (the portal; the open requests only where the
 * mount draws them, R-B15), its live events, every change after a fresh code when asked, the dialogs' state. A mount draws `model`
 * with `actions` (PortalAccessView, or People & addresses' rows with PortalDialogs).
 */
export function usePortalAccess({ side, party, parts, enabled, waits: readsWaits }: PortalAccessInput): { model: PortalAccessModel; actions: PortalAccessActions } {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const can = useMemo(() => partnerCan(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  const [access, setAccess] = useState<Access | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [asOf, setAsOf] = useState<string | null>(null)
  const [requests, setRequests] = useState<{ items: RequestRow[] | null; problem: string | null }>({ items: null, problem: null })
  const [waits, setWaits] = useState<{ orders: readonly CustomerWaitOrder[] | null; problem: string | null; offer?: CustomerWaits['offer'] }>({ orders: null, problem: null }) // owr-s2-19
  const [offers, setOffers] = useState<number | null>(null) // owr-s4-f3 (row 14): the agreed-price offers waiting for the customer's yes
  const pictures = useMemo(() => pictureReader(api), [api]) // owr-s2-19: the waits' order pictures
  const [selected, setSelected] = useState<string[]>([])
  const [selectedRequests, setSelectedRequests] = useState<string[]>([])
  const [showLeft, setShowLeft] = useState(false)
  const [dialog, setDialogState] = useState<PortalDialog | null>(null)
  const [busy, setBusy] = useState(false)
  const [dialogProblem, setDialogProblem] = useState<string | null>(null)
  const [notice, setNotice] = useState<PortalNotice | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [signedIn, setSignedIn] = useState<{ name: string; at: string; first: boolean } | null>(null)
  const [now, setNow] = useState(() => new Date().toISOString())
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  /** One id for one content: the same pressed again after a lost answer is the same invitation, a corrected one is another. */
  const inviteKey = useRef<{ readonly draft: PartnerInviteDraft; readonly key: string } | null>(null)
  const askKey = useRef<string | null>(null)
  // ── F-PR-07: the production limits card (a customer's Portal access only; its reads after the tab's own) ──
  const limits = useLimits({
    api,
    partyId: party.id,
    companyId: party.companyId ?? session.company?.id ?? null,
    companyName: party.companyId === null || party.companyId === session.company?.id ? (session.company?.name ?? null) : null,
    // F-SA-278: only where the limits are drawn (the customer's Work window mounts the requests alone; People & addresses the people).
    enabled: can.view && access !== null && limitsApply(side, access.kinds) && (parts ?? PORTAL_PARTS).includes('limits'),
    guard, // F-SA-272: the supervisor moved to the customer's Overview
    onNotice: setNotice,
  })

  const on = enabled !== false // F-CA-102
  const drawsRequests = (parts ?? PORTAL_PARTS).includes('requests') // F-CA-102 (R-B15): the requests read only where they are drawn
  const load = useCallback(async (): Promise<Access | null> => {
    if (!can.view || !on) return null
    try {
      const answer = await getPortalAccess(api, party.id)
      setAccess(answer)
      setProblem(null)
      setAsOf(new Date().toISOString())
      setNow(new Date().toISOString())
      return answer
    } catch (error) {
      setProblem(partnerProblem(error))
      return null
    }
  }, [api, can.view, party.id, on])

  const loadRequests = useCallback(async () => {
    if (!can.view || !on || !drawsRequests) return
    try {
      const answer = await listRequests(api, party.id)
      setRequests({ items: answer.items.map((item) => ({ ...item, href: `${prefix}${recordAddress({ type: item.record.type, id: item.record.id, label: item.record.label, companyId: item.companyId }, OFFICE_PAGES)}` })), problem: null })
    } catch (error) {
      setRequests({ items: null, problem: partnerProblem(error) })
    }
  }, [api, can.view, party.id, prefix, on, drawsRequests])

  // ── owr-s2-19 step 1 (O9): what waits on THIS customer, per open order — the server walls it (the customer first, then its orders as
  // the orders list scopes them); only an answer for this party is drawn (ordersOfParty).
  const loadWaits = useCallback(async () => {
    if (!readsWaits || !on) return
    try {
      const answer = await readCustomerWaits(api, party.id)
      setWaits({ orders: ordersOfParty(answer, party.id), problem: null, ...(answer.partyId === party.id ? { moneyTold: answer.moneyTold, offer: answer.offer } : {}) })
    } catch (error) {
      setWaits({ orders: null, problem: partnerProblem(error) })
    }
    // owr-s4-f3 (PRODUCTS row 14; design rec.js:245, :249): + the customer's agreed-price offers that wait for its yes — S4's count in the
    // page's ONE count read (null for a reader without the price grain: no row, never 0; a failed read: none).
    try {
      setOffers((await readBeforeOrderCounts(api, party.id, null)).priceOffers ?? null)
    } catch {
      setOffers(null)
    }
  }, [api, party.id, readsWaits, on])

  useEffect(() => {
    void load()
    void loadRequests()
    void loadWaits() // owr-s2-19
  }, [load, loadRequests, loadWaits])

  const live = useLiveBus({
    onChange: (change) => {
      if (!on) return // F-CA-102: a mount not shown listens to nothing
      if (partnerChangeOf(change, party.id)) {
        const userId = signedInOf(change)
        void load().then((answer) => {
          const person = userId ? answer?.people.find((entry) => entry.id === userId) : undefined
          if (person) setSignedIn({ name: person.displayName, at: new Date().toISOString(), first: change.fields.firstSignIn === true })
        })
      }
      if (change.type.startsWith('partner_task.') && change.fields.partyId === party.id) {
        void loadRequests()
        void loadWaits() // owr-s2-19: a file we asked of the customer is one of its waits
      }
      limits.onLive(change) // F-PR-07
    },
    onReconnect: () => {
      if (!on) return // F-CA-102
      void load()
      void loadRequests()
      void loadWaits() // owr-s2-19
      limits.reloadAll() // F-PR-07
    },
  })

  const setDialog = (next: PortalDialog | null) => {
    setDialogState(next)
    setDialogProblem(null)
    if (next?.kind !== 'invite') inviteKey.current = null
    if (next?.kind !== 'ask') askKey.current = null
  }

  /** One change after a fresh code when asked: done → its notice (glitch hunt C1–C2: it may read the answer), the dialog closes, the tab is read again. */
  const write = async (sentence: string, work: () => Promise<unknown>, done: PortalNotice | ((answer: unknown) => PortalNotice), inDialog: boolean): Promise<boolean> => {
    setBusy(true)
    setDialogProblem(null)
    try {
      const answer = await guard(sentence, work)
      setDialog(null)
      setNotice(typeof done === 'function' ? done(answer) : done)
      await load()
      return true
    } catch (error) {
      if (!isStepUpCancelled(error)) {
        const key = partnerProblem(error)
        if (inDialog) setDialogProblem(key)
        else setNotice({ key, tone: key === 'problem.conflict' ? 'warning' : 'danger' })
        if (isApiError(error) && error.kind === 'conflict') void load()
      }
      return false
    } finally {
      setBusy(false)
    }
  }

  /** A run over the ticked people: one call each, one after the other (one fresh code covers them); ONE notice. */
  const runRows = async (action: RowAction, people: readonly PartnerPerson[], reason: string): Promise<boolean> => {
    setBusy(true)
    setDialogProblem(null)
    const done: PartnerPerson[] = []
    const refused: Array<{ name: string; problem: string }> = []
    const resent: Array<{ person: PartnerPerson; answer: Invited }> = [] // glitch hunt C1–C2: what each invitation again answered
    try {
      for (const person of people) {
        try {
          const answer = await guard<unknown>(SENTENCE[action], (): Promise<unknown> => {
            if (action === 'resend') return resendInvitation(api, party.id, person.id, access !== null && opensPortal(access) !== null)
            if (action === 'revoke') return revokeInvitation(api, party.id, person.id, person.version)
            return changePartnerStatus(api, party.id, person.id, action, { version: person.version, ...(reason ? { reason } : {}) })
          })
          done.push(person)
          if (action === 'resend') resent.push({ person, answer: answer as Invited })
        } catch (error) {
          if (isStepUpCancelled(error)) throw error
          refused.push({ name: person.displayName, problem: partnerProblem(error) })
        }
      }
    } catch {
      setBusy(false)
      return false
    }
    setBusy(false)
    setDialog(null)
    setSelected([])
    const plain: PortalNotice = { key: `done.${action}`, tone: refused.length === 0 ? 'success' : done.length === 0 ? 'danger' : 'warning', params: { count: done.length }, ...(refused.length > 0 ? { refused } : {}) }
    // Glitch hunt C1–C2: never "sent again" when no mail went; the links to give by hand, once.
    setNotice(action === 'resend' ? resendNotice(plain, resent.map(({ person, answer }) => ({ name: person.displayName, answer }))) : plain)
    await load()
    return true
  }

  /**
   * Glitch hunt C1: a link by hand for a person who joined, while no mail can go — answered once, shown in the notice. A customer's person
   * chooses a new password with it (7 days); anybody else signs in with it (15 minutes).
   */
  const signInLink = async (person: PartnerPerson): Promise<boolean> => {
    const [give, done] = person.kind === 'CUSTOMER' ? ([portalPasswordLink, 'done.passwordLink'] as const) : ([portalSignInLink, 'done.signInLink'] as const)
    setBusy(true)
    try {
      const answer = await guard('stepUp.sentence.signInLink', () => give(api, party.id, person.id, newIdempotencyKey()))
      setNotice(answer.delivery === 'link' && answer.link ? { key: done, tone: 'warning', params: { name: person.displayName }, links: [{ name: person.displayName, link: answer.link }] } : { key: 'done.linkGiven', tone: 'warning', params: { name: person.displayName } })
      return true
    } catch (error) {
      if (!isStepUpCancelled(error)) setNotice({ key: partnerProblem(error), tone: 'danger' })
      return false
    } finally {
      setBusy(false)
    }
  }

  const today = dayOf(now)

  // ---- F-SA-274: an invitation asked by the address, once it can open.
  const search = useSearchParams()
  // The portal rules an invitation waits for: said before anything is typed, with the way there. Read again when the person comes back
  // from writing them in the other tab.
  const taskWords = useRef<Translate>((key) => key)
  const asking = useAskToPublish(api, (key, params) => taskWords.current(key, params))
  const missing = access?.rulesMissing ?? null
  const waitsForRules = missing !== null
  useEffect(() => {
    if (!waitsForRules) return
    const onFocus = () => void load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [waitsForRules, load])
  const rules: RulesMissing | null = missing && {
    companyId: missing.company.id,
    ...(session.companies.length > 1 ? { at: missing.company.name } : {}),
    mayPublish: missing.mayPublish,
    ask: missing.ask,
    asked: asking.askedOf(missing.company.id),
    href: writeHref(prefix, missing.company.id, 'PORTAL_TERMS'),
  }

  const router = useRouter() // F-CA-fx5
  const pathname = usePathname() // F-CA-fx5
  const invited = useRef(false)
  useEffect(() => {
    const email = search?.get('invite')?.trim()
    // F-CA-fx5 (walk W-11): read once the people are read, by a mount that draws them — with or without the right — then the address
    // leaves `invite` and `inviteName` (as People's `&add=`). A mount without the people (Portal settings, the requests) reads nothing.
    const left = queryWithoutInvite(search?.toString() ?? '')
    if (invited.current || left === null || !access || !(parts ?? PORTAL_PARTS).includes('people')) return
    invited.current = true
    // F-CA-fx3 (P0-B1): only for who may invite — the in-page Invite's own right (`partners.invite`); a reader without it gets no window.
    if (can.invite && email) setDialog({ kind: 'invite', email, ...(search?.get('inviteName') ? { name: search.get('inviteName')! } : {}) })
    router.replace(`${pathname}${left ? `?${left}` : ''}${typeof window === 'undefined' ? '' : window.location.hash}`, { scroll: false }) // F-CA-fx5
    // Once the people are read.
  }, [access])
  // ---- end F-SA-274

  return {
    model: {
        side,
        prefix,
        partyName: party.name,
        access,
        problem,
        can,
        rules,
        today,
        now,
        asOf,
        live,
        signedIn,
        showLeft,
        selected,
        dialog,
        busy,
        dialogProblem,
        notice,
        stepUp,
        requests: { ...requests, selected: selectedRequests },
        previewing,
        limits: limits.model, // F-PR-07
        ...(readsWaits ? { waits: { ...waits, pictures, priceListsHref: session.permissions.includes('pricelists.view') ? `${prefix}/sales/price-lists` : null }, offers } : {}), // owr-s2-19 step 1 (O9); owr-s4-f3: + offers
    },
    actions: {
        onRetry: () => {
          setProblem(null)
          setAccess(null)
          void load()
        },
        onRetryRequests: () => {
          setRequests({ items: null, problem: null })
          void loadRequests()
        },
        // owr-s2-19 step 1: the waits' read again after it failed (its own Try again; the rest of the tab stays).
        onRetryWaits: () => {
          setWaits({ orders: null, problem: null })
          void loadWaits()
        },
        onAskRules: (words) => {
          taskWords.current = words
          if (missing?.ask) void asking.ask(missing.company.id, missing.ask.id, party.name).then((done) => (done ? undefined : setNotice({ key: 'problem.internal', tone: 'danger' })))
        },
        onDialog: setDialog,
        onSelected: setSelected,
        onSelectedRequests: setSelectedRequests,
        onShowLeft: setShowLeft,
        onSaveSettings: (draft) => {
          if (!access) return Promise.resolve(false)
          const body = settingsBody(access.settings, draft)
          if (!body) return Promise.resolve(true)
          // F-PR-07: the roles offered decide the card's Production-role warning: the card reads itself again after a save.
          return write('stepUp.sentence.settings', () => changeSettings(api, party.id, body, newIdempotencyKey()), { key: 'done.settings', tone: 'success' }, false).then((done) => {
            if (done) void limits.reload()
            return done
          })
        },
        onInvite: (draft) => {
          if (inviteKey.current?.draft !== draft) inviteKey.current = { draft, key: newIdempotencyKey() }
          const { key } = inviteKey.current
          // Glitch hunt C1–C2: the notice says what the answer says (sent · not sent · the link to give by hand, once).
          return write('stepUp.sentence.invite', () => invitePartner(api, party.id, inviteBody(draft, access ? opensPortal(access) : null), key), (answer) => invitedNotice(answer as Invited, { name: draft.name.trim(), email: draft.email.trim() }), true)
        },
        onChangePerson: (person, draft) => {
          const body = personBody(person, draft)
          if (!body) return Promise.resolve(true)
          return write('stepUp.sentence.person', () => changePartnerPerson(api, party.id, person.id, body, newIdempotencyKey()), { key: 'done.changed', tone: 'success', params: { name: person.displayName } }, true)
        },
        onRows: runRows,
        onSignInLink: signInLink, // glitch hunt C1
        onPreview: () => {
          if (!access || previewing) return
          setPreviewing(true)
          openPreview(api, party.id, portalAddress(access.party.code))
            .then(() => setNotice({ key: 'done.preview', tone: 'info', params: { name: access.party.name } }))
            .catch((error: unknown) => setNotice({ key: partnerProblem(error), tone: 'danger' }))
            .finally(() => setPreviewing(false))
        },
        onAsk: async (kind, due) => {
          askKey.current ??= newIdempotencyKey()
          const key = askKey.current
          setBusy(true)
          setDialogProblem(null)
          try {
            await askPartner(api, party.id, { kind, recordType: 'Party', recordId: party.id, dueAt: due ? endOfDay(due) : null, ...(party.companyId === null && session.company ? { companyId: session.company.id } : {}) }, key)
            setDialog(null)
            setNotice({ key: 'done.asked', tone: 'success', params: { name: access?.party.name ?? party.name } })
            void loadRequests()
            return true
          } catch (error) {
            setDialogProblem(partnerProblem(error))
            return false
          } finally {
            setBusy(false)
          }
        },
        onCancelRequests: async (rows) => {
          setBusy(true)
          setDialogProblem(null)
          const refused: Array<{ name: string; problem: string }> = []
          let count = 0
          for (const row of rows) {
            try {
              await cancelRequest(api, row.id, row.version, newIdempotencyKey())
              count += 1
            } catch (error) {
              refused.push({ name: row.record.label, problem: partnerProblem(error) })
            }
          }
          setBusy(false)
          setDialog(null)
          setSelectedRequests([])
          setNotice({ key: 'done.cancelled', tone: refused.length === 0 ? 'success' : count === 0 ? 'danger' : 'warning', params: { count }, ...(refused.length > 0 ? { refused } : {}) })
          void loadRequests()
          return true
        },
        // ── F-PR-07: the limits card; "Open My production as …" opens the customer's My production read-only (an hour, recorded) ──
        limits: {
          ...limits.actions,
          onPreviewProduction: () => {
            if (!access || previewing) return
            setPreviewing(true)
            openPreview(api, party.id, productionPreviewAddress(access.party.code))
              .then(() => setNotice({ key: 'done.previewProduction', tone: 'info', params: { name: access.party.name } }))
              .catch((error: unknown) => setNotice({ key: partnerProblem(error), tone: 'danger' }))
              .finally(() => setPreviewing(false))
          },
        },
        onStepUp: (code) => void submitStepUp(code),
        onStepUpClose: cancelStepUp,
        onDismissNotice: () => setNotice(null),
    },
  }
}
