'use client'

/**
 * Settings › Developer › Outgoing webhooks: Nexus sends a message to a program of yours when a shop has a problem or stock runs low.
 * Every message is signed, so the program can check that it came from Nexus.
 * New build of 25 December 2026; every action of the page before is here, and new: "Change…" (name, address, what is sent).
 */
import { useEffect, useState } from 'react'
import { Pencil, Plus, Send, Trash2, Webhook } from 'lucide-react'
import { Banner, EmptyState, Field, Modal } from '@/design-system/components'
import { Button, Checkbox, Input, Pill, Skeleton, Tag, Toggle } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { send, useRead } from '../../channels/_lib/api'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { SettingsPage } from '../_shell/SettingsShell'
import { Line, Lines, partStyles as p } from '../_parts/Lines'
import { AskWindow, OnceWindow, type Ask, type Once } from '../_parts/windows'
import { bodyOf, EVENTS, formOf, lastWords, NEW_HOOK, sendsWords, stateOf, testWords, whyHeld, type HookForm, type TestAnswer, type WebhookRow } from './hooksModel'

const PATH = '/settings/webhooks'
const SECRET = 'Every message carries “X-Nexus-Signature: sha256=…”, made with this secret. Your program checks it, so it knows that the message came from Nexus.'

export default function WebhooksClient() {
  const list = useRead<{ webhooks: WebhookRow[] }>(PATH, 60_000), { done, failed } = useUndo(false), now = new Date()
  const [edit, setEdit] = useState<{ row: WebhookRow | null } | null>(null), [ask, setAsk] = useState<Ask | null>(null), [once, setOnce] = useState<Once | null>(null)
  const [testing, setTesting] = useState<string | null>(null), [tested, setTested] = useState<{ id: string; words: string; bad: boolean } | null>(null)
  const rows = list.data?.webhooks ?? null
  const test = async (row: WebhookRow) => {
    setTesting(row.id); setTested(null)
    const { data, error } = await send<TestAnswer>('POST', `${PATH}/${row.id}/test`)
    setTesting(null)
    setTested({ id: row.id, words: data ? testWords(data) : error, bad: !data?.ok })
    void list.reload()
  }
  const flip = async (row: WebhookRow) => {
    list.set((now) => ({ webhooks: now.webhooks.map((one) => (one.id === row.id ? { ...one, isActive: !row.isActive } : one)) }))
    const { error } = await send('PATCH', `${PATH}/${row.id}`, { isActive: !row.isActive })
    if (error) failed(error); else done(row.isActive ? `“${row.label}” is paused.` : `“${row.label}” is on.`)
    void list.reload()
  }
  const remove = (row: WebhookRow) => setAsk({
    title: `Delete “${row.label}”?`, verb: 'Delete', words: 'Nexus sends nothing to it any more. A new one gets another secret, so your program needs a change then. To stop it for a while, switch it off instead.',
    run: async () => { const { error } = await send('DELETE', `${PATH}/${row.id}`); if (!error) { done(`“${row.label}” is deleted.`); void list.reload() } return error },
  })
  const saved = (words: string, secret?: { name: string; secret: string }) => {
    setEdit(null); void list.reload()
    if (secret) setOnce({ title: `The secret of “${secret.name}”`, words: SECRET, secret: secret.secret }); else done(words)
  }
  const make = () => setEdit({ row: null })
  return (
    <SettingsPage title="Developer" subtitle="Keys and messages for your own programs." actions={<Button size="sm" variant="primary" onClick={make}><Plus size={13} aria-hidden /> New webhook</Button>}>
      <div id="set-hooks" className={p.stack}>
        <p className={p.note}>Nexus sends two things by itself: that a shop has a problem or needs a new sign-in, and stock alerts, to the webhook you choose in <Link href="/settings/alerts">Settings › Alerts</Link>.</p>
        {list.error && <Banner tone={rows ? 'warning' : 'danger'} title={rows ? 'Could not read again' : 'The webhooks could not be read'} action={<Button size="sm" onClick={() => void list.reload()}>Try again</Button>}>{list.error}{rows ? ' You see what was read before.' : ''}</Banner>}
        {list.loading && !list.error && <Skeleton height={96} />}
        {rows?.length === 0 && <EmptyState icon={<Webhook size={20} aria-hidden />} title="No webhook yet" description="With one, a program of yours hears at once when a shop has a problem or stock runs low." action={<Button size="sm" variant="primary" onClick={make}>New webhook</Button>} />}
        {rows && rows.length > 0 && <Lines label="Outgoing webhooks">{rows.map((row) => {
          const state = stateOf(row), last = lastWords(row, now), mine = tested?.id === row.id ? tested : null
          return (
            <Line key={row.id} quiet={!row.isActive} name={row.label} state={<Pill size="sm" dot tone={state.tone}>{state.label}</Pill>} sub={<span className={p.mono}>{row.url}</span>}
              facts={<>
                {sendsWords(row.events).map((one) => <Tag key={one}>{one}</Tag>)}
                <span className={last.bad ? p.bad : undefined}>{last.words}</span>
                <span>Secret <span className={p.mono}>{row.secretPrefix}…</span></span>
                {mine && <span role="status" className={mine.bad ? p.bad : undefined}>{mine.words}</span>}
              </>}>
              <Button size="sm" heldReason={testing ? 'One test at a time.' : null} onClick={() => void test(row)}><Send size={13} aria-hidden /> <SteadyWords now={testing === row.id ? 'Sending…' : 'Send a test'} all={['Sending…', 'Send a test']} /></Button>
              <Button size="sm" onClick={() => setEdit({ row })}><Pencil size={13} aria-hidden /> Change…</Button>
              <Toggle size="sm" checked={row.isActive} onChange={() => void flip(row)} aria-label={`Send to ${row.label}`} />
              <Button size="sm" variant="quiet" className="icon" aria-label={`Delete ${row.label}`} title="Delete" onClick={() => remove(row)}><Trash2 size={13} aria-hidden /></Button>
            </Line>
          )
        })}</Lines>}
      </div>
      <HookWindow open={edit} onClose={() => setEdit(null)} onSaved={saved} />
      <AskWindow ask={ask} onClose={() => setAsk(null)} />
      <OnceWindow once={once} onClose={() => setOnce(null)} />
    </SettingsPage>
  )
}

