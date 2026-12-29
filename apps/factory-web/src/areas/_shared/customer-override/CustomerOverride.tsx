'use client'

import { questionIn } from '@nexus/factory-domain/approvals-out/own-questions'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { Copy, ExternalLink, Gavel, Paperclip, Undo2 } from 'lucide-react'
import { KIND_RULES } from '@nexus/factory-domain/approvals-out/kinds'
import { businessDate } from '@nexus/factory-domain/core/time'
import { Banner, Field, useToast } from '@nexus/ui/components'
import { Button, Checkbox, FilterChip, Input, RadioCard, Spinner, Tag } from '@nexus/ui/primitives'
import { Alone } from '../../../lib/alone/Alone'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { formatDate, formatDateTime } from '../../../lib/i18n/format'
import { Modal, StepUpModal, Textarea } from '../../../lib/i18n/ds-parts'
import type { Locale } from '../../../lib/i18n/locales'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { useLiveBus } from '../../../shell/live/use-live'
import { isStepUpCancelled, runWithStepUp, StepUpCancelled } from '../../admin/shared/step-up'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-ov-a39a48 (BLOCKS A48): the override kit
import { overrideWarningsOf, type OverrideWarning } from '../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../lib/window-shell/view/DoItAnywayWindow'
import { decideForParty, evidenceLink, HEARD_HOW, readOverrideRequest, readRecordRequests, readReverseOutlook, reverseAnswer, stepUpWith, undoReverse, uploadEvidence, type OverrideRequest } from './api' // owr-buildc-ns9f: + the mail or PDF
import {
  actOf,
  anywayWarningKey,
  decideBodyOf,
  decideDraftHeld,
  decisionsFor,
  effectKey,
  emptyDecideDraft,
  factsOf,
  isDesignYes,
  madeSince,
  NAMESPACES,
  NS,
  outcomeKey,
  outcomeOfDecide,
  outcomeOfReverse,
  OVERRIDE_LIMITS,
  OVERRIDE_RIGHT,
  overrideHeld,
  overrideProblem,
  pickRequest,
  readOutcomeOf,
  readyReason,
  reasonHeld,
  refusalCodeOf,
  reverseWhatKey,
  stepUpProblemOf,
  taskHref,
  type DecideDraft,
  type DecideField,
  type EvidenceDraft, // owr-buildc-ns9f
  type OverrideAct,
  type OverrideFact,
  type OverrideOutcome,
  type Phrase,
} from './model'
import { endMessage, messageStands } from '../../sales/orders/record/take-back/standing'
import { CustomerOverrideContext, type CustomerOverrideProps, type CustomerOverrideScope } from './slot'
import { TakeBackYesWindow, type OutlookRead } from './TakeBackYes'
import './customer-override.css'

/**
 * F-PR-09 — "Decide for <customer>" and "Reverse" on an approval asked of a customer (production plan §3 "No silent decisions: …
 * it must use Decide for the brand (reason, brand told, second person when switched on). Undo is refused in words when the effect
 * cannot be undone"; 08-backend §4.6; lead pick L6). The page's container wraps its view in CustomerOverrideProvider; each
 * CustomerOverrideSlot of the view then draws, for its one request:
 *
 *   what was done  "Decided for Brand Alpha by Carlo Prova: …", "Reversed by … on …: …", "… waits for a second person" (its task
 *                  in Home › Approvals)
 *   the act        Decide for <customer>… on an open request; Reverse… on an answer not reversed yet — each held with its reason
 *                  (the right, the customer's own word, a second person asked already, never the person who asked, offline)
 *   the dialog     the decision (as the kind allows), the words for a change or a refusal, why we decide (the customer reads it),
 *                  the typed name; for a reversal what it does to the record and why (the customer reads it). Send asks a fresh
 *                  code (step-up) when the API wants one, then sends once with one Idempotency-Key
 *   what happened  done, or asked of a second person (its task); what the reversal did; a new date's link ONCE
 *   own word       owr-ov-a39a48 (BLOCKS A48): a revised order or a design proof the customer answered by mail or on a PDF — the
 *                  API's 409 `override/OWN_WORD` opens the override kit's "Do it anyway…" window (a reason kept in the history);
 *                  its button sends the decision again with it. A concession and a signature stay held (the customer's own word)
 *
 * The API decides everything again (its refusals said from their codes). Another customer's request reads as nothing here
 * (404 → the part draws nothing): never "another customer's" (PW-04, PW-09 web side).
 */

interface Host {
  readonly api: ApiClient
  /** `/w/<company>`: the second person's task in Home › Approvals. */
  readonly prefix: string
  /** The reader holds production.brand.override (the API says per customer through `may`). */
  readonly can: boolean
  /** The reader's own name: the typed name's first value. */
  readonly typedName: string
  /** owr-buildc-ns9f: the reader sees prices (money.price): the customer's mail or PDF may be marked "This file has prices". */
  readonly seesPrices: boolean
  /** The page reads its own record again (a decided round, a passed gate, the counter's state). */
  readonly onDone: () => void
}

