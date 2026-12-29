'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { sectionMarkOf } from '../../marks' // owb-of-lm2: the design's section marks
import Link from 'next/link'
import { FileCheck2, Send } from 'lucide-react'
import { Button, Tag } from '@nexus/ui/primitives'
import { Banner } from '@nexus/ui/components' // owr-s2-16b: the design door's refusal
import { formatDate, formatDateTime, formatDayTime } from '../../../../../../lib/i18n/format'
import type { ReadOrderLog } from '../../../../../../lib/change-log/api' // owr-b-77 (F17 W13)
import { actionKeyOf } from '../../../../../../lib/change-log/model' // owr-b-77 (F17 W13)
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import type { Order } from '../../../api'
import { customerNameOf } from '../../../../../../lib/order-cells/customer-name' // owr-s2-37a: the customer's short name (the design's custOf(o).name; the ONE rule)
import { ConfirmationCard } from '../../../confirmation/view/ConfirmationCard'
import type { OrderRecordActions, OrderRecordModel } from '../../record-model'
import { revisionToAskOf } from '../../revised-order-ask'
import { PartFailed, PartReading, Section } from '../../../../../../lib/record-sections/Kit' // F-OC-101 (L6): the Production kit, in place
import { acceptedChangeOf, AGREEMENT_TONE, agreementOf, SIGNED_TONE, signedCheckOf, type AgreementState } from '../agreement'
import './changes.css'
import { ProofAskDoor } from '../../proof/view/ProofAskDoor' // owr-s3-asks
import { SendDesignDoor } from '../../view/overview/FlowParts' // owb-of7 step 2; owr-s2-16b: its bare button in the head
import { askAcceptanceDoorOf } from '../ask-acceptance' // owr-s2-9w G2: Ask <customer> to accept
import { useFlowWords } from '../../flow-words' // owr-s2-9w G2
import { LinkOnce } from '../../../../../../lib/link-once/LinkOnce' // gh-s1-ask-links
import { DesignYes } from '../../view/DesignAnswerDoor'

/**
 * F-OC-203 (order CHANGES tab, 10-design §6; 18-lead-settles L5, L9, L10) — section 4, Customer's agreement (#confirmation: the band's,
 * the list's and the document links land here): ONE tag and ONE sentence — how the customer said yes and whether our confirmation
 * prints the order as it is now — then two halves, side by side when the section has the room:
 *
 *   Their yes          the quote version they accepted, who, when, how, whether their e-mail was checked, the signed PDF's check in
 *                      true words (B-OC-015: "differs" never stands for "missing"), no right of withdrawal; or the portal order it was
 *                      placed as (B-OC-016); the latest revision's yes, and "Ask {customer}…" when it was never asked or expired (L5)
 *   Our confirmation   ConfirmationCard: Open · Send version N… · ⋯, hidden with one line of words without the price grain (L10), in
 *                      the order's language (L9)
 *
 * Money only with the price grain (the reads drop it); the customer's yes rows name no amount. Fetches nothing.
 * owr-s2-9w G2 (walks 44, 50; prototype rec.js:592): the head's button "Ask <customer> to accept" after a change saved WITHOUT the tick
 * (../ask-acceptance.ts: the server's `askAcceptance`; held with its words when the customer has no buyer to e-mail). A press asks at once.
 */
