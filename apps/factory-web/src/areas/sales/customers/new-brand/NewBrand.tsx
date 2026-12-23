'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix, sellsAbroad } from '../../../../lib/session/session'
import { useUndo } from '../../../../lib/undo/use-undo'
import { WithMessages } from '../../../../record-panels/i18n'
import { writeHref } from '../../../admin/privacy/model'
import { stepUpProblem } from '../../../admin/shared/model'
import { isStepUpCancelled, useStepUp } from '../../../admin/shared/step-up'
import { checkVies } from '../../../parties/_shared/api'
import { plainIdentity, plainNumberOf, recordHref, SIDES } from '../../../parties/_shared/model'
import { createNewBrand, lookWhileTyping, readReady, undoNewBrand, type Look, type Made, type Ready } from './api'
import { LinkWindow } from './LinkWindow'
import { asksCode, blankDraft, bodyOf, draftProblems, givesLogin, languageFor, linkOf, NS, pressProblem, type LinkToGive, type NewBrandDraft } from './model'
import { proveCode } from './prove-code'
import { PortalStepUp } from '../portal/view/parts'
import { useAskToPublish } from './use-ask-to-publish'
import { NewBrandView } from './view/NewBrandView'

/**
 * The container of "New brand": reads what a login still misses when it opens (and again when the person comes back from the page of the
 * portal rules), looks for a known brand and address while the person types, proves the code and makes everything in ONE press, then
 * shows the link once. After "Done" the message at the foot of the page has the Undo (the link stops, the brand goes to Archived; it
 * works until somebody came in). One Idempotency-Key per window: a press again after a lost answer never makes a second brand.
 */
export interface NewBrandProps {
  readonly open: boolean
  readonly onClose: () => void
  /** Something was made or undone: the page reads again. */
  readonly onChanged?: () => void
  /** What the person typed already where they looked for the customer. */
  readonly name?: string
  /** The company the order is of: the customer is made for it (absent: as the window asks). */
  readonly companyId?: string | null
  /** It is made, and its window closes next: its link may still have to be given. */
  readonly onStarted?: () => void
  /** It was taken back with Undo: the page lets go of it. */
  readonly onTakenBack?: (customerId: string) => void
  /** The new customer, once its window (and the link of its first person) is closed: the page goes on with it. */
  readonly onMade?: (customer: { readonly id: string; readonly name: string }) => void
}

export function NewBrand(props: NewBrandProps) {
  return (
    <WithMessages namespaces={[NS, 'parties', 'portal-access']}>
      <Window {...props} />
    </WithMessages>
  )
}

const LOOK_AFTER_MS = 350

