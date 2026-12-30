'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { WithMessages } from '../../../../record-panels/i18n'
import { writeHref } from '../../../admin/privacy/model'
import { NS as NEW_BRAND_NS } from '../../../sales/customers/new-brand/model'
import { useAskToPublish } from '../../../sales/customers/new-brand/use-ask-to-publish'
import { isStepUpCancelled, useStepUp } from '../../_shared/hooks'
import { changeAccountant, endAccountant, fetchAccountants, inviteAccountant, sendAccountantAgain, type Accountants } from './api'
import { accountantRows, blankInvite, CUSTOMER_TOO, changeSaveHeld, dayOf, endOfDay, inviteBody, inviteHeld, inviteProblems, mayGive, untilDay, writeProblemKey, type AccountantRow, type InviteDraft } from './model'
import { AccountantAccessView, type AccountantAccessActions, type AccountantAccessModel } from './view/AccountantAccessView'

/**
 * Accountant access on Finance › Close › Accounting export (B-W2b-201): reads GET /accounting/accountants for the page's
 * company and gives, moves and ends the accountant's guest portal through the accounting routes (finance's
 * accounting.accountants.manage; never partners.*). Every change asks a fresh authenticator code first (the office
 * step-up), with ONE Idempotency-Key per opened dialog; the list reads again after each. The accountant reads the
 * period's files in its own portal, `/p/<firm>/accounting`.
 *
 * F-CP-159 (the money wall): the accountant sees our prices, so giving access and a later end are the Owner's (the API's
 * B-CP-011); the list's `may.give` says who gives it (follow-up 13: a live holder of the Owner role). Ending it and an
 * earlier end stay finance's.
 */
export function AccountantAccess() {
  return (
    <WithMessages namespaces={[NEW_BRAND_NS]}>
      <Access />
    </WithMessages>
  )
}

