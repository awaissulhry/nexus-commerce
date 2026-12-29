'use client'

import { CheckCircle2, Globe, XCircle } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Checkbox } from '@nexus/ui/primitives'
import { DateField, Modal } from '../../../../../lib/i18n/ds-parts'
import { INTL_LOCALE } from '../../../../../lib/i18n/locales'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { Composer } from '../../../../../lib/record-thread/composer/view/Composer'
import { WithMessages } from '../../../../../record-panels/i18n'
import { NAMESPACE as SHEET, type Phrase } from '../sheet/model'
import { languageInSentence, replyComposerContext, replyReceipt, replySendHeld, sentOf, targetLabel, toSend, type ReplyManyActions, type ReplyManyModel } from '../reply-many'
import { previewLabel } from '../reply-many' // B-SA-070b
import { replyKey } from '../reply-many' // F-CQ-304: the records' own words
// ---- F-CW-203: the to-do tick ("Ask <customer> about N…") ----
import { addDays } from '../../../../admin/users/partners/model'
import { companyToday } from '../../model'
import { todoHeld, todoLeft } from '../reply-many'
import './reply-todo.css'
// ---- end F-CW-203
import '../sheet/sheet.css'

/**
 * F-SA-282 (sales page plan N5, picks P10, R7; 11-customer-page §3.8; rule 7 / T11): Reply to <customer> on N… — a centred DS Modal
 * (a full-screen sheet on a phone) opened from the Orders sheet's bar on the ticked orders of ONE customer. It names who reads it and
 * in which language ("Brand Alpha reads Italian"), the orders it goes to ("Brand Alpha will read this on 6 orders: SO-0142 (PO 4711),
 * …"), that each order's conversation gets its own message, and that files go in each order's own conversation; then the thread's
 * composer in N mode (the portal only, no clip: rule 24, the same box). Send is held in words while the customer has no portal yet,
 * and when the API's check says the text names another customer of ours (the composer's own tick, F-SA-282a). After Send: one line
 * per order — posted, or not with why — and Try again for the orders a fault stopped. Draws its model; the hook sends.
 */
export function ReplyManyDialog(props: { model: ReplyManyModel; actions?: ReplyManyActions }) {
  return (
    // F-CP-162: 'record-thread-send' — the composer's price warning and its "Send anyway" (F-CP-147's words).
    <WithMessages namespaces={[SHEET, 'record-thread-composer', 'record-thread-send']}>
      <Dialog {...props} />
    </WithMessages>
  )
}

function Dialog({ model, actions }: { model: ReplyManyModel; actions?: ReplyManyActions }) {
  const s = useT(SHEET)
  const receipt = replyReceipt(model.targets, model.results)
  return (
    <Modal
      open
      size="md"
      onClose={() => actions?.onClose?.()}
      // F-CQ-304: the records' own words ("Ask … about 3 quotes", "Reply to … on 2 requests"); orders keep theirs.
      title={s(replyKey(model.recordType, model.asked ? 'askTitle' : 'title'), { customer: model.customer.name, count: model.targets.length }) /* F-CW-203: opened from Ask ▾ */}
      footer={
        model.done ? (
          <>
            <span className="grow" />
            {receipt.failed > 0 && (
              <Button size="sm" onClick={() => actions?.onSend?.()}>
                {s('reply.retry', { count: receipt.failed })}
              </Button>
            )}
            <Button size="sm" variant="primary" onClick={() => actions?.onClose?.()}>
              {s('reply.close')}
            </Button>
          </>
        ) : (
          <>
            <span className="grow" />
            <Button size="sm" heldReason={model.sending ? s('reply.sending') : null} onClick={() => actions?.onClose?.()}>
              {s('reply.cancel')}
            </Button>
          </>
        )
      }
    >
      <ReplyManyBody model={model} actions={actions} />
    </Modal>
  )
}