function Window({ open, onClose, onChanged, name: typed = '', companyId = null, onStarted, onTakenBack, onMade }: NewBrandProps) {
  const t = useT(NS)
  const access = useT('portal-access')
  const api = useOfficeApi()
  const session = useOfficeSession()
  const { doneWithUndo } = useUndo()
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => void (here.current = false)
  }, [])
  const prefix = companyPrefix(session.company?.code ?? '')
  const own = session.company?.country ?? 'IT'
  const [draft, setDraft] = useState<NewBrandDraft>(() => blankDraft(null, own))
  const [ready, setReady] = useState<Ready | null>(null)
  const [look, setLook] = useState<Look | null>(null)
  const [tried, setTried] = useState(false)
  const [refused, setRefused] = useState<{ field: string | null; key: string } | null>(null)
  const [code, setCode] = useState('')
  const [codeProblem, setCodeProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const asking = useAskToPublish(api, t)
  const [give, setGive] = useState<LinkToGive | null>(null)
  const made = useRef<Made | null>(null)
  const key = useRef<string | null>(null)
  const languagePicked = useRef(false)

  // ---- opened: blank, and what a login still misses. `companyId` of a several-company factory: that company's rules.
  useEffect(() => {
    if (!open) return
    setDraft({ ...blankDraft(companyId, own), name: typed.trim() })
    setLook(null)
    setTried(false)
    setRefused(null)
    setCode('')
    setCodeProblem(null)
    asking.forget()
    key.current = null
    languagePicked.current = false
  }, [open])
  const askedCompany = draft.companyId ?? null
  // Who sells: the company the customer is made for, else the one this page is of.
  const plainTax = sellsAbroad(session.companies.find((company) => company.id === askedCompany) ?? session.company)
  const readAgain = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const answer = await readReady(api, askedCompany, signal)
        setReady(answer)
        // A role of one company makes customers of that company.
        if (!answer.everyCompany && answer.company) setDraft((now) => (now.companyId === null ? { ...now, companyId: answer.company!.id } : now))
      } catch {
        // The window still makes the brand; the press itself says what is missing.
      }
    },
    [api, askedCompany],
  )
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void readAgain(controller.signal)
    const onFocus = () => void readAgain(controller.signal)
    window.addEventListener('focus', onFocus)
    return () => {
      controller.abort()
      window.removeEventListener('focus', onFocus)
    }
  }, [open, readAgain])

  // ---- while typing: a brand that looks the same, an address that is a login.
  const name = draft.name.trim()
  const email = draft.person.email.trim()
  useEffect(() => {
    if (!open || (name.length < 3 && !email.includes('@'))) {
      setLook(null)
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(() => {
      lookWhileTyping(api, { ...(name ? { name: name.slice(0, 200) } : {}), country: draft.country, ...(email ? { email: email.slice(0, 254) } : {}) }, controller.signal).then(
        (answer) => (controller.signal.aborted ? undefined : setLook(answer)),
        () => undefined,
      )
    }, LOOK_AFTER_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [open, api, name, email, draft.country])

  const problems = useMemo(() => draftProblems(draft, look, ready), [draft, look, ready])

  const change = (next: NewBrandDraft) => {
    if (next.person.language !== draft.person.language) languagePicked.current = true
    if (plainTax && next.country !== draft.country) next = { ...next, identity: plainIdentity(next.identity, next.country, plainNumberOf(next.identity)) }
    const follows = next.country !== draft.country && !languagePicked.current
    setDraft(follows ? { ...next, person: { ...next.person, language: languageFor(next.country) } } : next)
    setRefused(null)
    // Another body is another request.
    key.current = null
  }

  const said = (answer: Made, withLogin: boolean) => {
    const brand = answer.party.name
    doneWithUndo({
      message: (
        <>
          <Link className="fw-undo-link" href={recordHref(prefix, SIDES.customers, answer.party.id)}>{brand}</Link> {t(withLogin ? 'said.bothAfter' : 'said.brandAfter')}
        </>
      ),
      undo: async (undoKey) => {
        const undo = () => undoNewBrand(api, answer.party.id, answer.party.version, undoKey)
        // The code typed for the brand may be old by now (the link was sent first): it is asked here. On another page nobody can ask it.
        if (!here.current) return void (await undo())
        try {
          await guard('stepUp.sentence.invite', undo)
          onTakenBack?.(answer.party.id)
        } catch (error) {
          if (isStepUpCancelled(error)) return 'kept'
          throw error
        }
      },
      undone: t(withLogin ? 'said.undone' : 'said.undoneBrand', { brand }),
      refusal: (error) => (!isApiError(error) ? null : error.kind === 'step_up' ? t('undoCode') : error.kind === 'conflict' ? t('undoHeld') : null),
      ...(onChanged ? { onAnswer: onChanged } : {}),
    })
  }

  const goOn = () => made.current && onMade?.({ id: made.current.party.id, name: made.current.party.name })

  const submit = async () => {
    setTried(true)
    setRefused(null)
    if (busy || Object.keys(problems).length > 0) return
    setBusy(true)
    setCodeProblem(null)
    try {
      if (asksCode(draft, ready) || (codeProblem !== null && givesLogin(draft, ready))) {
        const until = await proveCode(api, code)
        setReady((now) => (now ? { ...now, codeUntil: until } : now))
        setCode('')
      }
    } catch (error) {
      setCodeProblem(access(stepUpProblem(error)))
      setCode('')
      setBusy(false)
      return
    }
    try {
      key.current ??= newIdempotencyKey()
      const answer = await createNewBrand(api, bodyOf(draft, ready, session.companies.length), key.current)
      made.current = answer
      // An EU business: VIES is asked at once, so its answer is kept as the proof (it never holds the window).
      if (!plainTax && draft.withTax && draft.identity.taxMode === 'EU_B2B' && session.permissions.includes('parties.vies')) void checkVies(api, answer.party.id, draft.companyId === null && session.company ? { companyId: session.company.id } : {}).catch(() => undefined)
      onStarted?.()
      onClose()
      onChanged?.()
      const link = linkOf(answer, draft)
      if (link) setGive(link)
      else {
        said(answer, false)
        goOn()
      }
    } catch (error) {
      if (isApiError(error) && error.kind === 'step_up') {
        setReady((now) => (now ? { ...now, codeUntil: null } : now))
        setCodeProblem(t('problem.code'))
      } else setRefused(pressProblem(error))
    } finally {
      setBusy(false)
    }
  }

  const ask = async () => {
    if (!ready?.company || !ready.ask) return
    if (!(await asking.ask(ready.company.id, ready.ask.id, name))) setRefused({ field: null, key: 'problem.other' })
  }

  return (
    <>
      <NewBrandView
        model={{
          open,
          draft,
          ready,
          look,
          problems,
          tried,
          refused,
          code,
          codeProblem,
          busy,
          plainTax,
          companies: session.companies.map((company) => ({ id: company.id, name: company.name })),
          rules: ready && !ready.rulesPublished ? { companyId: ready.company?.id ?? '', mayPublish: ready.mayPublish, ask: ready.ask, asked: asking.askedOf(ready.company?.id ?? ''), href: writeHref(prefix, ready.company?.id ?? null, 'PORTAL_TERMS') } : null,
          hrefOf: (partyId, customer) => recordHref(prefix, SIDES[customer ? 'customers' : 'suppliers'], partyId),
        }}
        actions={{ onDraft: change, onCode: setCode, onAsk: () => void ask(), onSubmit: () => void submit(), onClose }}
      />
      <LinkWindow
        give={give}
        onStopped={() => {
          setGive(null)
          onChanged?.()
          if (made.current) said(made.current, false)
          goOn()
        }}
        onDone={() => {
          setGive(null)
          if (made.current) said(made.current, true)
          goOn()
        }}
      />
      <PortalStepUp model={stepUp} onSubmit={(code) => void submitStepUp(code)} onClose={cancelStepUp} />
    </>
  )
}
