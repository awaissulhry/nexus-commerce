'use client'

/**
 * Purchase orders — one order over the list: Lines · Arrivals and costs · Messages and files · Changes · History, previous
 * and next, what is so now and why, six steps, and the ONE next step in the foot. A grey button says why it is grey.
 */
import { useCallback, useEffect, useState } from 'react'
import { Ban, Check, ClipboardCheck, Copy, Download, Mail, PackageCheck, Phone, Plus, Printer, RefreshCw, Send, Trash2, Wand2 } from 'lucide-react'
import { Banner, Field, Modal, useActionConfirm, useToast } from '@/design-system/components'
import { MilestoneTracker } from '@/design-system/components/MilestoneTracker'
import { NextStepHero } from '@/design-system/components/NextStepHero'
import { DetailModal, LiveNote } from '@/design-system/patterns'
import { Button, Input, Tag } from '@/design-system/primitives'
import { copyWords } from '@/app/messages/_lib/clipboard'
import { withLock } from '@/app/_shared/hidden/Hidden'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { useAuth } from '@/lib/auth/AuthProvider'
import { usePolledList } from '@/lib/sync/use-polled-list'
import { DayField } from '../_buying/DayField'
import { ORDERS_API, fileUrl, openFile, request, wordsOf } from '../_buying/api'
import { amount, HIDDEN_WHY, inEuroWords, madeWords, nextButton, plural, toEuro } from '../_buying/buyingWords'
import { StatePill } from '../_buying/cells'
import { FootActions } from '../_buying/FootActions'
import { dayIsOver } from '../_buying/orderModel'
import { noPriceWords, piecesOf, totalOf, unreadWords } from '../_buying/sizeModel'
import { leaveQuestion } from '../_buying/questions'
import type { MailResult, NextKind, OrderWindow } from '../_buying/types'
import { NO_CREATE, type OrderActions } from '../_buying/useOrderActions'
import { ChangesTab, HistoryTab } from './PoHistory'
import { CostsTab } from './PoCosts'
import { LinesTab } from './PoLines'
import { MessagesTab } from './PoMessages'
import type { PoTab } from './ordersParams'
import { changeBody, draftOf, heroOf, invoiceTag, stepsOf } from './poWindowModel'
import { useOrderEdit } from './useOrderEdit'
import s from '../_buying/buying.module.css'

const LINK_HIDDEN = 'The link shows every price. Only a person who may see what you pay can copy it.'
const ICONS: Record<NextKind, typeof Send> = { pick_supplier: Plus, add_price: Send, add_email: Mail, send: Send, send_again: RefreshCw, by_hand: Copy, message: Mail, accept_date: Check, change: Wand2, receive: PackageCheck, invoice: ClipboardCheck, check_invoice: ClipboardCheck, order_again: Plus, restore: RefreshCw }
const LIVE = ['po.updated', 'po.transitioned', 'po.received', 'po.deleted', 'inbound.received', 'inbound.updated'] as const

