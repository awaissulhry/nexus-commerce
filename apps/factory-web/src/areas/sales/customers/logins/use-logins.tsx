'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { useUndo } from '../../../../lib/undo/use-undo'
import { useLiveBus } from '../../../../shell/live/use-live'
import { stepUpProblem } from '../../../admin/shared/model'
import { changePartnerPerson, changePartnerStatus, changeSettings, invitePartner, portalPasswordLink, portalSignInLink, resendInvitation, revokeInvitation, stopPasswordLink } from '../../../admin/users/partners/api'
import { dayOf, endOfDay, PARTNER_LIVE_EVENTS, partnerProblem, portalAddress } from '../../../admin/users/partners/model'
import { openPreview } from '../../../admin/users/partners/preview'
import { writeHref } from '../../../admin/privacy/model'
import { LinkWindow } from '../new-brand/LinkWindow'
import { NS as NEW_BRAND_NS, type LinkToGive, type RulesMissing } from '../new-brand/model'
import { useAskToPublish } from '../new-brand/use-ask-to-publish'
import { proveCode } from '../new-brand/prove-code'
import { readLogins, type Login, type LoginBrand, type Logins } from './api'
import { asksOrders, actsAtOnce, changesNothing, draftFor, draftProblems, invites, kindOfRole, linkToGive, needsCode, NS, type LoginWindow, type PersonDraft } from './model'
import { ActWindowView } from './view/ActWindowView'

/**
 * The work behind every row of logins, in one place for the list of all brands, a customer's page and a supplier's: the read (again after
 * every change and every live event), the windows, the code asked inside the window only when the last one no longer holds, the link shown
 * once, and Undo — the server's own counter-act, for ten seconds, wherever there is one (a stopped link and a taken-away login have none
 * and say so).
 */

export interface LoginsState {
  readonly answer: Logins | null
  /** Why the logins could not be read, as a `portal-access` key. */
  readonly problem: string | null
  readonly retry: () => void
  readonly open: (window: LoginWindow) => void
  readonly preview: (brand: LoginBrand) => void
  /** The companies whose portal rules are missing, as the page says them; `askRules`: "Ask <name>". */
  readonly rules: readonly RulesMissing[]
  readonly askRules: (companyId: string) => void
  /** The windows of these acts: mounted once by the host. */
  readonly windows: ReactNode
}

const LIVE = new Set<string>([...PARTNER_LIVE_EVENTS, 'partner_user.link_asked'])

