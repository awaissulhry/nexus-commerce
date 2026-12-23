import { questionIn } from '@nexus/factory-domain/approvals-out/own-questions'
import { isAnswered, KIND_RULES, type ApprovalKind, type ApprovalLocale, type ApprovalStatus } from '@nexus/factory-domain/approvals-out/kinds'
import { COUNTER_OFFER_RECORD } from '@nexus/factory-domain/approvals-out/kinds' // F-PR-16
import { isOrderDesign, REVERSE_EFFECT_WORDS } from '@nexus/factory-domain/production-brand/override'
import { answeredWords, answerHeld, decidedForPartyPageWords, DESIGN_CHANGED_WORDS, priceFactsPart, decidedForPartyWords, decidedWords, reversedWords, withReversalWords } from '@nexus/factory-domain/approvals-out/rules'
import { BUSINESS_TIME_ZONE, toUtcIso } from '@nexus/factory-domain/core/time'
import type { CommandCaller } from '../../core/command'
import { sameWords, type ApprovalContent, type Fact } from './adapter'
import { openAboutBefore } from './picture-before'
import { adapterOf } from './records'
import { filesOf, refOf, type PartnerRow } from './store'
import { partnerRecordWords, partnerRefsOf } from '../portal/tasks/partner-label' // F-PR-16, fix-pr-10

/**
 * Why the record itself takes no answer now: it moved on (its adapter's rule), or its design is another one since the question. ONE rule for the page, the
 * list, the chat, the link and the answer. Read as the tenant's system.
 */
export async function recordHeldOf(client: Parameters<typeof openAboutBefore>[0], row: Parameters<typeof refOf>[0], locale: ApprovalLocale): Promise<{ readonly words: string | null; readonly changed: boolean }> {
  const adapter = adapterOf(row.kind as ApprovalKind, row.recordType)
  const words = adapter?.answerHeld ? await adapter.answerHeld(client, refOf(row), locale) : null
  if (words !== null) return { words, changed: false }
  const changed = (await openAboutBefore(client, [row])).size > 0
  return { words: changed ? DESIGN_CHANGED_WORDS[locale] : null, changed }
}

/** The same for the office's own door ("the customer said yes"): what the office does about it, under a code of its own, so that the page says it in the reader's language. */
export async function officeHeldOf(client: Parameters<typeof openAboutBefore>[0], row: Parameters<typeof refOf>[0]): Promise<{ readonly code: 'DESIGN_CHANGED' | 'HELD'; readonly message: string } | null> {
  const { words, changed } = await recordHeldOf(client, row, 'en')
  if (changed) return { code: 'DESIGN_CHANGED', message: 'The design was changed since this question. Ask the customer again.' }
  return words ? { code: 'HELD', message: words } : null
}

/**
 * What a partner reads of one request (B-W2b-184; design links.approve: what we ask, the kind's own panel — revised order
 * old → new, design proof, concession, sample/colour/leather/artwork —, your decision, decided), the same for the APPROVAL
 * link and the portal. The request itself is read in the session's own scope (the partner role reads its party's requests);
 * the record's content, the request's files and the sender's name in the tenant's system scope after that (the partner role
 * reads neither an amendment nor an NCR): only what the adapter chose to show, never a cost, a margin or an office person.
 * Prices only on a revised order (the contract's price grain: the link's, or the portal person's) — owr-s3-asks: its facts that say
 * an amount too (`priceFacts`), and the order by the customer's own name ("Your order 12"), never the office's number.
 *
 * B-PR-30a/30b: a request we decided FOR the party reads "Decided by us for you: <why>" (`decided`, `decidedForYou`), signed with
 * our company's name — never who of us (the typed name of the office person stays the office's); an answer we put back reads
 * "Put back by us: <why>" after it (`reversed`), the answer itself kept as it was.
 */