export function PoWindow({ id, ids, tab, narrow, actions, onTab, onGo, onClose, onChanged, onTrash }: {
  id: string; ids: string[]; tab: PoTab; narrow: boolean; actions: OrderActions; onTab: (t: PoTab) => void; onGo: (id: string) => void; onClose: () => void; onChanged: () => void
  onTrash: (order: OrderWindow) => void
}) {
  const { toast } = useToast()
  const { status, has } = useAuth()
  const mayWrite = status === 'authed' && has('po.create')
  const read = usePolledList<OrderWindow>({ url: `${ORDERS_API}/${encodeURIComponent(id)}/window`, intervalMs: 60_000, invalidationTypes: [...LIVE] })
  const w = read.data?.id === id ? read.data : null
  const refetch = read.refetch
  const reload = useCallback(() => { refetch(); onChanged() }, [refetch, onChanged])
  const edit = useOrderEdit(w, reload, (number) => toast(`The last change of ${number} was not saved. Open it and look.`, 'danger', { duration: 20_000 }))
  const [busy, setBusy] = useState<string | null>(null)
  const [ask, setAsk] = useState<'cancel' | 'heard' | null>(null)
  const { ask: confirm, element: confirmWindow } = useActionConfirm()

  /** What did not work stands in the foot, above the buttons, until the next press: a small message lay on them and went away. */
  const [said, setSaid] = useState<string | null>(null)
  useEffect(() => setSaid(null), [id])
  const run = async (name: string, work: () => Promise<void>) => { setBusy(name); setSaid(null); try { await work() } catch (e) { setSaid(wordsOf(e)) } finally { setBusy(null); reload() } }
  const mailWords = (mail: MailResult | null, done: string) => { if (!mail || mail.state === 'SENT') toast(`${done}${mail ? ` ${mail.to} was told.` : ''}`, 'success'); else toast(<span className={s.row}>{done} {mail.reasonWords ?? 'The mail did not go out.'} <Button size="sm" onClick={() => actions.copyLink(w!)}>Copy the link</Button></span>, 'warning', { duration: 15_000 }) }
  // A cancelled order has no link any more: the words that stand in the mail are copied instead.
  const cancelWords = (mail: MailResult | null, done: string) => {
    if (!mail || mail.state === 'SENT') { mailWords(mail, done); return }
    const text = [mail.fullText ?? mail.text, mail.link].filter(Boolean).join('\n')
    toast(<span className={s.row}>{done} {mail.reasonWords ?? 'The mail did not go out.'} Tell the supplier yourself. <Button size="sm" onClick={() => void copyWords(text).then((ok) => toast(ok ? 'Text copied' : text, ok ? 'success' : 'info'))}>Copy the text</Button></span>, 'warning', { duration: 20_000 })
  }
  /** Before the window goes: what a person typed is never thrown away without a word. */
  const leave = async (go: () => void) => {
    if (edit.wouldLose || (edit.unsaved && edit.state === 'failed')) {
      const yes = await confirm(leaveQuestion(w?.group === 'with-supplier' ? 'What you changed in this order is not saved, and the supplier does not know it. Press "Save and tell the supplier" to keep it.' : `${unreadWords(edit.now!.rows) ?? 'The last save did not work'}. Your last change is not saved.`))
      if (!yes) return
      edit.drop()
    // The answer first: a save that fails keeps the window open, with its words.
    } else if (edit.unsaved && !(await edit.save())) return
    setSaid(null); go()
  }
  const told = () => void run('told', async () => { await request('POST', `${ORDERS_API}/${id}/sent-by-hand`); toast(w!.mail.word === 'change_not_told' ? `${w!.number}: the change waits for their yes now.` : `${w!.number} stands as sent. You tell us when they answer, or they press Confirm on the link.`, 'success') })
  const tell = () => void run('tell', async () => {
    const { mail } = await request<{ mail: MailResult | null }>('POST', `${ORDERS_API}/${id}/change`, changeBody(w!, edit.start!, edit.now!, ''))
    edit.kept(); mailWords(mail, 'The change is saved.')
  })
  const next = async (step: NextKind) => {
    if (!w || !(await edit.save())) return
    setSaid(null)
    if (step === 'send') actions.sendNow([{ id: w.id, version: edit.versionNow() }], setSaid)
    else if (step === 'message') onTab('messages')
    else if (step === 'invoice' || step === 'check_invoice') onTab('costs')
    else actions.run(w, step, setSaid)
  }

  if (!w) {
    return <DetailModal open onClose={onClose} fixedHeight title="Purchase order" nav={{ ids, current: id, onGo, noun: 'purchase order' }} loading={!read.error} error={read.error ? <>{read.error}</> : undefined} onRetry={read.refetch} />
  }
  const now = edit.now!
  const rate = [{ currency: w.currency, perEuro: w.costs.rate.perEuro }]
  const total = edit.typed ? totalOf(now.rows) : w.totalCents
  const pieces = edit.typed ? piecesOf(now.rows) : w.pieces
  const hero = heroOf(w)
  const tag = invoiceTag(w)
  const editable = w.editable && mayWrite
  const Icon = ICONS[w.next]
  // In the tab with the prices the button is the one after it: grey, with what is missing.
  const nextStep: NextKind = w.next === 'add_price' && tab === 'lines' ? 'send' : w.next
  const step = nextStep !== w.next ? { label: 'Approve and send', main: true } : w.next === 'order_again' && w.group === 'received' ? { label: 'Order again', main: true } : nextButton(w)
  const draft = w.state === 'draft'
  const closed = w.group === 'received' || w.group === 'cancelled' || !!w.deleted
  const cancelHeld = !mayWrite ? NO_CREATE : w.state === 'partly_received' ? 'Goods arrived already. Close the rest in Inbound.' : w.state === 'on_the_way' ? 'The goods are on the way. Speak with the supplier, then close the delivery in Inbound.' : null
  const linkHeld = w.group === 'to-send' && w.state !== 'not_sent' ? 'Approve it first: the link shows the order to the supplier' : w.group === 'cancelled' ? 'This order is cancelled' : w.state === 'received' ? 'All is here: the link of this order has ended' : !mayWrite ? NO_CREATE : w.totalCents === undefined ? LINK_HIDDEN : null
  const unread = unreadWords(now.rows)
  const sendHeld = nextStep === 'send' ? unread ?? noPriceWords(now.rows) ?? dayIsOver(now.date) : null
  const tellHeld = unread ?? noPriceWords(now.rows) ?? (now.date !== draftOf(w).date ? dayIsOver(now.date) : null)
  const canHear = mayWrite && w.group === 'with-supplier' && w.state !== 'declined' && w.answer.word !== 'yes'
  // Goods can come before their day: the door to Inbound is there as soon as the supplier has the order.
  const hereNow = !w.deleted && w.next !== 'receive' && w.state !== 'declined' && (w.group === 'with-supplier' || w.group === 'on-the-way')
  const print = () => { const page = window.open(fileUrl(w.pdfHref), '_blank'); try { page?.addEventListener('load', () => page.print()) } catch { /* Another site's window: the person prints there. */ } }

  const main = edit.dirty && w.group === 'with-supplier' ? (
    <><Button touch={narrow} onClick={edit.undo}>Undo</Button><Button variant="primary" touch={narrow} heldReason={busy ? 'One moment' : tellHeld} onClick={tell}><Send size={14} aria-hidden /> <SteadyWords now={busy === 'tell' ? 'Saving…' : 'Save and tell the supplier'} all={['Save and tell the supplier', 'Saving…']} /></Button></>
  ) : (
    <>
      {edit.dirty && <Button touch={narrow} onClick={edit.undo}>Undo</Button>}
      {tab === 'costs' && w.next === 'check_invoice' ? (
        <Button variant="primary" touch={narrow} heldReason={busy ? 'One moment' : !mayWrite ? NO_CREATE : null} onClick={() => void run('right', async () => { await request('PUT', `${ORDERS_API}/${id}/invoice`, { right: true }); toast('The invoice is right. This order is finished.', 'success') })}><Check size={14} aria-hidden /> The invoice is right</Button>
      ) : !(tab === 'costs' && w.next === 'invoice') && !(tab === 'messages' && w.next === 'message') ? (
        <Button variant="primary" touch={narrow} heldReason={edit.state === 'saving' ? 'Saving…' : actions.held(w, nextStep) ?? sendHeld ?? (nextStep === 'by_hand' ? linkHeld : null)} onClick={() => void next(nextStep)}><Icon size={14} aria-hidden /> {step.label}</Button>
      ) : null}
    </>
  )
  return (
    <>
      <DetailModal
        open onClose={() => void leave(onClose)} fixedHeight
        title={<span className={s.windowTitle}>{w.number} · {w.supplier?.name ?? 'No supplier'}</span>}
        subtitle={`${madeWords(w.made)}. ${plural(pieces, 'piece')} to ${w.details.shipToAddress ? w.details.deliverTo?.city ?? 'another address' : w.warehouse?.city ?? w.warehouse?.name ?? 'no warehouse yet'}.`}
        meta={<><StatePill o={w} size="md" />{w.supplier?.country && <Tag>{w.supplier.country}</Tag>}<Tag>{w.currency}</Tag>{tag && <Tag tone={w.invoice!.state === 'matches' || w.invoice!.state === 'checked' ? 'success' : 'warning'}>{tag}</Tag>}</>}
        nav={{ ids, current: id, onGo: (to) => void leave(() => onGo(to)), noun: 'purchase order' }}
        tabs={[
          { id: 'lines', label: 'Lines', count: now.rows.length }, { id: 'costs', label: 'Arrivals and costs' }, { id: 'messages', label: 'Messages and files', count: w.messages.length + w.files.length + w.comments.length },
          { id: 'changes', label: 'Changes', count: w.changes.length }, { id: 'history', label: 'History' },
        ]}
        activeTab={tab} onTabChange={(t) => onTab(t as PoTab)} tabsLabel="Parts of the purchase order"
        lead={narrow ? undefined : <div className={s.lead}><NextStepHero tone={hero.tone} title={hero.title} description={hero.why} /><MilestoneTracker steps={stepsOf(w)} layout="horizontal" hideStateWords label={`${w.number} progress`} /></div>}
        footer={(
          <div className={`${s.foot} ${s.footOrder}`} data-keeps-words={tab === 'lines' ? '' : undefined}>
            {(edit.problem || said) && (
              <div className={s.footProblem} role="alert">
                {edit.problem ? <Banner tone="danger" title="Not saved" action={edit.problem.theirs ? <Button size="sm" touch={narrow} onClick={() => { edit.drop(); reload() }}>Load the new numbers</Button> : <Button size="sm" touch={narrow} onClick={() => void edit.save()}>Try again</Button>}>{edit.problem.words}</Banner>
                  : <Banner tone="danger" title="That did not work" onDismiss={() => setSaid(null)}>{said}</Banner>}
              </div>
            )}
            <span className={s.footStatus}>
              {edit.state === 'held' ? <span className={s.warn} role="status">Not saved: look at the red field</span> : edit.state === 'failed' ? <span className={s.warn} role="status">Not saved: the reason stands above</span> : edit.state === 'waiting' || edit.state === 'saving' ? <span className={s.live} role="status">Saving…</span> : edit.dirty && w.group === 'to-send' && edit.state === 'saved' ? <span className={s.live} role="status"><span className={s.liveDot} aria-hidden />Draft saved</span>
                : <LiveNote updatedAt={read.lastFetchedAt} live={status === 'authed'} failed={!!read.error} reading={read.loading} pollSeconds={60} />}
            </span>
            <FootActions narrow={narrow} room={4} actions={[
              w.next === 'by_hand' ? { id: 'told', label: 'I sent it', icon: <Check size={14} aria-hidden />, held: busy ? 'One moment' : !mayWrite ? NO_CREATE : null, run: told }
                : { id: 'link', label: 'Copy link', icon: <Copy size={14} aria-hidden />, held: linkHeld, run: () => { setSaid(null); actions.copyLink(w, setSaid) } },
              canHear && { id: 'heard', label: 'They answered', icon: <Phone size={14} aria-hidden />, run: () => setAsk('heard') },
              hereNow && { id: 'here', label: 'The goods are here', icon: <PackageCheck size={14} aria-hidden />, held: actions.held(w, 'receive'), run: () => { setSaid(null); actions.run(w, 'receive', setSaid) } },
              { id: 'pdf', label: 'PDF', icon: <Download size={14} aria-hidden />, held: w.supplier ? null : 'Pick a supplier first', run: () => openFile(w.pdfHref) },
              !narrow && { id: 'print', label: 'Print', icon: <Printer size={14} aria-hidden />, held: w.supplier ? null : 'Pick a supplier first', run: print },
              !closed && (draft ? { id: 'trash', label: 'Move to trash', icon: <Trash2 size={14} aria-hidden />, held: mayWrite ? null : NO_CREATE, danger: true, run: () => onTrash(w) }
                : { id: 'cancel', label: 'Cancel order', icon: <Ban size={14} aria-hidden />, held: cancelHeld, danger: true, run: () => setAsk('cancel') }),
            ]} />
            <span className={s.grow} />
            <span className={s.footSum}><b>{withLock(amount(total, w.currency), HIDDEN_WHY)}</b><span className={s.sub}>{total === undefined ? '' : inEuroWords(edit.typed ? toEuro(total, w.currency, rate) : w.euroCents, w.currency)}</span></span>
            {main}
          </div>
        )}
      >
        <div className={s.body}>
          {narrow && <NextStepHero tone={hero.tone} title={hero.title} description={hero.why} />}
          {read.error && <Banner tone="warning" title="Could not refresh this order" action={<Button size="sm" onClick={read.refetch}>Try again</Button>}>{read.error}</Banner>}
          {tab === 'lines' && <LinesTab key={w.id} w={w} edit={edit} narrow={narrow} editable={editable} onChanged={reload} />}
          {tab === 'costs' && <CostsTab key={w.id} w={w} narrow={narrow} held={mayWrite ? null : NO_CREATE} onChanged={reload} onAsk={() => onTab('messages')} onFail={setSaid} />}
          {tab === 'messages' && <MessagesTab key={w.id} w={w} narrow={narrow} held={mayWrite ? null : NO_CREATE} onChanged={reload} onFail={setSaid} />}
          {tab === 'changes' && <ChangesTab w={w} />}
          {tab === 'history' && <HistoryTab w={w} />}
        </div>
      </DetailModal>
      {ask === 'cancel' && <CancelOrder w={w} narrow={narrow} onClose={() => setAsk(null)} onDone={(mail) => { setAsk(null); cancelWords(mail, `${w.number} is cancelled.`); reload() }} />}
      {ask === 'heard' && <Heard w={w} narrow={narrow} onClose={() => setAsk(null)} onDone={() => { setAsk(null); toast(`${w.number}: their answer is written down`, 'success'); reload() }} />}
      {confirmWindow}
    </>
  )
}

