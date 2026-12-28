'use client'

/**
 * Data and privacy › Requests of buyers: look for a buyer, give them a file with what we hold, delete what may be deleted.
 *
 * Everything that is found stands in one window, so the page under it stays still. What is typed never goes into the address of the page:
 * it is the name of a person. The delete takes the way of Shopify's own requests (api services/privacy/buyer-privacy.service.ts); what must
 * stay is named with its reason, before and after. A second press, or a change since the look, is refused by the server.
 */
import { useState, type FormEvent } from 'react'
import { FileDown, Search, Trash2 } from 'lucide-react'
import { Banner, ConfirmPhraseField, Field, Modal, SummaryTable } from '@/design-system/components'
import { Button, Input, Pill } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { failureWords, send, UNREACHABLE, url, useRead } from '../../channels/_lib/api'
import { agoWords, count, dateWords } from '../../channels/_lib/words'
import { SetCard, settingsStyles as s } from '../_shell/SettingsShell'
import { choiceWords, DELETE_WORD, doneWords, goesWords, keepWords, namesWarning, rowsThatGo, shownPlaces, whoWords, type Asked, type EbayRequest, type Forgotten, type Look, type LookAnswer } from './buyerRequestsModel'
import c from './privacy.module.css'

const PATH = '/settings/privacy/buyer'

export function BuyerRequests() {
  const waiting = useRead<{ requests: EbayRequest[] }>('/settings/privacy/requests')
  const [q, setQ] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), [found, setFound] = useState<{ asked: Asked; answer: Look } | null>(null), [choice, setChoice] = useState<Extract<LookAnswer, { state: 'choose' }> | null>(null)
  const now = new Date()
  const look = async (asked: Asked) => {
    setBusy(true); setProblem(null)
    const { data, error } = await send<LookAnswer>('POST', `${PATH}/look`, asked)
    setBusy(false)
    if (!data) { setProblem(error); return }
    if (data.state === 'none') { setChoice(null); setProblem('Nexus holds nothing under this. Try the number of the order.'); return }
    if (data.state === 'choose') { setChoice(data); return }
    setChoice(null); setFound({ asked, answer: data })
  }
  const submit = (event: FormEvent) => { event.preventDefault(); if (q.trim() && !busy) void look({ q: q.trim() }) }
  const asks = (waiting.data?.requests ?? []).filter((one) => one.waits && one.orderId)
  return (
    <SetCard id="requests" title="Requests of buyers">
      <p className={s.note}>A buyer may ask what you hold about them, or ask you to delete it. Look for them, then give them the file, or delete what may go.</p>
      <form className={c.find} onSubmit={submit}>
        <Field label="E-mail or order number"><Input value={q} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(e) => { setQ(e.target.value); setProblem(null) }} fieldClassName={s.wide} /></Field>
        <Button type="submit" variant="primary" heldReason={busy ? 'One moment…' : q.trim() ? null : 'Type an e-mail or an order number'}><Search size={13} aria-hidden /> Look</Button>
        <p className={c.problem} role="alert">{choice ? null : problem}</p>
      </form>
      {asks.length > 0 && <><b>eBay asks to delete</b><ul className={s.lines}>{asks.map((one) => <li key={one.id}><span><b>The buyer of order {one.number}</b><small>{agoWords(new Date(one.at), now)}</small></span><Button size="sm" heldReason={busy ? 'One moment…' : null} aria-label={`Look at the buyer of order ${one.number}`} onClick={() => void look({ orderId: one.orderId! })}>Look</Button></li>)}</ul></>}
      <SummaryTable label="What Nexus does by itself with a request" stackOnPhone align={['left', 'left']} widths={['34%', undefined]} columns={['Who asks', 'What Nexus does by itself']} rows={[
        { id: 'shopify', cells: ['A Shopify buyer, to be deleted', 'Deletes their yes to advertising, and cleans their chats. The rest stays.'] },
        { id: 'shopify-copy', cells: ['A Shopify buyer, for a copy', 'Writes down that they asked. You look for them here and send the file.'] },
        { id: 'ebay', cells: ['An eBay buyer, to be deleted', 'Looks for their order and tells you with an alert. You look at them here.'] },
        { id: 'direct', cells: ['A buyer who writes to you', 'Nothing. You look for them here.'] },
      ]} />
      <p className={s.note}>Orders and invoices must stay for the tax office, so “delete” never means everything. Ask your adviser what you must do, and until when.</p>
      <Modal open={!!choice} onClose={() => setChoice(null)} size="sm" busy={busy} title="Which order?" subtitle="More than one order has this number." footer={<Button onClick={() => setChoice(null)}>Cancel</Button>}>
        <ul className={s.lines}>{choice?.orders.map((one) => <li key={one.id}><span><b>{one.number}</b><small>{choiceWords(one, dateWords)}</small></span><Button size="sm" heldReason={busy ? 'One moment…' : null} onClick={() => void look({ orderId: one.id })}>This one</Button></li>)}</ul>
        {problem && <Banner tone="danger" title="This did not work">{problem}</Banner>}
      </Modal>
      {found && <BuyerWindow key={found.answer.goes.proof} asked={found.asked} look={found.answer} onAgain={() => void look(found.asked)} onClose={() => { setFound(null); void waiting.reload() }} />}
    </SetCard>
  )
}