export function useLogins(partyId: string | null): LoginsState {
  const t = useT(NS)
  const access = useT('portal-access')
  const locale = useLocale()
  const api = useOfficeApi()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const [answer, setAnswer] = useState<Logins | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [window, setWindow] = useState<LoginWindow | null>(null)
  const [draft, setDraft] = useState<PersonDraft | null>(null)
  const [tried, setTried] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  /** This address was invited already and the link still works: said in the window, with the two ways on. */
  const [already, setAlready] = useState(false)
  const [code, setCode] = useState('')
  const [codeProblem, setCodeProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [give, setGive] = useState<LinkToGive | null>(null)
  const key = useRef<string | null>(null)
  const codeUntil = useRef<string | null>(null)
  const today = dayOf(new Date())
  const session = useOfficeSession()
  const prefix = companyPrefix(session.company?.code ?? '')
  const asking = useAskToPublish(api, useT(NEW_BRAND_NS))

  const load = useCallback(async () => {
    try {
      const read = await readLogins(api, partyId)
      codeUntil.current = read.codeUntil
      setAnswer(read)
      setProblem(null)
    } catch (error) {
      setProblem(partnerProblem(error))
    }
  }, [api, partyId])
  useEffect(() => void load(), [load])
  useLiveBus({
    onChange: (change) => {
      if (LIVE.has(change.type) && (partyId === null || change.fields.partyId === partyId)) void load()
    },
    onReconnect: () => void load(),
  })

  // While the portal rules are missing: read again when the person comes back from writing them in the other tab.
  const waitsForRules = (answer?.rulesMissing.length ?? 0) > 0
  useEffect(() => {
    if (!waitsForRules) return
    const onFocus = () => void load()
    globalThis.addEventListener('focus', onFocus)
    return () => globalThis.removeEventListener('focus', onFocus)
  }, [waitsForRules, load])
  const rules: RulesMissing[] = (answer?.rulesMissing ?? []).map((entry) => ({ companyId: entry.company.id, ...(session.companies.length > 1 ? { at: entry.company.name } : {}), mayPublish: entry.mayPublish, ask: entry.ask, asked: asking.askedOf(entry.company.id), href: writeHref(prefix, entry.company.id, 'PORTAL_TERMS') }))
  const askRules = (companyId: string) => {
    const missing = answer?.rulesMissing.find((entry) => entry.company.id === companyId)
    if (missing?.ask) void asking.ask(companyId, missing.ask.id, '').then((done) => (done ? undefined : toast(access('problem.internal'), 'danger')))
  }

  const close = () => {
    setWindow(null)
    setDraft(null)
  }

  /** Said at the foot of the page with its way back; the way back asks for a code only when the server does. */
  const said = (message: ReactNode, undone: string, undo: () => Promise<unknown>) =>
    doneWithUndo({
      message,
      undone,
      undo: async () => {
        await undo()
      },
      refusal: (error) => access(partnerProblem(error)),
      onAnswer: () => void load(),
    })

  /** The act itself; what it says after. A link opens its window instead. */
  const run = async (open: LoginWindow, typed: PersonDraft): Promise<void> => {
    const { brand } = open
    const partyKey = brand.party.id
    if (open.kind === 'invite') {
      const kind = kindOfRole(typed.roleKey)
      const made = await invitePartner(
        api,
        partyKey,
        { email: typed.email.trim(), displayName: typed.name.trim(), locale: typed.language, roleKey: typed.roleKey, capabilities: [...typed.capabilities], ...(kind ? { kind } : {}), ...(already ? { replace: true } : {}), ...(asksOrders(open, typed.roleKey) && typed.getsOrders ? { getsOrders: true } : {}), ...(typed.until ? { accessUntil: endOfDay(typed.until) } : {}), ...(!brand.portalOn && brand.people.length > 0 ? { openPortal: true } : {}) },
        (key.current ??= newIdempotencyKey()),
      )
      const phone = brand.contact?.email.toLowerCase() === typed.email.trim().toLowerCase() ? brand.contact.phone : null
      setGive({ ...linkToGive(brand, { id: made.invitation.userId, name: typed.name.trim(), email: made.invitation.email, phone, language: typed.language, version: made.invitation.version ?? 1, kind }, 'INVITATION', { expiresAt: made.invitation.expiresAt, link: made.link, delivery: made.delivery }), ...(already ? {} : { noOther: true }) })
      return
    }
    if (open.kind === 'closeDoor' || open.kind === 'openDoor') {
      const on = open.kind === 'openDoor'
      const { settings } = await changeSettings(api, partyKey, { portalOn: on, version: brand.settingsVersion }, newIdempotencyKey())
      const words = (key: string) => t(key, { brand: brand.party.name })
      said(words(on ? 'said.opened' : 'said.closed'), words(on ? 'said.closed' : 'said.opened'), () => changeSettings(api, partyKey, { portalOn: !on, version: settings.version }, newIdempotencyKey()))
      return
    }
    const { person } = open as LoginWindow & { person: Login }
    const name = person.displayName
    switch (open.kind) {
      case 'newLink': {
        const way = person.way ?? 'INVITATION'
        const who = { id: person.id, name, email: person.email, phone: person.phone, language: person.locale, kind: person.kind }
        if (way === 'INVITATION') {
          const made = await resendInvitation(api, partyKey, person.id, !brand.portalOn)
          setGive(linkToGive(brand, { ...who, version: made.invitation.version ?? person.version + 1 }, way, { expiresAt: made.invitation.expiresAt, link: made.link, delivery: made.delivery }))
        } else {
          const made = await (way === 'PASSWORD' ? portalPasswordLink : portalSignInLink)(api, partyKey, person.id, (key.current ??= newIdempotencyKey()))
          setGive(linkToGive(brand, { ...who, version: person.version }, way, made))
        }
        return
      }
      case 'stopLink':
        if (person.link?.kind === 'PASSWORD') await stopPasswordLink(api, partyKey, person.id)
        else await revokeInvitation(api, partyKey, person.id, person.version)
        toast(t('said.linkStopped', { name }), 'success')
        return
      case 'pause': {
        const now = await changePartnerStatus(api, partyKey, person.id, 'suspend', { version: person.version })
        said(t('said.paused', { name, brand: brand.party.name }), t('said.letIn', { name }), () => changePartnerStatus(api, partyKey, person.id, 'reactivate', { version: now.version }))
        return
      }
      case 'letIn': {
        const now = await changePartnerStatus(api, partyKey, person.id, 'reactivate', { version: person.version })
        said(t('said.letIn', { name }), t('said.paused', { name, brand: brand.party.name }), () => changePartnerStatus(api, partyKey, person.id, 'suspend', { version: now.version }))
        return
      }
      case 'longer': {
        const accessUntil = typed.until === '' ? null : endOfDay(typed.until)
        await changePartnerPerson(api, partyKey, person.id, { accessUntil, version: person.version }, newIdempotencyKey())
        const words = accessUntil === null ? t('said.noEnd', { name }) : t('said.until', { name, date: formatDate(accessUntil, { locale }) })
        // A last day that has passed cannot be given again: Undo closes the login with a pause, so they are out as before.
        if (person.state === 'ENDED') said(words, t('said.pausedAsBefore', { name }), () => changePartnerStatus(api, partyKey, person.id, 'suspend', { version: person.version + 1 }))
        else said(words, t('said.asBefore', { name }), () => changePartnerPerson(api, partyKey, person.id, { accessUntil: person.accessUntil, version: person.version + 1 }, newIdempotencyKey()))
        return
      }
      case 'change': {
        await changePartnerPerson(api, partyKey, person.id, { roleKey: typed.roleKey, capabilities: [...typed.capabilities], version: person.version }, newIdempotencyKey())
        const before = person.roleKey
        const words = t('said.changed', { name, role: access(`role.${typed.roleKey}`) })
        if (before === null) return void toast(words, 'success')
        said(words, t('said.asBefore', { name }), () => changePartnerPerson(api, partyKey, person.id, { roleKey: before, capabilities: person.capabilities, version: person.version + 1 }, newIdempotencyKey()))
        return
      }
      case 'takeAway':
        await changePartnerStatus(api, partyKey, person.id, 'deactivate', { version: person.version })
        toast(t('said.takenAway', { name }), 'success')
        return
    }
  }

  /** One press: the code first when it is asked, then the act; a refusal stays in the window. */
  const press = async (open: LoginWindow, typed: PersonDraft) => {
    if (busy) return
    setTried(true)
    setRefused(null)
    if (Object.keys(draftProblems(open.kind, typed, today)).length > 0) return
    if (open.person && changesNothing(open, typed)) {
      toast(t('said.nothingChanged', { name: open.person.displayName }), 'success')
      return close()
    }
    setBusy(true)
    setCodeProblem(null)
    try {
      if (needsCode(codeUntil.current, Date.now())) {
        try {
          codeUntil.current = await proveCode(api, code)
        } catch (error) {
          setCodeProblem(access(stepUpProblem(error)))
          return
        } finally {
          setCode('')
        }
      }
      await run(open, typed)
      close()
      void load()
    } catch (error) {
      if (isApiError(error) && error.kind === 'step_up') {
        // The code ran out on the way, or its time was another: ask it now.
        codeUntil.current = null
        setWindow(open)
        setDraft(typed)
        setCodeProblem(t('code.again'))
        return
      }
      setWindow(open)
      setDraft(typed)
      const why = partnerProblem(error)
      const twice = open.kind === 'invite' && why === 'problem.stillInvited'
      setAlready(twice)
      setRefused(twice ? null : why)
      key.current = null
      if (isApiError(error) && error.kind === 'conflict') void load()
    } finally {
      setBusy(false)
    }
  }

  const open = (next: LoginWindow) => {
    const typed = draftFor(next, today)
    key.current = null
    setTried(false)
    setRefused(null)
    setAlready(false)
    setCode('')
    setCodeProblem(null)
    if (actsAtOnce(next.kind) && !needsCode(codeUntil.current, Date.now())) return void press(next, typed)
    setDraft(typed)
    setWindow(next)
  }

  const preview = (brand: LoginBrand) => {
    openPreview(api, brand.party.id, portalAddress(brand.party.code)).catch((error: unknown) => toast(access(partnerProblem(error)), 'danger'))
  }

  // The brand and the person as they were read last: what a window says stays true while others change them, and a press after "somebody
  // changed it" sends the version the person now reads.
  const brandNow = window ? (answer?.brands.find((brand) => brand.party.id === window.brand.party.id) ?? window.brand) : null
  const fresh = window && brandNow ? ({ ...window, brand: brandNow, person: window.person && (brandNow.people.find((person) => person.id === window.person?.id) ?? window.person) } as LoginWindow) : null
  // Who this address belongs to, as the list says it now: their role stands in the window beside the new one.
  const invitedNow = already && fresh && draft ? (fresh.brand.people.find((person) => person.status === 'INVITED' && person.email.toLowerCase() === draft.email.trim().toLowerCase()) ?? null) : null
  const windowRules = fresh && invites(fresh) ? (rules.find((entry) => entry.companyId === fresh.brand.rulesMissingAt) ?? null) : null
  const windows = (
    <>
      {draft && fresh ? (
        <ActWindowView
          key={`${fresh.kind}:${fresh.person?.id ?? fresh.brand.party.id}`}
          model={{ window: fresh, draft, problems: tried ? draftProblems(fresh.kind, draft, today) : {}, refused: refused ? access(refused) : null, already: already ? { name: invitedNow?.displayName ?? draft.email.trim(), role: invitedNow?.roleKey ?? null, again: invitedNow !== null } : null, asksCode: needsCode(codeUntil.current, Date.now()), code, codeProblem, busy, today, mailReady: answer?.mailReady ?? false, rules: windowRules }}
          actions={{
            onDraft: (next) => {
              key.current = null
              if (next.email !== draft.email) setAlready(false)
              setDraft(next)
              setRefused(null)
            },
            onAskRules: () => (windowRules ? askRules(windowRules.companyId) : undefined),
            onCode: setCode,
            onSubmit: () => void press(fresh, draft),
            onSendAgain: () => (invitedNow ? void press({ kind: 'newLink', brand: fresh.brand, person: invitedNow }, draft) : undefined),
            onClose: close,
          }}
        />
      ) : null}
      <LinkWindow
        give={give}
        {...(give?.again ? { onStop: (link: LinkToGive) => stopPasswordLink(api, link.partyId, link.userId) } : {})}
        onStopped={() => {
          setGive(null)
          void load()
        }}
        onDone={() => setGive(null)}
      />
    </>
  )
  return { answer, problem, retry: () => void load(), open, preview, rules, askRules, windows }
}