function CancelOrder({ w, narrow, onClose, onDone }: { w: OrderWindow; narrow: boolean; onClose: () => void; onDone: (mail: MailResult | null) => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const go = async () => { setBusy(true); setError(null); try { onDone((await request<{ mail: MailResult | null }>('POST', `${ORDERS_API}/${w.id}/cancel`, { reason })).mail) } catch (e) { setError(wordsOf(e)); setBusy(false) } }
  return (
    <Modal open onClose={onClose} size="sm" busy={busy} title={`Cancel ${w.number}?`} subtitle={w.group !== 'with-supplier' ? 'The supplier does not have it yet, so nobody is told.' : w.mailOn ? 'The supplier gets a mail that the order is cancelled.' : 'Sending mail is switched off: you get the text to copy, and tell the supplier yourself.'}
      footer={<div className={s.foot}><span className={s.grow} /><Button touch={narrow} onClick={onClose}>Keep it</Button><Button variant="danger" touch={narrow} heldReason={busy ? 'One moment' : null} onClick={() => void go()}><SteadyWords now={busy ? 'Cancelling…' : 'Cancel the order'} all={['Cancel the order', 'Cancelling…']} /></Button></div>}>
      <Field label="Why?" hint="The supplier reads this" error={error ?? undefined}><Input touch={narrow} value={reason} maxLength={500} placeholder="We do not need them any more" onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !busy) void go() }} /></Field>
    </Modal>
  )
}