/** The file is asked for in the body, so it is saved from memory. Null = saved. */
async function saveFile(asked: Asked, format: 'print' | 'json'): Promise<string | null> {
  try {
    const answer = await fetch(url(`${PATH}/file`), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...asked, format }) })
    if (!answer.ok) return failureWords(answer.status, await answer.json().catch(() => null))
    const name = /filename="([^"]+)"/.exec(answer.headers.get('Content-Disposition') ?? '')?.[1] ?? `buyer-data.${format === 'json' ? 'json' : 'html'}`
    const href = URL.createObjectURL(await answer.blob()), a = document.createElement('a')
    a.href = href; a.download = name; a.click()
    window.setTimeout(() => URL.revokeObjectURL(href), 1_000)
    return null
  } catch { return UNREACHABLE }
}

function BuyerWindow({ asked, look, onAgain, onClose }: { asked: Asked; look: Look; onAgain: () => void; onClose: () => void }) {
  const [step, setStep] = useState<'look' | 'delete'>('look'), [busy, setBusy] = useState<'print' | 'json' | 'delete' | null>(null), [word, setWord] = useState(''), [error, setError] = useState<string | null>(null), [done, setDone] = useState<Forgotten | null>(null)
  const places = shownPlaces(look), rows = rowsThatGo(look.goes), warning = namesWarning(look), keep = keepWords(look.keepUntil, dateWords), wait = busy ? 'One moment…' : null
  const file = async (format: 'print' | 'json') => { setBusy(format); setError(null); setError(await saveFile(asked, format)); setBusy(null) }
  const remove = async () => {
    setBusy('delete'); setError(null)
    const { data, error: no } = await send<Forgotten>('POST', `${PATH}/forget`, { ...asked, proof: look.goes.proof, word }, `buyer-forget:${look.goes.proof}`)
    setBusy(null)
    if (data) setDone(data); else setError(no)
  }
  const stays = places.filter((one) => !one.goes)
  const table = (list: typeof places, label: string, last: string) => <SummaryTable label={label} stackOnPhone align={['left', 'right', 'left']} widths={['34%', '12%', undefined]} columns={['What', 'Count', last]} rows={list.map((one) => ({ id: one.id, cells: [one.label, count(one.n), last === 'If you delete' ? <span key="w"><Pill size="sm" tone={one.goes ? 'danger' : 'neutral'}>{one.goes ? 'Goes' : 'Stays'}</Pill> {one.words}</span> : one.words] }))} />
  const failed = error && <Banner tone="danger" title="This did not work" action={busy ? undefined : <Button size="sm" onClick={onAgain}>Look again</Button>}>{error}</Banner>
  if (done) return (
    <Modal open onClose={onClose} size="md" title="What was asked is done" subtitle={whoWords(look)} footer={<><Button heldReason={wait} onClick={() => void file('print')}><FileDown size={13} aria-hidden /> Page to print</Button><Button variant="primary" onClick={onClose}>Close</Button></>}>
      <div className={c.window}>
        <Banner tone={done.failed ? 'warning' : 'success'} title={doneWords(done)}>{done.failed ? `${count(done.failed)} ${done.failed === 1 ? 'chat' : 'chats'} could not be cleaned: the store of the files did not answer. Look again and press again.` : 'It stands in the change history with the numbers, without the person.'}</Banner>
        {done.later > 0 && <p className={s.note}>Amazon’s masked address stays for some days in {count(done.later)} {done.later === 1 ? 'chat' : 'chats'}, so you can still answer. It goes by itself.</p>}
        {stays.length > 0 && <><b>This stays, and you can tell the buyer so</b>{table(stays, 'What stays', 'Why')}</>}
        {keep && <p className={s.note}>{keep}</p>}
        {failed}
      </div>
    </Modal>
  )
  if (step === 'delete') return (
    <Modal open onClose={onClose} size="md" busy={busy === 'delete'} title="Delete what may go?" subtitle={whoWords(look)} footer={<><Button heldReason={wait} onClick={() => { setStep('look'); setWord('') }}>Back</Button><Button variant="danger" heldReason={wait ?? (word === DELETE_WORD ? null : `Type ${DELETE_WORD} first`)} onClick={() => void remove()}><SteadyWords now={busy ? 'Deleting…' : `Delete ${count(rows)} ${rows === 1 ? 'thing' : 'things'}`} all={['Deleting…', `Delete ${count(rows)} ${rows === 1 ? 'thing' : 'things'}`]} /></Button></>}>
      <div className={c.window}>
        {failed}
        <Banner tone="danger" title={`This goes for good: ${goesWords(look.goes)}`}>There is no Undo. In the chats the words stay, without name, address, e-mail and files.</Banner>
        {warning && <Banner tone="warning" title="Is it one person? If not, go back">{warning}</Banner>}
        <ConfirmPhraseField phrase={DELETE_WORD} value={word} onChange={setWord} disabled={!!busy} />
        {stays.length > 0 && <><b>This stays</b>{table(stays, 'What stays', 'Why')}</>}
        {keep && <p className={s.note}>{keep}</p>}
      </div>
    </Modal>
  )
  return (
    <Modal open onClose={onClose} size="md" title="What you hold about this buyer" subtitle={whoWords(look)} footer={<>
      <Button variant="danger-outline" heldReason={wait ?? (rows > 0 ? null : 'Nothing is left that may go')} onClick={() => { setError(null); setStep('delete') }}><Trash2 size={13} aria-hidden /> Delete what may go…</Button>
      <Button heldReason={wait} onClick={() => void file('json')}><FileDown size={13} aria-hidden /> File for a computer</Button>
      <Button variant="primary" heldReason={wait} onClick={() => void file('print')}><FileDown size={13} aria-hidden /> Page to print</Button>
    </>}>
      <div className={c.window}>
        {failed}
        {warning && <Banner tone="warning" title="Is it one person?">{warning}</Banner>}
        {table(places, 'What you hold about this buyer', 'If you delete')}
        <p className={s.note}>The page to print is in the language of their last order. Read it before you send it: notes of your team are in it, their names are not.</p>
        {keep && <p className={s.note}>{keep}{look.buyerId && <> Their page: <Link href={`/orders/buyers?buyer=${look.buyerId}`}>Orders › Buyers</Link>.</>}</p>}
        <p className={s.note}>Not in it: technical messages of the marketplaces, backups, files on your computers, and what Amazon, eBay, Shopify, Etsy, the carriers, Google and Meta hold themselves.</p>
      </div>
    </Modal>
  )
}