/** The window's content (also drawn on its own by the tests and the design cases: the DS Modal draws nothing before hydration). */
export function ReplyManyBody({ model, actions }: { model: ReplyManyModel; actions?: ReplyManyActions }) {
  const s = useT(SHEET)
  const locale = useLocale()
  const say = (phrase: Phrase) => s(phrase.key, phrase.params)
  const customer = model.customer.name

  if (model.done) {
    const receipt = replyReceipt(model.targets, model.results)
    return (
      <div className="fw-srm">
        <Banner tone={receipt.sent > 0 ? 'success' : 'warning'} title={receipt.sent > 0 ? s(replyKey(model.recordType, 'result.title') /* F-CQ-304 */, { count: receipt.sent, customer }) : s('reply.result.none')} />
        <ul className="fw-srm-results" aria-label={s(replyKey(model.recordType, 'result.label') /* F-CQ-304 */)}>
          {receipt.lines.map((line) => (
            <li key={line.id} className="fw-srm-result">
              {line.result?.state === 'sent' ? <CheckCircle2 size={14} aria-hidden /> : <XCircle size={14} aria-hidden />}
              <span>
                {/* F-CW-303: the order's name is a button that shows that order's thread (the window stays open). */}
                {actions?.onOrder ? (
                  <Button size="sm" variant="link" title={s('receipt.showThread', { number: line.label })} onClick={() => actions.onOrder?.(line.id)}>
                    {line.label}
                  </Button>
                ) : (
                  <b>{line.label}</b>
                )}{' '}
                · {line.result?.state === 'sent' ? s('reply.result.sent') : s('reply.result.notSent', { why: say(line.result?.why ?? { key: 'reply.why.failed' }) })}
                {/* F-CW-203: what became of the customer's to-do, on the order's own line (never an amount, never a name). */}
                {line.result?.state === 'sent' && line.result.todo && (
                  <>
                    {' · '}
                    {line.result.todo.state === 'made' ? s('reply.result.todoMade') : s('reply.result.todoNot', { why: say(line.result.todo.why) })}
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      </div>
    )
  }

  const pending = toSend(model.targets, model.results)
  const sent = sentOf(model.targets, model.results)
  // F-CW-203: a to-do a fault stopped is still left to do; the tick's day may hold Send.
  const today = model.today ?? companyToday()
  const held = replySendHeld(model.portal, customer, pending.length + todoLeft(model.targets, model.results).length) ?? todoHeld(model.todo, today)
  // cq fx3 W2-2: no portal yet on quotes and requests — no box (nothing can be posted here), so no to-do tick that follows a post either.
  // cw fx6 (re-walk item 7): on ORDERS too — the window showed its message box with Send held under a banner that says to write by
  // e-mail (a mixed message). The reason only, in the orders' own words ('reply.portalOff'); no box, no to-do tick.
  const box = model.portal !== 'off'
  const todo = box ? (model.todo ?? null) : null
  // cw fx7 (third look, item 3): on ORDERS with no portal nothing can be posted — the lines that say who reads it, on which orders
  // and how ("… reads Italian", "… will read this on 1 order", "Each order's conversation gets its own message") are not drawn
  // either: the reason alone. (Quotes and requests keep their lines: the other lane's own block.)
  const lines = box || (!!model.recordType && model.recordType !== 'SalesOrder')
  const language = model.language ? languageInSentence(model.language, locale) : null
  return (
    <div className="fw-srm">
      {/* cq fx3 W2-2: in the records' own words (orders keep 'reply.portalOff'). */}
      {model.portal === 'off' && <Banner tone="warning" title={s(replyKey(model.recordType, 'portalOff'), { customer })} />}
      {/* The customer's language: only when the reader may read the customer (never guessed); the composer says it is their portal. */}
      {lines && language && (
        <p className="fw-srm-who">
          <Globe size={13} aria-hidden />
          <span>{s('reply.reads', { customer, language })}</span>
        </p>
      )}
      {/* F-CQ-304: each line in the records' own words (a quote, a request); orders keep theirs. */}
      {lines && sent.length > 0 && <p className="fw-srm-hint">{s(replyKey(model.recordType, 'already'), { count: sent.length, orders: sent.map(targetLabel).join(', ') })}</p>}
      {/* cq fx5 W3-2: with no portal a quote's or request's window opens on its reason and the records to write about by e-mail — never
          "<customer> will read this on N…" (nothing is posted), never an empty window. (Orders: the reason alone, cw fx7 above.) */}
      {lines && (
      <div className="fw-srm-orders">
        {box && <p className="fw-srm-heading">{s(replyKey(model.recordType, 'preview'), { customer, count: pending.length })}</p>}
        <p className="fw-srm-list">{pending.map((target) => previewLabel(target, s) /* B-SA-070b */).join(', ')}</p>
        {box && <p className="fw-srm-hint">{s(replyKey(model.recordType, 'each'))}</p>}
      </div>
      )}
      {/* F-CW-203: ONE tick — a to-do "Answer our message" in the customer's list, one per order, after its message is posted. Drawn
          only for a reader who may make a customer's to-dos; ON when the window opens from Ask ▾, OFF from Reply to N. */}
      {todo && (
        <div className="fw-srm-todo">
          <div className="fw-srm-todo-row">
            <Checkbox checked={todo.on} disabled={model.sending} onChange={(event) => actions?.onTodo?.({ ...todo, on: event.target.checked })} label={s('reply.todo.tick')} />
            <DateField value={todo.due} onChange={(due) => actions?.onTodo?.({ ...todo, due })} locale={INTL_LOCALE[locale]} min={addDays(today, 1)} clearable clearLabel={s('reply.todo.noDate')} ariaLabel={s('reply.todo.date')} disabled={!todo.on || model.sending} />
          </div>
          <p className="fw-srm-hint">{s(replyKey(model.recordType, 'todo.hint') /* F-CQ-304 */, { customer })}</p>
        </div>
      )}
      {/* cq fx3 W2-2: no portal yet — on quotes and requests no box that says "they read it in their portal" (the banner says to write by
          e-mail in each record's own conversation; nothing can be posted here). cw fx6: orders too. */}
      {box && (
      <Composer
        context={replyComposerContext(customer)}
        draft={model.draft}
        notes={model.notes}
        sending={model.sending}
        extraHeld={held ? say(held) : null}
        lines={<p className="fw-srm-hint">{s(replyKey(model.recordType, 'noFiles') /* cq fx3 W2-2 */)}</p>}
        hint={model.progress ? <span className="fw-srm-hint">{s('reply.progress', { done: model.progress.done, count: model.progress.count })}</span> : undefined}
        onDraft={(draft, notes) => actions?.onDraft?.(draft, notes)}
        onSend={() => actions?.onSend?.()}
      />
      )}
    </div>
  )
}