function HookWindow({ open, onClose, onSaved }: { open: { row: WebhookRow | null } | null; onClose: () => void; onSaved: (words: string, secret?: { name: string; secret: string }) => void }) {
  const [f, setF] = useState<HookForm>(NEW_HOOK), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  const row = open?.row ?? null, held = busy ? 'One moment…' : whyHeld(f, row)
  useEffect(() => { if (open) { setF(open.row ? formOf(open.row) : NEW_HOOK); setProblem(null) } }, [open])
  const flip = (event: string) => setF((old) => ({ ...old, events: old.events.includes(event) ? old.events.filter((one) => one !== event) : [...old.events, event] }))
  const save = async () => {
    if (held) return
    setBusy(true); setProblem(null)
    const answer = row ? await send<{ secret?: string }>('PATCH', `${PATH}/${row.id}`, bodyOf(f)) : await send<{ secret?: string }>('POST', PATH, bodyOf(f))
    setBusy(false)
    if (answer.error !== null) { setProblem(answer.error); return }
    onSaved(`“${f.name.trim()}” is saved.`, answer.data.secret ? { name: f.name.trim(), secret: answer.data.secret } : undefined)
  }
  return (
    <Modal open={open !== null} onClose={onClose} size="md" busy={busy} title={row ? 'Change the webhook' : 'New webhook'} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held} onClick={() => void save()}>{row ? 'Save' : 'Make it'}</Button></>}>
      <div className={p.stack}>
        {problem && <Banner tone="danger" title="Not saved">{problem}</Banner>}
        <Field label="Name"><Input autoFocus value={f.name} maxLength={80} placeholder="Stock robot" onChange={(e) => setF((old) => ({ ...old, name: e.target.value }))} /></Field>
        <Field label="Address" hint="Where Nexus sends the message"><Input type="url" inputMode="url" value={f.url} placeholder="https://hooks.example.com/nexus" onChange={(e) => setF((old) => ({ ...old, url: e.target.value }))} /></Field>
        <div className={p.stack} role="group" aria-label="What is sent">
          {EVENTS.map((one) => <Checkbox key={one.value} checked={f.events.includes(one.value)} onChange={() => flip(one.value)} label={<><b>{one.label}</b> <span className={p.sub}>{one.words}</span></>} />)}
        </div>
        {row && <p className={p.note}>The secret stays the same.</p>}
      </div>
    </Modal>
  )
}