export function AgreementSection({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const f = useFlowWords() // owr-s2-9w G2
  const locale = useLocale()
  const title = t('changesTab.agreement.title')
  const customer = (order.party ? customerNameOf(order.party) : '')
  const changes = model.depth?.changes?.value ?? null
  const state = agreementOf({ status: order.status, changes, confirmation: model.depth?.confirmation?.value ?? null })
  // owr-s2-9w G2: "Ask <customer> to accept" — only when it applies (the server's `may`), held with its words when held.
  const door = askAcceptanceDoorOf({ state: model.askAcceptance, agreement: state.kind, manage: model.can.manage })
  const held = door?.kind === 'held' ? (typeof door.words === 'string' ? door.words : f(door.words.key, door.words.params)) : model.busy ? t('held.busy') : null
  const buttons = door
    ? [
        <Button key="ask-accept" size="sm" variant="secondary" heldReason={held} onClick={() => actions?.onAskAcceptance?.()}>
          <Send size={14} aria-hidden /> {f('owr.accept.ask', { customer })}
        </Button>,
      ]
    : undefined
  const sentence = (s: AgreementState): string | null => {
    switch (s.kind) {
      case 'unknown':
        return null
      case 'saidNo':
        return s.at ? t('changesTab.agreement.answer.saidNo', { customer, revision: s.revision, date: formatDate(s.at, { locale }) }) : t('changesTab.agreement.answer.saidNoNoDate', { customer, revision: s.revision })
      case 'waiting':
        return t('changesTab.agreement.answer.waiting', { customer, revision: s.revision, date: formatDate(s.since, { locale }) })
      case 'notAsked':
        return t(s.expired ? 'changesTab.agreement.answer.expired' : 'changesTab.agreement.answer.notAsked', { customer, revision: s.revision })
      case 'sendNew':
        return t('changesTab.agreement.answer.sendNew', { version: s.version })
      case 'agreed':
        return t('changesTab.agreement.answer.agreed', { version: s.version, date: formatDate(s.at, { locale }) })
      case 'notSent':
        // fx8 (N1, L10): a reader without the price grain can neither make nor send it — said so, never told to.
        return t(model.can.price ? 'changesTab.agreement.answer.notSent' : 'changesTab.agreement.answer.notSentNoPrice')
      default:
        return t(`changesTab.agreement.answer.${s.kind}`)
    }
  }
  const said = sentence(state)
  const answer =
    state.kind === 'unknown' ? null : (
      <>
        <Tag tone={AGREEMENT_TONE[state.kind]}>{t(`changesTab.agreement.tag.${state.kind}`)}</Tag> {said}
        {state.kind === 'saidNo' || state.kind === 'waiting' ? (
          <>
            {' '}
            <a className="fw-pt-link" href="#waiting">
              {t('changesTab.agreement.toWaiting')}
            </a>
          </>
        ) : null}
      </>
    )
  const info = (
    <>
      <p>{t('changesTab.agreement.info')}</p>
    </>
  )
  if (model.flow) return <DesignAgreement order={order} model={model} actions={actions} state={state} title={title} info={info} askButton={buttons?.[0] ?? null} answer={answer} />
  return (
    <Section id="confirmation" {...sectionMarkOf(model.flow, 'confirmation')} title={title} answer={answer} info={info} buttons={buttons}>
      <div className="fw-oc-ag">
        <TheirYes order={order} model={model} actions={actions} />
        <ConfirmationCard order={order} model={model.depth} actions={actions?.depth} prefix={model.prefix} />
      </div>
    </Section>
  )
}

// ---- Their yes: how the customer said yes, and the latest revision's ---------------------------------------------------------------
function TheirYes({ order, model, actions }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions }) {
  const t = useT('orders')
  const locale = useLocale()
  const customer = (order.party ? customerNameOf(order.party) : '')
  const quote = order.chain.quote
  const versions = model.versions ?? null
  const version = quote && versions?.value ? (versions.value.versions.find((entry) => entry.id === quote.versionId) ?? null) : null
  const acceptance = version?.acceptance ?? null
  const portal = order.chain.portalOrder ?? null
  const changes = model.depth?.changes?.value ?? null
  const state = agreementOf({ status: order.status, changes, confirmation: model.depth?.confirmation?.value ?? null })
  // L5: "Ask {customer}…" on the latest revision that waits and was never asked (or whose ask expired) — who may ask the customer.
  const toAsk = state.kind === 'notAsked' && model.can.manage && model.can.askCustomer ? revisionToAskOf(changes) : null
  let body: ReactNode
  if (!quote) {
    // An order without a quote: the portal order it was placed as (B-OC-016), a request it was made from, or typed by the office.
    body = <p className="fw-pt-quiet">{portal ? t(portal.sentBy ? 'changesTab.agreement.portalBy' : 'changesTab.agreement.portal', { number: portal.number ?? '', name: portal.sentBy ?? '', date: portal.sentAt ? formatDate(portal.sentAt, { locale }) : '' }) : model.madeFrom ? t('docs.fromRequest.title', { number: model.madeFrom.number }) : t('docs.noQuote.title')}</p>
  } else if (!versions) {
    body = <p className="fw-pt-quiet">{t('docs.noQuoteRight', { number: quote.number, revision: quote.revision })}</p>
  } else if (versions.value === null) {
    body = versions.problem ? <PartFailed part={t('docs.acceptedTitle')} problem={versions.problem} onRetry={() => actions?.onRetryPart?.('versions')} /> : <PartReading rows={2} />
  } else if (!acceptance) {
    body = <p className="fw-pt-quiet">{t('docs.noEvidence', { number: quote.number, revision: quote.revision })}</p>
  } else {
    const check = signedCheckOf(acceptance)
    body = (
      <div className="fw-oc-ag-txt">
        <strong>{t('changesTab.agreement.accepted', { quote: version?.documentNumber ?? t('docs.versionValue', { number: quote.number, revision: quote.revision }) })}</strong>
        <span className="fw-pt-sub">
          {[acceptance.signerName, formatDateTime(acceptance.acceptedAt, { locale }), t(`docs.channelValue.${acceptance.channel}`), acceptance.emailCheck === 'MATCHED' ? t('changesTab.agreement.emailChecked') : null, acceptance.termsVersion ? `${t('docs.terms')} ${acceptance.termsVersion}` : null].filter(Boolean).join(' · ')}
        </span>
        <span className="fw-pt-inline">
          <Tag tone={SIGNED_TONE[check]}>{t(`changesTab.agreement.signed.${check}`)}</Tag>
        </span>
        {acceptance.noWithdrawalAccepted && <span className="fw-pt-sub">{t('changesTab.agreement.noWithdrawal')}</span>}
        {/* fx6 (walk 12, L10): the signed PDF shows prices — said to a reader without them. */}
        {!model.can.price && <span className="fw-pt-sub">{t('changesTab.agreement.signedPriced')}</span>}
      </div>
    )
  }
  // The latest revision's yes, in words (no amount): asked and waiting, said no, never asked.
  const revisionLine =
    state.kind === 'waiting'
      ? t('changesTab.agreement.revision.waiting', { revision: state.revision, date: formatDate(state.since, { locale }) })
      : state.kind === 'saidNo'
        ? t('changesTab.agreement.revision.saidNo', { revision: state.revision })
        : state.kind === 'notAsked'
          ? t(state.expired ? 'changesTab.agreement.revision.expired' : 'changesTab.agreement.revision.notAsked', { revision: state.revision })
          : null
  return (
    <div className="fw-pt-blk fw-oc-ag-half">
      {/* F-OC-204: the heading holds words only; the quote's door sits beside it (never inside an h3). */}
      <div className="fw-oc-ag-row">
        <h3 className="fw-pt-h3">
          <FileCheck2 size={15} aria-hidden /> {t('changesTab.agreement.theirs')}
        </h3>
        {quote && model.can.viewQuotes && (
          <Button size="sm" variant="quiet" asChild>
            <Link href={`${model.prefix}/sales/quotes/${quote.id}?tab=approval`}>{/* TH-6 part B: the quote's Documents live in Approval & sending (B-TH-257) */}{t('changesTab.agreement.quote', { number: quote.number })}</Link>
          </Button>
        )}
      </div>
      {body}
      {revisionLine && (
        <div className="fw-oc-ag-row">
          <span className="fw-pt-sub">{revisionLine}</span>
          {toAsk && (
            <Button size="sm" variant="primary" heldReason={model.depth?.busy ? t('held.busy') : null} onClick={() => actions?.depth?.onDialog?.({ kind: 'askRevision', amendmentId: toAsk.amendmentId, revision: toAsk.revision })}>
              {t('changesTab.agreement.ask', { customer })}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

// ---- owr-s2-16b (look round 2 M-48 "Customer's agreement"; prototype rec.js:578-585 agreementOf, :592 the card) ----------------------
/**
 * The design face: ONE chip and ONE sentence ("Agreed · The customer and you agree on this order." · "Waits for the customer to accept ·
 * You changed the order. The customer is asked to accept it." · "Not confirmed yet · You did not confirm the order yet."; a design that
 * waits: "The design waits for approval · … The design still waits for the customer's approval."), the head's doors (Ask <customer> to
 * accept · Send the design for approval), then THEIR ORDER | OUR CONFIRMATION side by side. Kept under them (working doors, never lost):
 * the confirmation's own card (Open · Send version N… · ⋯: the legal paper) and, while a revision's yes was never asked, its Ask door.
 * The states the design has no words for (said no, never asked, cancelled) keep today's chip and sentence.
 */
function DesignAgreement({ order, model, actions, state, title, info, askButton, answer }: { order: Order; model: OrderRecordModel; actions?: OrderRecordActions; state: AgreementState; title: string; info: ReactNode; askButton: ReactNode; answer: ReactNode }) {
  const t = useT('orders')
  const f = useFlowWords()
  const locale = useLocale()
  const accepted = acceptedChangeOf(model.depth?.changes?.value ?? null) // owr-s4-f9 (row 31): the customer's yes to the changed order
  const flow = model.flow!
  const designWaits = flow.design.state === 'WAITS'
  // Each with its own way back; a proof on paper is their own word and has none.
  const designYeses = [...(flow.design.answers ?? [])].sort((a, b) => (a.products?.[0]?.line ?? 0) - (b.products?.[0]?.line ?? 0))
  const { approved } = flow.design
  const ownWord = approved && !designYeses.some((yes) => yes.at === approved.at) ? approved : null
  const confirmed = order.status !== 'PENDING_APPROVAL' && order.status !== 'CANCELLED'
  const face: { tag: string; tone: 'success' | 'warning' | 'neutral' | 'info'; sentence: string } | null =
    state.kind === 'waiting'
      ? { tag: f('owr.agree.tag.waiting'), tone: 'warning', sentence: f('owr.agree.waiting') }
      : state.kind === 'afterApproval'
        ? { tag: f('owr.agree.tag.notConfirmed'), tone: 'neutral', sentence: f('owr.agree.notConfirmed') }
        : state.kind === 'agreed' || state.kind === 'sendNew' || state.kind === 'notSent'
          ? designWaits
            ? { tag: f('owr.agree.tag.design'), tone: 'info', sentence: `${f('owr.agree.agreed')} ${f('owr.agree.designWaits')}` }
            : flow.design.state === 'BACK'
              ? { tag: f('design.state.BACK'), tone: 'warning', sentence: `${f('owr.agree.agreed')} ${f('owr.agree.designBack')}` }
              : { tag: f('owr.agree.tag.agreed'), tone: 'success', sentence: f('owr.agree.agreed') }
          : null
  const said = face ? (
    <>
      <Tag tone={face.tone}>{face.tag}</Tag> {face.sentence}
    </>
  ) : (
    answer
  )
  // The head's doors: Ask <customer> to accept (G2) · Send the design for approval (the same door as Overview's).
  // gh-s1-desk (glitch hunt 12-07, E7; P rec.js:592): the send is drawn where the design is to ask — help, a change asked, none yet, or one
  // that waits (its "Do it anyway…" replaces it, owr-ov-a7) — never on an approved design (a press asked again with no word and the band
  // went back to "Waits") nor on a cancelled or closed order (the press met the server's raw "SO-… is cancelled.").
  const gone = order.status === 'CANCELLED' || order.status === 'CLOSED'
  const send = flow.design.may && !gone && flow.design.state !== 'APPROVED' ? <SendDesignDoor key="send-design" design={flow.design} onSend={actions?.flow?.onSendDesign} bare /> : null
  // owr-s3-asks (N14 item 7): the proof of a made-to-measure line, asked on the line.
  const proof = model.proofLines && model.proofLines.length > 0 ? <ProofAskDoor key="ask-proof" lines={model.proofLines} onAsk={actions?.onAskProof} /> : null
  const portal = order.chain.portalOrder ?? null
  const quote = order.chain.quote
  // The quote first: an order made of one was agreed by the customer's yes to it, also when they had sent an order before.
  const theirs = quote
    ? t('changesTab.agreement.accepted', { quote: t('docs.versionValue', { number: quote.number, revision: quote.revision }) })
    : portal
      ? portal.sentBy
        ? f('owr.agree.sentBy', { name: portal.sentBy, date: portal.sentAt ? formatDateTime(portal.sentAt, { locale }) : '' })
        : f('owr.agree.sent', { number: portal.number ?? '', date: portal.sentAt ? formatDateTime(portal.sentAt, { locale }) : '' })
      : model.madeFrom
        ? t('docs.fromRequest.title', { number: model.madeFrom.number })
        : t('docs.noQuote.title')
  const confirmation = model.depth?.confirmation?.value ?? null
  // owr-b-77 (F17 W13; P rec.js:583 — "Our confirmation: Sam Sales · 18/11 03:20"): who confirmed and when, from the order log's confirm
  // row; not found (an older order, a long log, a failed read): "Confirmed", as P without its history line.
  const confirmedBy = useConfirmedBy(flow.log, confirmed)
  const ours = !confirmed ? f('owr.agree.notYet') : confirmedBy ? `${confirmedBy.name} · ${formatDayTime(confirmedBy.at, { locale })}` : f('owr.agree.confirmed')
  // owr-b-77 (F17 W13): the confirmation's own card (the legal paper: Open · Send version N…) only when there is a version, or for who may
  // make one (the price grain) — never a "Not made yet" block for a reader who can do nothing with it (P has none).
  const paper = confirmation !== null && (confirmation.versions.length > 0 || model.can.price)
  return (
    <Section id="confirmation" {...sectionMarkOf(model.flow, 'confirmation')} title={title} answer={said} info={info} buttons={[askButton, send, proof].filter((door) => door !== null)}>
      {flow.design.problem ? <Banner tone="danger" title={f(flow.design.problem) /* gh-s1-words-2 (E8): always a key of ours */} /> : null}
      {flow.design.withOffice ? <Banner tone="success" title={f('design.withOffice')} /> : null}
      {/* gh-s1-ask-links (glitch hunt E1): the ask's link, once, when no e-mail carried it. */}
      {flow.design.linkOnce ? (
        <Banner tone="warning" title={f('design.linkOnce')}>
          <LinkOnce url={flow.design.linkOnce} />
        </Banner>
      ) : null}
      <dl className="fw-flow-kv">
        <div>
          <dt>{f('owr.agree.theirs')}</dt>
          <dd>{theirs}</dd>
        </div>
        {/* owr-s4-f9 (OFFICE-ORDERS row 31; design rec.js:583): their approval of the design and their yes to the changed order — who · when,
            each only when it happened. */}
        {ownWord ? (
          <div>
            <dt>{f('owr.agree.design')}</dt>
            {/* owr-buildc-ns3 (no-stops S3): their yes the office recorded for them names us, never as theirs. */}
            <dd>{ownWord.ours ? f('owr.agree.recordedBy', { name: ownWord.name, date: formatDayTime(ownWord.at, { locale }) }) : `${ownWord.name} · ${formatDayTime(ownWord.at, { locale })}`}</dd>
          </div>
        ) : null}
        {designYeses.map((yes) => (
          <div key={yes.requestId}>
            <dt>{f('owr.agree.design')}</dt>
            <dd>
              <DesignYes order={order} model={model} answer={yes} />
            </dd>
          </div>
        ))}
        {accepted ? (
          <div>
            <dt>{f('owr.agree.accepted')}</dt>
            <dd>{accepted.ours ? f('owr.agree.recordedBy', { name: accepted.name, date: formatDayTime(accepted.at, { locale }) }) : accepted.name ? `${accepted.name} · ${formatDayTime(accepted.at, { locale })}` : formatDayTime(accepted.at, { locale })}</dd>
          </div>
        ) : null}
        <div>
          <dt>{f('owr.agree.ours')}</dt>
          <dd>{ours}</dd>
        </div>
      </dl>
      <div className="fw-oc-ag">
        {state.kind === 'notAsked' ? <TheirYes order={order} model={model} actions={actions} /> : null}
        {paper ? <ConfirmationCard order={order} model={model.depth} actions={actions?.depth} prefix={model.prefix} /> : null}
      </div>
    </Section>
  )
}

/**
 * owr-b-77 (F17 W13; P rec.js:583 `conf`): the order log's row that confirmed the order (CONFIRMED: the office's confirm, a portal order
 * accepted, an approval's yes), newest first, at most 4 pages of the log; null when not found or the row names nobody.
 */
export async function confirmedByOf(read: ReadOrderLog, signal: AbortSignal): Promise<{ readonly name: string; readonly at: string } | null> {
  let cursor: string | null = null
  for (let page = 0; page < 4; page++) {
    const answer = await read(cursor, signal)
    const row = answer.rows.find((entry) => actionKeyOf(entry.action) === 'CONFIRMED')
    if (row) return row.who.name ? { name: row.who.name, at: row.at } : null
    if (!answer.nextCursor) return null
    cursor = answer.nextCursor
  }
  return null
}

/** owr-b-77 (F17 W13): confirmedByOf for a confirmed order; null while reading, not found or when the read failed. */
function useConfirmedBy(read: ReadOrderLog | null, confirmed: boolean): { readonly name: string; readonly at: string } | null {
  const [found, setFound] = useState<{ readonly name: string; readonly at: string } | null>(null)
  useEffect(() => {
    setFound(null)
    if (!read || !confirmed) return
    const abort = new AbortController()
    confirmedByOf(read, abort.signal)
      .then((value) => {
        if (!abort.signal.aborted) setFound(value)
      })
      .catch(() => undefined)
    return () => abort.abort()
  }, [read, confirmed])
  return found
}