/** Gives the slots under it the part, with the signed-in person and the page's own read-again. */
export function CustomerOverrideProvider({ onDone, children }: { readonly onDone?: () => void; readonly children?: ReactNode }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const done = useRef(onDone)
  done.current = onDone
  const prefix = companyPrefix(session.company?.code ?? '')
  const can = session.permissions.includes(OVERRIDE_RIGHT)
  const typedName = session.user.displayName
  const seesPrices = session.permissions.includes('money.price') // owr-buildc-ns9f
  const scope = useMemo<CustomerOverrideScope>(
    () => ({ render: (props: CustomerOverrideProps) => <OverridePart {...props} host={{ api, prefix, can, typedName, seesPrices, onDone: () => done.current?.() }} /> }),
    [api, prefix, can, typedName, seesPrices],
  )
  return <CustomerOverrideContext.Provider value={scope}>{children}</CustomerOverrideContext.Provider>
}

function OverridePart(props: CustomerOverrideProps & { readonly host: Host }) {
  return (
    <WithMessages namespaces={NAMESPACES}>
      <Part {...props} />
    </WithMessages>
  )
}

type Read = { readonly status: 'loading' } | { readonly status: 'ready'; readonly request: OverrideRequest | null } | { readonly status: 'hidden' } | { readonly status: 'failed'; readonly problem: string }

type Fields = Partial<Record<DecideField, Phrase>>

// F-PR-16: exported for the design case (fixtures.ts), as are the two dialogs below.
export type Dialog =
  | { readonly act: 'decide'; readonly draft: DecideDraft; readonly problem: Phrase | null; readonly fields: Fields; /* owr-buildc-ns9f */ readonly evidence?: (EvidenceDraft & { readonly file: File }) | null }
  | { readonly act: 'reverse'; readonly reason: string; readonly problem: Phrase | null; readonly fields: Fields }

interface StepUpState {
  readonly open: boolean
  readonly busy: boolean
  /** A key of this catalogue (the code refused). */
  readonly problem: string | null
}

const STEP_UP_CLOSED: StepUpState = Object.freeze({ open: false, busy: false, problem: null })

const subtitleOf = (request: OverrideRequest, locale: Locale): string => `${KIND_RULES[request.kind].name[locale]} · ${request.record.words[locale]}`