/** They answered by phone or chat: a person writes it down. */
function Heard({ w, narrow, onClose, onDone }: { w: OrderWindow; narrow: boolean; onClose: () => void; onDone: () => void }) {
  const [date, setDate] = useState(w.details.date?.slice(0, 10) ?? '')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const go = async (body: object) => { setBusy(true); setError(null); try { await request('POST', `${ORDERS_API}/${w.id}/heard`, body); onDone() } catch (e) { setError(wordsOf(e)); setBusy(false) } }
  return (
    <Modal open onClose={onClose} size="sm" busy={busy} title="What did they say?" subtitle="By phone or by chat. On the link they can press it themselves."
      footer={<div className={s.foot}><Button variant="danger-outline" touch={narrow} heldReason={busy ? 'One moment' : null} onClick={() => void go({ yes: false, reason })}>They said no</Button><span className={s.grow} /><Button variant="primary" touch={narrow} heldReason={busy ? 'One moment' : date ? null : 'Set their day first'} onClick={() => void go({ yes: true, date })}><Check size={14} aria-hidden /> They said yes</Button></div>}>
      <div className={s.body}>
        {error && <Banner tone="danger" title="Not saved">{error}</Banner>}
        <Field label="It comes on"><DayField value={date} onChange={setDate} ariaLabel="It comes on" /></Field>
        <Field label="If no: why?"><Input touch={narrow} value={reason} maxLength={500} placeholder="Sold out until March" onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}