function Access() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const companyId = session.company?.id ?? null
  const companyName = session.company?.name ?? ''
  const today = dayOf(new Date())
  const [read, setRead] = useState<{ state: 'loading' | 'error' | 'ready'; value: Accountants | null }>({ state: 'loading', value: null })
  // F-CP-159: only the Owner gives the access (and a later end of it): the API's `may.give` (follow-up 13).
  const owner = mayGive(read.value)
  const [showLeft, setShowLeft] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [notice, setNotice] = useState<AccountantAccessModel['notice']>(null)
  const [invite, setInvite] = useState<{ draft: InviteDraft; problem: string | null; busy: boolean } | null>(null)
  const [change, setChange] = useState<{ row: AccountantRow; until: string; problem: string | null; busy: boolean } | null>(null)
  const [end, setEnd] = useState<{ rows: readonly AccountantRow[]; reason: string; problem: string | null; busy: boolean } | null>(null)
  const [again, setAgain] = useState(false)
  const key = useRef<string | null>(null)
  const steps = useStepUp(api)
  // The portal rules an invitation waits for: "Ask <name>" makes a task.
  const asking = useAskToPublish(api, useT(NEW_BRAND_NS))

  const load = useCallback(async () => {
    if (!companyId) return
    try {
      const value = await fetchAccountants(api, companyId)
      setRead({ state: 'ready', value })
    } catch {
      setRead((current) => ({ state: current.value ? 'ready' : 'error', value: current.value }))
    }
  }, [api, companyId])

  useEffect(() => {
    void load()
  }, [load])

  // While the portal rules are missing: read again when the person comes back from writing them in the other tab.
  const missing = read.value?.rulesMissing ?? null
  const waitsForRules = missing !== null
  useEffect(() => {
    if (!waitsForRules) return
    const onFocus = () => void load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [waitsForRules, load])

  const sentence = 'office.stepUp'
  const guarded = async <T,>(work: () => Promise<T>): Promise<T> => {
    await steps.ensureFresh(sentence)
    return steps.guard(sentence, work)
  }

  /** What became of an invitation. */
  const saySent = (answer: Awaited<ReturnType<typeof inviteAccountant>>, name: string) => {
    const params = { name, email: answer.invitation.email }
    // Glitch hunt C1–C2: never "the sign-in page went" when no mail went; the link to give by hand, once.
    if (answer.delivery === 'link' && answer.link) setNotice({ key: 'office.done.invitedLink', params, tone: 'warning', link: answer.link })
    else if (answer.delivery === 'link_given' || answer.delivery === 'link') setNotice({ key: 'office.done.linkGiven', params, tone: 'warning' })
    else if (answer.delivery === 'not_sent') setNotice({ key: 'office.done.invitedNotSent', params, tone: 'warning' })
    else setNotice({ key: answer.portalSwitchedOn ? 'office.done.invitedOn' : 'office.done.invited', params, tone: 'success' })
  }

  const actions: AccountantAccessActions = {
    onRetry: () => void load(),
    onAskRules: () => {
      if (companyId && missing?.ask) void asking.ask(companyId, missing.ask.id, '').then((done) => (done ? undefined : setInvite((current) => (current ? { ...current, problem: 'office.problem.generic' } : current))))
    },
    onShowLeft: (show) => setShowLeft(show),
    onSelect: (ids) => setSelected(ids),
    onOpenInvite: () => {
      key.current = newIdempotencyKey()
      setInvite({ draft: blankInvite(read.value?.firms ?? [], today), problem: null, busy: false })
    },
    onInvite: (patch) => setInvite((current) => (current ? { ...current, draft: { ...current.draft, ...patch, customerToo: false }, problem: null } : current)),
    onSendInvite: () => {
      if (!invite || !companyId || Object.keys(inviteProblems(invite.draft, today)).length > 0) return
      // F-CP-159: never sent by a reader who is not the Owner (the button is held in words).
      if (inviteHeld(read.value) || missing) return
      const draft = invite.draft
      setInvite({ ...invite, busy: true, problem: null })
      void guarded(() => inviteAccountant(api, inviteBody(companyId, draft), key.current ?? newIdempotencyKey()))
        .then((answer) => {
          setInvite(null)
          saySent(answer, draft.displayName.trim())
          void load()
        })
        .catch((error: unknown) => {
          const problem = isStepUpCancelled(error) ? null : writeProblemKey(error)
          // Told once that this name is a customer; the next press is the yes, and a new act for the server.
          if (problem === CUSTOMER_TOO) key.current = newIdempotencyKey()
          setInvite((current) => (current ? { ...current, busy: false, problem, draft: { ...current.draft, customerToo: problem === CUSTOMER_TOO } } : current))
        })
    },
    onAgain: (row) => {
      if (!companyId || again) return
      setAgain(true)
      setNotice(null)
      void guarded(() => sendAccountantAgain(api, row.id, companyId, newIdempotencyKey()))
        .then((answer) => {
          saySent(answer, row.displayName)
          void load()
        })
        .catch((error: unknown) => (isStepUpCancelled(error) ? undefined : setNotice({ key: writeProblemKey(error), tone: 'danger' })))
        .finally(() => setAgain(false))
    },
    onOpenChange: (row) => {
      key.current = newIdempotencyKey()
      setChange({ row, until: untilDay(row.accessUntil), problem: null, busy: false })
    },
    onChangeUntil: (until) => setChange((current) => (current ? { ...current, until, problem: null } : current)),
    onSendChange: () => {
      if (!change || !companyId || !change.until) return
      // F-CP-159: a later end is the Owner's (held in words in the dialog).
      if (changeSaveHeld({ ...change, today }, owner)) return
      const { row, until } = change
      setChange({ ...change, busy: true, problem: null })
      void guarded(() => changeAccountant(api, row.id, { companyId, version: row.version, accessUntil: endOfDay(until) }, key.current ?? newIdempotencyKey()))
        .then(() => {
          setChange(null)
          setNotice({ key: 'office.done.changed', params: { name: row.displayName }, tone: 'success' })
          void load()
        })
        .catch((error: unknown) => setChange((current) => (current ? { ...current, busy: false, problem: isStepUpCancelled(error) ? null : writeProblemKey(error) } : current)))
    },
    onOpenEnd: (rows) => {
      key.current = newIdempotencyKey()
      setEnd({ rows, reason: '', problem: null, busy: false })
    },
    onEndReason: (reason) => setEnd((current) => (current ? { ...current, reason } : current)),
    onSendEnd: () => {
      if (!end || !companyId) return
      const { rows, reason } = end
      setEnd({ ...end, busy: true, problem: null })
      const base = key.current ?? newIdempotencyKey()
      void guarded(async () => {
        for (const [index, row] of rows.entries()) await endAccountant(api, row.id, { companyId, version: row.version, ...(reason.trim() ? { reason: reason.trim() } : {}) }, `${base}:${index}`)
      })
        .then(() => {
          setEnd(null)
          setSelected([])
          setNotice({ key: 'office.done.ended', params: { count: rows.length, name: rows[0]?.displayName ?? '' }, tone: 'success' })
          void load()
        })
        .catch((error: unknown) => {
          setEnd((current) => (current ? { ...current, busy: false, problem: isStepUpCancelled(error) ? null : writeProblemKey(error) } : current))
          void load()
        })
    },
    onClose: () => {
      setInvite(null)
      setChange(null)
      setEnd(null)
    },
    onDismissNotice: () => setNotice(null),
    onStepUpSubmit: (code) => void steps.submitStepUp(code),
    onStepUpCancel: () => steps.cancelStepUp(),
  }

  const value = read.value
  const model: AccountantAccessModel = {
    state: companyId ? read.state : 'error',
    companyName,
    firms: value?.firms ?? [],
    rows: value ? accountantRows(value, showLeft) : null,
    showLeft,
    downloads: value?.downloads ?? null,
    may: value?.may.manage ?? false,
    owner,
    mailReady: value?.mailReady ?? true,
    rules: missing && companyId ? { companyId, mayPublish: missing.mayPublish, ask: missing.ask, asked: asking.askedOf(companyId), href: writeHref(companyPrefix(session.company?.code ?? ''), companyId, 'PORTAL_TERMS') } : null,
    selected,
    busy: again || invite?.busy || change?.busy || end?.busy ? 'act' : null,
    notice,
    invite: invite ? { ...invite, problems: inviteProblems(invite.draft, today), today } : null,
    change: change ? { ...change, today } : null,
    end,
    stepUp: { open: steps.stepUp.open, busy: steps.stepUp.busy, problem: steps.stepUp.problem },
  }
  return <AccountantAccessView model={model} actions={actions} />
}