function Part({ source, customer, version, layout = 'block', about = null, host }: CustomerOverrideProps & { readonly host: Host }) {
  const t = useT(NS)
  const locale = useLocale()
  const { api } = host
  const requestId = 'requestId' in source ? source.requestId : null
  const recordType = 'record' in source ? source.record.type : null
  const recordId = 'record' in source ? source.record.id : null
  const [read, setRead] = useState<Read>({ status: 'loading' })
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<OverrideOutcome | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [stepUp, setStepUp] = useState<StepUpState>(STEP_UP_CLOSED)
  // owr-ov-a39a48 (BLOCKS A48): the warnings the decision stopped on (the override kit's window), else null.
  const [anyway, setAnyway] = useState<readonly OverrideWarning[] | null>(null)
  const waiting = useRef<{ resolve: () => void; reject: (error: unknown) => void } | null>(null)
  const turn = useRef(0)
  // The design of an order: what was made with it already, read when its window opens.
  const [outlook, setOutlook] = useState<OutlookRead>({ status: 'loading' })
  const { doneWithUndo } = useUndo()
  const { toast } = useToast()
  const shown = read.status === 'ready' ? read.request : null
  const shownRef = useRef(shown)
  shownRef.current = shown
  const dialogRef = useRef(dialog)
  dialogRef.current = dialog

  const load = useCallback(async () => {
    const mine = ++turn.current
    try {
      const request = requestId !== null ? await readOverrideRequest(api, requestId) : recordType !== null && recordId !== null ? pickRequest(await readRecordRequests(api, { type: recordType, id: recordId })) : null
      if (mine === turn.current) setRead({ status: 'ready', request })
    } catch (error) {
      if (mine !== turn.current) return
      const failed = readOutcomeOf(error)
      setRead(failed.hidden ? { status: 'hidden' } : { status: 'failed', problem: failed.problem })
    }
  }, [api, requestId, recordType, recordId])

  useEffect(() => {
    void load()
  }, [load, version])

  // Someone answered, decided or reversed it meanwhile (another tab, the customer, the second person's yes): read it again.
  const live = useLiveBus(
    {
      onChange: (change) => {
        if (!change.type.startsWith('approval_request.')) return
        const fields = change.fields
        const now = shownRef.current
        const ours =
          (requestId !== null && fields.requestId === requestId) ||
          (recordType !== null && fields.recordType === recordType && fields.recordId === recordId) ||
          (now !== null && (fields.requestId === now.id || (fields.recordType === now.record.type && fields.recordId === now.record.id)))
        if (ours) void load()
      },
      onReconnect: () => void load(),
    },
    read.status !== 'hidden',
  )

  // ---- the fresh code (step-up): asked only when the API wants one, at the moment of the act ----
  const askForCode = () =>
    new Promise<void>((resolve, reject) => {
      waiting.current = { resolve, reject }
      setStepUp({ open: true, busy: false, problem: null })
    })
  const submitCode = async (code: string) => {
    setStepUp((now) => ({ ...now, busy: true, problem: null }))
    try {
      await stepUpWith(api, code)
      setStepUp(STEP_UP_CLOSED)
      waiting.current?.resolve()
      waiting.current = null
    } catch (error) {
      setStepUp((now) => ({ ...now, busy: false, problem: stepUpProblemOf(error) }))
    }
  }
  const cancelCode = () => {
    setStepUp(STEP_UP_CLOSED)
    waiting.current?.reject(new StepUpCancelled())
    waiting.current = null
  }

  // ---- the acts ----
  const finish = (done: OverrideOutcome, request: OverrideRequest) => {
    setAnyway(null)
    setDialog(null)
    setOutcome(done)
    setCopied(null)
    setRead((now) => (now.status === 'ready' && now.request?.id === request.id ? { status: 'ready', request } : now))
    void load()
    host.onDone()
  }
  const refused = (error: unknown) => {
    if (isStepUpCancelled(error)) return
    const problem = overrideProblem(error)
    setDialog((now) => (now ? { ...now, problem: problem.phrase, fields: problem.fields } : now))
    if (problem.reload) void load()
  }
  const sendDecide = async (override: OverrideInput | null = null) => {
    const current = dialogRef.current
    const request = shownRef.current
    if (!current || current.act !== 'decide' || !request || busy) return
    const decision = current.draft.decision
    if (decision === null || decideDraftHeld(request.kind, current.draft, aloneOf(request)) !== null) return
    setBusy(true)
    const key = newIdempotencyKey()
    // owr-buildc-ns9f (no-stops § 3): the customer's mail or PDF goes on the request first (office only), once — a second send (the
    // OWN_WORD window, a fresh code) names the file already added.
    let evidenceFileId = current.evidence?.fileId ?? null
    if (current.evidence && evidenceFileId === null) {
      const said = (problem: Phrase) => setDialog((now) => (now?.act === 'decide' ? { ...now, problem, fields: {} } : now))
      try {
        const added = await uploadEvidence(api, request, current.evidence.file, current.evidence.priced)
        if (added.kind === 'refused') {
          said({ key: 'evidence.refused', params: { name: current.evidence.file.name } })
          setBusy(false)
          return
        }
        setDialog((now) => (now?.act === 'decide' && now.evidence ? { ...now, evidence: { ...now.evidence, fileId: added.fileId } } : now))
        if (added.held) {
          said({ key: 'evidence.held', params: { name: current.evidence.file.name } })
          setBusy(false)
          return
        }
        evidenceFileId = added.fileId
      } catch {
        said({ key: 'evidence.failed', params: { name: current.evidence.file.name } })
        setBusy(false)
        return
      }
    }
    try {
      const answer = await runWithStepUp(() => decideForParty(api, request.id, decideBodyOf(request, { ...current.draft, decision }, override, evidenceFileId, request.alone === 'MAY'), key), askForCode)
      finish(outcomeOfDecide(answer), answer.request)
    } catch (error) {
      // owr-ov-a39a48 (BLOCKS A48): the customer's own word — the kit's window asks why, then the decision goes again with it.
      const warnings = override ? null : overrideWarningsOf(error)
      if (warnings) {
        setAnyway(warnings)
        return
      }
      setAnyway(null)
      refused(error)
    } finally {
      setBusy(false)
    }
  }
  const sendReverse = async () => {
    const current = dialogRef.current
    const request = shownRef.current
    if (!current || current.act !== 'reverse' || !request || busy || reasonHeld(current.reason) !== null) return
    setBusy(true)
    const key = newIdempotencyKey()
    try {
      const answer = await runWithStepUp(() => reverseAnswer(api, request.id, { version: request.version, reason: current.reason.trim() }, key), askForCode)
      const outcome = outcomeOfReverse(answer)
      finish(outcome, answer.request)
      if (isDesignYes(request) && !outcome.secondPerson) {
        setOutcome(null)
        sayTakenBack(answer.request, madeSince(outlook.status === 'ready' ? outlook.value.made : null, answer.made ?? null))
      }
    } catch (error) {
      refused(error)
    } finally {
      setBusy(false)
    }
  }
  // ---- the design of an order: a slip is undone, at the foot of the page or beside the answer ----
  const refusalWords = (error: unknown): string | null => {
    const { key, params } = overrideProblem(error).phrase
    return refusalCodeOf(error) || key === 'refusal.stepUp' ? t(key, { customer, ...params }) : null
  }
  const readAgain = () => {
    void load()
    host.onDone()
  }
  const sayTakenBack = (taken: OverrideRequest, since: ReturnType<typeof madeSince>) => {
    const message = [t('takeBack.done', { customer }), ...(since.papers.length > 0 ? [t('takeBack.meanwhilePrinted', { papers: since.papers.join(', ') })] : []), ...(since.cut.length > 0 ? [t('takeBack.meanwhileCut', { products: since.cut.join(', ') })] : [])].join(' ')
    if (!taken.may.undoReverse) return void toast(message, 'success')
    const bar = doneWithUndo({ message, undo: (key) => undoReverse(api, taken.id, taken.version, key).then(() => undefined), undone: t('takeBack.undone'), refusal: refusalWords, onAnswer: readAgain })
    messageStands('DESIGN_BACK', taken.id, bar)
  }
  const sendUndo = async (request: OverrideRequest) => {
    if (busy) return
    setBusy(true)
    const key = newIdempotencyKey()
    try {
      await runWithStepUp(() => undoReverse(api, request.id, request.version, key), askForCode)
      // The message of the taking back is not true any more.
      endMessage('DESIGN_BACK', request.id)
      toast(t(isDesignYes(request) ? 'takeBack.undone' : 'takeBack.undoneAnswer'), 'success')
    } catch (error) {
      if (!isStepUpCancelled(error)) toast(refusalWords(error) ?? t(overrideProblem(error).phrase.key, { customer }), 'danger')
    } finally {
      setBusy(false)
      readAgain()
    }
  }
  const readOutlook = (request: OverrideRequest) => {
    setOutlook({ status: 'loading' })
    readReverseOutlook(api, request.id).then((value) => setOutlook({ status: 'ready', value }), () => setOutlook({ status: 'failed' }))
  }
  // owr-buildc-ns9f: the kept mail or PDF opens in a new tab (a presigned link of 60 seconds, the office's own read).
  const openEvidence = (fileId: string) => {
    void evidenceLink(api, fileId).then((url) => window.open(url, '_blank', 'noopener'), () => undefined)
  }
  const openAct = (act: OverrideAct) => {
    setOutcome(null)
    setAnyway(null)
    if (act === 'reverse' && shown && isDesignYes(shown)) readOutlook(shown)
    setDialog(act === 'decide' ? { act: 'decide', draft: emptyDecideDraft(host.typedName, businessDate(new Date())), problem: null, fields: {} } : { act: 'reverse', reason: '', problem: null, fields: {} })
  }
  const copyLink = (link: string) => {
    void navigator.clipboard?.writeText(link).then(
      () => setCopied('done.copied'),
      () => setCopied('done.copyFailed'),
    )
  }

  if (read.status === 'hidden') return null
  if (read.status === 'loading') return layout !== 'block' ? null : <p className="fw-cov-hint" aria-busy="true">{t('read.loading')}</p>
  if (read.status === 'failed') {
    return (
      <span className="fw-cov-line">
        <span className="fw-cov-hint">{t(read.problem)}</span>
        <Button size="sm" variant="quiet" onClick={() => void load()}>
          {t('read.retry')}
        </Button>
      </span>
    )
  }
  const request = read.request
  if (!request) return null
  const act = actOf(request)
  const facts = factsOf(request)
  const undo = request.may.undoReverse === true && host.can
  if (act === null && facts.length === 0 && outcome === null) return null
  const say = (phrase: Phrase | null): string | null => (phrase ? t(phrase.key, { customer, ...phrase.params }) : null)
  const held = act ? overrideHeld(request, act, { can: host.can, offline: live === 'offline', busy, locale }) : null
  const button = act ? (
    <Button size="sm" variant={act === 'decide' || layout === 'beside' ? 'secondary' : 'quiet'} heldReason={say(held)} aria-haspopup="dialog" onClick={() => openAct(act)}>
      {act === 'decide' ? <Gavel size={13} aria-hidden /> : <Undo2 size={13} aria-hidden />} {t(act === 'decide' ? 'act.decide' : isDesignYes(request) ? 'takeBack.act' : 'act.reverse', { customer })}
    </Button>
  ) : undo ? (
    <Button size="sm" variant="secondary" heldReason={live === 'offline' ? t('held.offline') : null} disabled={busy} onClick={() => void sendUndo(request)}>
      <Undo2 size={13} aria-hidden /> {t('takeBack.undo')}
    </Button>
  ) : null
  // owr-ov-a39a48 (BLOCKS A48): the warnings in our words (the customer's own word with its kind; any other as the API said it).
  const anywayWarnings = (anyway ?? []).map((warning) => {
    const key = anywayWarningKey(warning.code)
    return key ? { code: warning.code, words: t(key, { customer, kind: KIND_RULES[request.kind].name[locale] }) } : warning
  })
  const dialogs = (
    <>
      {dialog?.act === 'decide' && anyway === null && (
        <DecideDialog
          request={request}
          customer={customer}
          dialog={dialog}
          busy={busy}
          seesPrices={host.seesPrices}
          alone={request.alone ? <Alone says={request.alone} companyId={request.companyId} onSwitched={() => void load()} /> : null}
          onEvidence={(evidence) => setDialog((now) => (now?.act === 'decide' ? { ...now, evidence, problem: null, fields: {} } : now))}
          onDraft={(patch) => setDialog((now) => (now?.act === 'decide' ? { ...now, draft: { ...now.draft, ...patch }, problem: null, fields: {} } : now))}
          onSend={() => void sendDecide()}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.act === 'decide' && anyway !== null && (
        <DoItAnywayWindow open onClose={() => setAnyway(null)} warnings={anywayWarnings} act={{ words: t('decide.go', { customer }), run: (override) => void sendDecide(override), busy }} />
      )}
      {dialog?.act === 'reverse' && isDesignYes(request) && (
        <TakeBackYesWindow
          request={request}
          customer={customer}
          about={about}
          outlook={outlook}
          reason={dialog.reason}
          problem={dialog.problem}
          reasonProblem={dialog.fields.reason ?? null}
          busy={busy}
          onReason={(reason) => setDialog((now) => (now?.act === 'reverse' ? { ...now, reason, problem: null, fields: {} } : now))}
          onRetry={() => readOutlook(request)}
          onSend={() => void sendReverse()}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.act === 'reverse' && !isDesignYes(request) && (
        <ReverseDialog
          request={request}
          customer={customer}
          dialog={dialog}
          busy={busy}
          onReason={(reason) => setDialog((now) => (now?.act === 'reverse' ? { ...now, reason, problem: null, fields: {} } : now))}
          onSend={() => void sendReverse()}
          onClose={() => setDialog(null)}
        />
      )}
      {stepUp.open && (
        <StepUpModal
          open
          title={t('stepUp.title')}
          sentence={t('stepUp.sentence', { customer })}
          busy={stepUp.busy}
          error={stepUp.problem ? t(stepUp.problem) : null}
          onSubmit={(code) => void submitCode(code)}
          onClose={cancelCode}
          confirmLabel={t('stepUp.confirm')}
        />
      )}
    </>
  )

  // The page says the answer in its own words: only what it can not know stands beside it.
  if (layout === 'beside') {
    const pending = facts.some((fact) => fact.kind === 'pending') || outcome?.secondPerson
    if (!button && !pending) return null
    return (
      <span className="fw-cov-row">
        {pending ? <Tag tone="info">{t('row.pending')}</Tag> : button}
        {dialogs}
      </span>
    )
  }
  if (layout === 'row') {
    return (
      <span className="fw-cov-row">
        {button}
        {facts.map((fact) => (
          <Tag key={fact.kind} tone={fact.kind === 'pending' ? 'info' : 'neutral'}>
            {t(`row.${fact.kind}`)}
          </Tag>
        ))}
        {outcome && <Tag tone={outcome.secondPerson ? 'info' : 'success'}>{t(outcome.secondPerson ? 'row.asked' : 'row.done')}</Tag>}
        {dialogs}
      </span>
    )
  }

  return (
    <div className="fw-cov-part">
      {request.moneyHeld && <p className="fw-cov-hint">{t('moneyHeld')}</p>}
      {facts.map((fact) => (
        <FactLine key={fact.kind} fact={fact} customer={customer} prefix={host.prefix} onOpen={openEvidence} />
      ))}
      {outcome && <OutcomeBanner outcome={outcome} customer={customer} prefix={host.prefix} copied={copied} onCopy={copyLink} onDismiss={() => setOutcome(null)} />}
      {button && <span className="fw-cov-line">{button}</span>}
      {dialogs}
    </div>
  )
}

/** One thing done: decided for the customer, its answer reversed, an override waiting for a second person (with its task). */
function FactLine({ fact, customer, prefix, onOpen }: { readonly fact: OverrideFact; readonly customer: string; readonly prefix: string; /* owr-buildc-ns9f */ readonly onOpen?: (fileId: string) => void }) {
  const t = useT(NS)
  const locale = useLocale()
  if (fact.kind === 'pending') {
    return (
      <span className="fw-cov-line">
        <span className="fw-cov-text">{t(`fact.pending.${fact.act}`, { customer })}</span>
        <Button size="sm" variant="quiet" asChild>
          <Link href={taskHref(prefix, fact.taskId)}>
            <ExternalLink size={13} aria-hidden /> {t('fact.openTask')}
          </Link>
        </Button>
      </span>
    )
  }
  if (fact.kind === 'decidedFor') {
    const words = <p className="fw-cov-text">{t(`${fact.name ? 'fact.decidedFor' : 'fact.decidedForUs'}${fact.reason === null ? 'NoWhy' : ''}`, { customer, name: fact.name ?? '', reason: fact.reason ?? '' })}</p>
    const said = fact.heard ? (
      <>
        {words}
        <p className="fw-cov-hint">{t('fact.heard', { name: fact.heard.from, how: t(`heard.${fact.heard.how}`), on: formatDate(`${fact.heard.on}T12:00:00Z`, { locale }) })}</p>
      </>
    ) : (
      words
    )
    // owr-buildc-ns9f (no-stops § 3): the customer's own mail or PDF it was recorded from, one click from the yes (a dispute).
    if (!fact.evidence || !onOpen) return said
    const evidence = fact.evidence
    // B-CP-014 (the money wall): it shows prices and the reader sees none — said, never opened, no name.
    if (evidence.locked) {
      return (
        <>
          {said}
          <p className="fw-cov-text">{t('fact.evidenceLocked')}</p>
        </>
      )
    }
    return (
      <>
        {said}
        <span className="fw-cov-line">
          <Button size="sm" variant="quiet" onClick={() => onOpen(evidence.fileId)}>
            <Paperclip size={13} aria-hidden /> {t('fact.evidence', { name: evidence.name })}
          </Button>
        </span>
      </>
    )
  }
  return <p className="fw-cov-text">{t(`${fact.name ? 'fact.reversed' : 'fact.reversedUs'}${fact.reason === null ? 'NoWhy' : ''}`, { name: fact.name ?? '', when: formatDateTime(fact.at, { locale }), reason: fact.reason ?? '' })}</p>
}

/** What happened: done (and what a reversal did), or asked of a second person (its task); a new date's link once, to pass on. */
function OutcomeBanner({
  outcome,
  customer,
  prefix,
  copied,
  onCopy,
  onDismiss,
}: {
  readonly outcome: OverrideOutcome
  readonly customer: string
  readonly prefix: string
  readonly copied: string | null
  readonly onCopy: (link: string) => void
  readonly onDismiss: () => void
}) {
  const t = useT(NS)
  const effects = outcome.effects.map((effect) => t(effectKey(effect))).join(' ')
  const link = outcome.link
  return (
    <Banner
      tone={outcome.secondPerson ? 'info' : 'success'}
      title={t(outcomeKey(outcome), { customer })}
      onDismiss={onDismiss}
      action={
        outcome.secondPerson && outcome.taskId ? (
          <Button size="sm" variant="quiet" asChild>
            <Link href={taskHref(prefix, outcome.taskId)}>
              <ExternalLink size={13} aria-hidden /> {t('fact.openTask')}
            </Link>
          </Button>
        ) : undefined
      }
    >
      {effects !== '' && <span className="fw-cov-text">{effects}</span>}
      {link && (
        <span className="fw-cov-line">
          <span className="fw-cov-url">{link}</span>
          <Button size="sm" onClick={() => onCopy(link)}>
            <Copy size={13} aria-hidden /> {t('done.copy')}
          </Button>
          <span className="fw-cov-hint">{t('done.linkOnce', { customer })}</span>
        </span>
      )}
      {copied && <span className="fw-cov-hint">{t(copied)}</span>}
    </Banner>
  )
}

/** ⌘↵ / Ctrl+↵ sends, only while nothing holds it. */
const sendKeys = (held: string | null, onSend: () => void) => (event: KeyboardEvent<HTMLElement>) => {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && held === null) {
    event.preventDefault()
    onSend()
  }
}

/** What holds the send where they asked it themselves and nobody else could write the answer down. */
const aloneOf = (request: OverrideRequest) => (request.alone ? { says: request.alone, today: businessDate(new Date()) } : null)

/** How the customer answered, who, and on which day: where they asked it themselves and are alone. How they answered gives the reason its words. */
function HeardFields({ draft, customer, error, onDraft }: { readonly draft: DecideDraft; readonly customer: string; readonly error: (field: DecideField) => string | undefined; readonly onDraft: (patch: Partial<DecideDraft>) => void }) {
  const t = useT(NS)
  const heard = (patch: Partial<DecideDraft['heard']>) => ({ heard: { ...draft.heard, ...patch } })
  const ready = HEARD_HOW.map((how) => t(`decide.heard.reason.${how}`))
  return (
    <>
      <fieldset className="fw-cov-radios">
        <legend className="fw-cov-legend">{t('decide.heard.how', { customer })}</legend>
        <span className="fw-cov-reasons">
          {HEARD_HOW.map((how, at) => (
            <FilterChip key={how} size="md" pressed={draft.heard.how === how} onClick={() => onDraft({ ...heard({ how }), reason: readyReason(draft.reason, ready, ready[at]!) })}>
              {t(`heard.${how}`)}
            </FilterChip>
          ))}
        </span>
      </fieldset>
      {error('heard.how') && <p className="fw-cov-error">{error('heard.how')}</p>}
      <Field label={t('decide.heard.from')} hint={t('decide.heard.fromHint')} required error={error('heard.from')}>
        <Input value={draft.heard.from} maxLength={OVERRIDE_LIMITS.typedName} autoComplete="off" onChange={(event) => onDraft(heard({ from: event.target.value }))} />
      </Field>
      <Field label={t('decide.heard.on')} required error={error('heard.on')}>
        <Input type="date" max={businessDate(new Date())} value={draft.heard.on} onChange={(event) => onDraft(heard({ on: event.target.value }))} />
      </Field>
    </>
  )
}

/** "Decide for <customer>": the decision as the kind allows, the words for a change or a refusal, why (they read it), the typed name. */
export function DecideDialog({
  request,
  customer,
  dialog,
  busy,
  seesPrices = false,
  alone = null,
  onEvidence,
  onDraft,
  onSend,
  onClose,
}: {
  readonly request: OverrideRequest
  readonly customer: string
  readonly dialog: Extract<Dialog, { act: 'decide' }>
  readonly busy: boolean
  /** owr-buildc-ns9f: the reader sees prices — "This file has prices" is theirs to tick. */
  readonly seesPrices?: boolean
  /** Their own ask that nobody else could write down: what they may do about it (lib/alone). */
  readonly alone?: ReactNode
  /** owr-buildc-ns9f: the customer's mail or PDF chosen (null: taken out). */
  readonly onEvidence?: (evidence: (EvidenceDraft & { readonly file: File }) | null) => void
  readonly onDraft: (patch: Partial<DecideDraft>) => void
  readonly onSend: () => void
  readonly onClose: () => void
}) {
  const t = useT(NS)
  const locale = useLocale()
  const draft = dialog.draft
  const held: Phrase | null = busy ? { key: 'held.busy' } : decideDraftHeld(request.kind, draft, aloneOf(request))
  const heldText = held ? t(held.key, { customer, ...held.params }) : null
  const fieldError = (field: DecideField): string | undefined => (dialog.fields[field] ? t(dialog.fields[field]!.key) : undefined)
  const words = draft.decision !== null && draft.decision !== 'APPROVED' ? draft.decision : null
  return (
    <Modal
      open
      onClose={onClose}
      title={t('decide.title', { customer })}
      subtitle={subtitleOf(request, locale)}
      size="md"
      footer={
        <>
          <Button size="sm" variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" variant="primary" heldReason={heldText} onClick={onSend} aria-keyshortcuts="Meta+Enter Control+Enter">
            {busy ? <Spinner size={12} /> : <Gavel size={13} aria-hidden />} {t('decide.go', { customer })}
          </Button>
        </>
      }
    >
      {/* F-PR-16: no form element — Enter in a one-line field (the typed name) sends nothing; the send button and ⌘↵ send. */}
      <div className="fw-cov-form" onKeyDown={sendKeys(heldText, onSend)}>
        {dialog.problem && <Banner tone="danger" title={t(dialog.problem.key, { customer, ...dialog.problem.params })} />}
        {alone}
        <p className="fw-cov-text">{t('decide.body', { customer })}</p>
        {request.question && request.question.trim() !== '' && <p className="fw-cov-hint">{t('decide.asked', { question: questionIn(request.question, locale), due: formatDateTime(request.dueAt, { locale }) })}</p>}
        <fieldset className="fw-cov-radios">
          <legend className="fw-cov-legend">{t('decide.legend')}</legend>
          {decisionsFor(request.kind).map((decision) => (
            <RadioCard
              key={decision}
              name={`decide-for-${request.id}`}
              value={decision}
              title={t(`decision.${decision}`)}
              description={t(`decision.hint.${decision}`, { customer })}
              checked={draft.decision === decision}
              selected={draft.decision === decision}
              onChange={() => onDraft({ decision })}
            />
          ))}
        </fieldset>
        {dialog.fields.decision && <p className="fw-cov-error">{t(dialog.fields.decision.key)}</p>}
        {words && (
          <Field label={t(words === 'REFUSED' ? 'decide.why' : 'decide.changes')} hint={t('decide.answerHint', { customer })} required error={fieldError('answer')}>
            <Textarea value={draft.answer} rows={3} honourRows limit={OVERRIDE_LIMITS.answer} onChange={(event) => onDraft({ answer: event.target.value })} />
          </Field>
        )}
        {request.alone === 'MAY' && <HeardFields draft={draft} customer={customer} error={fieldError} onDraft={onDraft} />}
        <Field label={t('decide.reason')} hint={t('decide.reasonHint', { customer, max: OVERRIDE_LIMITS.reason })} required error={fieldError('reason')}>
          <Textarea value={draft.reason} rows={3} honourRows limit={OVERRIDE_LIMITS.reason} onChange={(event) => onDraft({ reason: event.target.value })} />
        </Field>
        <Field label={t('decide.typedName')} hint={t('decide.typedNameHint', { customer })} required error={fieldError('typedName')}>
          <Input value={draft.typedName} maxLength={OVERRIDE_LIMITS.typedName} autoComplete="name" onChange={(event) => onDraft({ typedName: event.target.value })} />
        </Field>
        {/* owr-buildc-ns9f (no-stops § 3, the Owner 2026-12-05): the customer's own mail or PDF, kept with this answer for the office only — optional. */}
        <Field label={t('decide.evidence')} hint={t('decide.evidenceHint', { customer })}>
          <Input
            type="file"
            aria-label={t('decide.evidencePick')}
            disabled={busy || !onEvidence}
            onChange={(event) => {
              const file = event.target.files?.[0] ?? null
              onEvidence?.(file ? { file, priced: false, fileId: null } : null)
            }}
          />
        </Field>
        {dialog.evidence && seesPrices ? <Checkbox label={t('decide.evidencePriced')} checked={dialog.evidence.priced} disabled={busy || dialog.evidence.fileId !== null} onChange={(event) => onEvidence?.({ ...dialog.evidence!, priced: event.target.checked })} /> : null}
        <p className="fw-cov-hint">{t('decide.stepUp')}</p>
        {request.alone !== 'MAY' && <p className="fw-cov-hint">{t('decide.secondPerson')}</p>}
      </div>
    </Modal>
  )
}

/** "Reverse": what it does to the record, the answer it reverses, why (the customer reads it). */
export function ReverseDialog({
  request,
  customer,
  dialog,
  busy,
  onReason,
  onSend,
  onClose,
}: {
  readonly request: OverrideRequest
  readonly customer: string
  readonly dialog: Extract<Dialog, { act: 'reverse' }>
  readonly busy: boolean
  readonly onReason: (reason: string) => void
  readonly onSend: () => void
  readonly onClose: () => void
}) {
  const t = useT(NS)
  const locale = useLocale()
  const held: Phrase | null = busy ? { key: 'held.busy' } : reasonHeld(dialog.reason)
  const heldText = held ? t(held.key, { customer, ...held.params }) : null
  const answer = request.answer
  return (
    <Modal
      open
      onClose={onClose}
      title={t('reverse.title', { customer })}
      subtitle={subtitleOf(request, locale)}
      size="md"
      footer={
        <>
          <Button size="sm" variant="quiet" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" variant="danger" heldReason={heldText} onClick={onSend} aria-keyshortcuts="Meta+Enter Control+Enter">
            {busy ? <Spinner size={12} /> : <Undo2 size={13} aria-hidden />} {t('reverse.go')}
          </Button>
        </>
      }
    >
      {/* F-PR-16: no form element — Enter in a one-line field (the typed name) sends nothing; the send button and ⌘↵ send. */}
      <div className="fw-cov-form" onKeyDown={sendKeys(heldText, onSend)}>
        {dialog.problem && <Banner tone="danger" title={t(dialog.problem.key, { customer, ...dialog.problem.params })} />}
        {answer && (
          <p className="fw-cov-hint">
            {t(answer.via === 'OFFICE' ? 'reverse.answerOurs' : 'reverse.answer', { customer, state: t(`status.${request.status}`), when: formatDateTime(answer.at, { locale }), name: answer.typedName })}
          </p>
        )}
        <p className="fw-cov-text">{t('reverse.body', { customer })}</p>
        <p className="fw-cov-text">{t(reverseWhatKey(request), { customer })}</p>
        <Field label={t('reverse.reason')} hint={t('reverse.reasonHint', { customer, max: OVERRIDE_LIMITS.reason })} required error={dialog.fields.reason ? t(dialog.fields.reason.key) : undefined}>
          <Textarea value={dialog.reason} rows={3} honourRows limit={OVERRIDE_LIMITS.reason} onChange={(event) => onReason(event.target.value)} />
        </Field>
        <p className="fw-cov-hint">{t('decide.stepUp')}</p>
        <p className="fw-cov-hint">{t('decide.secondPerson')}</p>
      </div>
    </Modal>
  )
}