export async function partnerPage(system: CommandCaller, row: PartnerRow, locale: ApprovalLocale, now: Date) {
  const kind = row.kind as ApprovalKind
  const status = row.status as ApprovalStatus
  const adapter = adapterOf(kind, row.recordType)
  const ref = refOf(row)
  const facts = await system.withClient(async (client) => {
    const record = adapter ? await adapter.read(client, row.recordId, kind, { partyId: row.partyId, now }) : null
    const content: ApprovalContent = adapter ? await adapter.content(client, ref, locale) : { facts: [], revisedOrder: null }
    const company = await client.company.findUnique({ where: { id: row.companyId }, select: { legalName: true, tradeName: true, timezone: true } })
    const files = await filesOf(client, row.id)
    const { words: recordHeld, changed } = status === 'OPEN' ? await recordHeldOf(client, row, locale) : { words: null, changed: false }
    // ---- F-PR-16 (B-TH-303's rule, the same as the party's tasks: platform/portal/tasks/partner-label.ts): the party reads its own
    // order and quote numbers ("#12 · revision 2"), never the office's shared series — in the record's words, the facts, the revised
    // order and why it is held. Only this request's party's rows are read. The office's reads (office.ts) keep the office's numbers.
    const refs = await partnerRefsOf(client, row.partyId, [{ type: row.recordType, id: row.recordId }], row.recordType === COUNTER_OFFER_RECORD ? [row.recordId] : [])
    const label = record?.label ?? sameWords('')
    // owr-s3-asks (wall fix): the request's own order by the customer's name of it, in the page's language.
    const yours = refs.partsOf(row.recordType, row.recordId)?.yours ?? null
    const factOf = (fact: Fact) => {
      const value = refs.own(fact.value)
      return { label: fact.label, value: yours && (fact.ownOrder || value === `#${yours.seq}`) ? yours.words[locale] : value }
    }
    return {
      label: partnerRecordWords(refs, { type: row.recordType, id: row.recordId }, label), // fix-pr-10: a concession without our NCR number
      content: { facts: content.facts.map(factOf), priceFacts: (content.priceFacts ?? []).map(factOf), revisedOrder: content.revisedOrder ? { ...content.revisedOrder, orderNumber: refs.own(content.revisedOrder.orderNumber) } : null },
      company,
      files,
      recordHeld: recordHeld === null ? null : refs.own(recordHeld),
      changed,
      // gh-s1-walk2-order (E16, S5's walk 2): the question too — "…the design of order SO-2026-0001" read "#16" everywhere else.
      question: refs.own(questionIn(row.question, locale)), // the app's own question, and a design's in both languages: the reader's own
    }
    // ---- end F-PR-16
  })
  const held = answerHeld({ status, dueAt: row.dueAt, answeredAt: row.answeredAt, withdrawnAt: row.withdrawnAt }, locale) ?? facts.recordHeld
  const order = facts.content.revisedOrder
  // B-PR-30a/30b: our decision for the party, and a reversal, in the party's words (never who of us).
  const forParty = row.decidedForPartyReason
  const companyName = facts.company?.tradeName ?? facts.company?.legalName ?? ''
  const decidedText = isAnswered(status) ? (forParty !== null ? decidedForPartyPageWords(kind, status, forParty, locale) : decidedWords(kind, status, row.typedName, row.answeredAt, locale, facts.company?.timezone ?? BUSINESS_TIME_ZONE)) : null
  return {
    request: {
      id: row.id,
      kind,
      // B-W2b-F16: the record's label in both languages; `label` (English) stays while B-W2b-187's pop-up reads it.
      words: facts.label,
      label: facts.label.en,
      question: facts.question, // gh-s1-walk2-order (E16)
      from: { companyName },
      dueAt: toUtcIso(row.dueAt),
      status,
      decided: decidedText === null ? null : row.reversedAt && row.reverseReason ? putBackWords(decidedText, kind, status, row, locale) : decidedText,
      answer: row.answeredAt ? { at: toUtcIso(row.answeredAt), typedName: forParty !== null ? companyName : (row.typedName ?? ''), words: row.answer, markupFileId: row.markupFileId } : null,
      decidedForYou: forParty !== null && isAnswered(status) ? decidedForPartyWords(forParty, locale) : null,
      reversed: row.reversedAt && row.reverseReason ? { at: toUtcIso(row.reversedAt), words: reversedWords(row.reverseReason, locale) } : null,
      version: row.version,
    },
    content: {
      facts: facts.content.facts.map((fact) => ({ ...fact })),
      ...priceFactsPart(facts.content.priceFacts.map((fact) => ({ ...fact }))), // owr-s3-asks; only a record that says an amount has the key
      revisedOrder: order
        ? {
            orderNumber: order.orderNumber,
            revision: order.revision,
            reason: order.reason,
            currency: order.currency,
            vatLater: order.vatLater,
            lines: order.diff.lines.map((line) => ({
              change: line.change,
              lineId: line.lineId,
              seq: line.seq,
              style: order.styles[line.styleId] ?? { code: '', name: '' },
              colour: order.colourways[line.colourwayId] ?? { code: '', name: '' },
              piecesBefore: line.piecesBefore,
              piecesAfter: line.piecesAfter,
              sizes: line.sizes.map((size) => ({ ...size })),
              priceChanged: line.priceChanged,
            })),
            header: order.diff.header.map((entry) => ({ ...entry })),
            prices: order.diff.prices,
            netAmountBefore: order.diff.netAmountBefore,
            netAmountAfter: order.diff.netAmountAfter,
            grossAmountBefore: order.diff.grossAmountBefore,
            grossAmountAfter: order.diff.grossAmountAfter,
          }
        : null,
    },
    files: facts.files.map((file) => ({ id: file.id, originalName: file.originalName, contentType: file.contentType, sizeBytes: file.sizeBytes })),
    /** What the person may answer now; `held` says why not (answered, withdrawn, expired before, the record moved on; past the due day it still answers, late). */
    may: { answer: held === null, withChanges: held === null && KIND_RULES[kind].withChanges, held },
    /** The order has another design since it was asked: nobody answers this one, a new question comes. */
    changed: facts.changed,
    locale,
  }
}

/** An answer we put back, as the party reads it: what was signed, why it was put back, and of an order's design that it is asked again; never "We go ahead". */
function putBackWords(decided: string, kind: ApprovalKind, status: ApprovalStatus, row: { readonly recordType: string; readonly reverseReason: string | null }, locale: 'it' | 'en'): string {
  const why = withReversalWords(answeredWords(decided, kind, status, locale), row.reverseReason, locale)
  return isOrderDesign(kind, row.recordType) ? `${/[.!?…]$/u.test(why) ? why : `${why}.`} ${REVERSE_EFFECT_WORDS.DESIGN_ASK_AGAIN[locale]}` : why
}
