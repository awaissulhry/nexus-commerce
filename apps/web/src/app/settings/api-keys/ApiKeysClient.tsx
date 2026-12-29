'use client'

/**
 * Settings › Developer › API keys: keys with which a program of yours opens Nexus. Each key opens only what is ticked, can be bound to
 * addresses, and can have an end. "Replace" makes a new key and lets the old one work on for a while, so nothing stops meanwhile.
 * New build of 25 December 2026; every action of the page before is here, and new: how long the old key works on (it was always a day).
 */
import { useState } from 'react'
import { KeyRound, Plus, Power, RefreshCw, Trash2 } from 'lucide-react'
import { Banner, EmptyState, Field, Listbox, Modal, SummaryTable } from '@/design-system/components'
import { Button, Checkbox, Input, Pill, Tag, Textarea } from '@/design-system/primitives'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { plural } from '../../channels/_lib/words'
import { useRouter } from '@/lib/workspaces/navigation'
import { WORKSPACES_ENABLED } from '@/lib/workspaces/paths'
import { SettingsPage } from '../_shell/SettingsShell'
import { Line, Lines, partStyles as p } from '../_parts/Lines'
import { AskWindow, OnceWindow, type Ask, type Once } from '../_parts/windows'
import { deleteApiKey, generateApiKey, revokeApiKey, rotateApiKey } from './actions'
import { addressesOf, AREAS, badAddresses, canChange, code, ENDS, endsSoon, EVERYTHING, GRACE, lifeWords, rightsWords, stateOf, toggled, whyHeld, type ApiKeyRow } from './keysModel'

const FAILED = 'Nexus could not do this. Try again.'
const KEPT = 'Nexus keeps only a print of it and can never show it again. Paste it into your program now.'
const NEW = { name: '', ends: '90', scopes: [] as string[], addresses: '' }

export default function ApiKeysClient({ keys }: { /** Null: they could not be read. */ keys: ApiKeyRow[] | null }) {
  const router = useRouter(), { done } = useUndo(false), now = new Date()
  const [making, setMaking] = useState(false), [replacing, setReplacing] = useState<ApiKeyRow | null>(null), [ask, setAsk] = useState<Ask | null>(null), [once, setOnce] = useState<Once | null>(null)
  const made = (name: string, secret: string) => { setMaking(false); setReplacing(null); setOnce({ title: `The key “${name}”`, words: KEPT, secret }); router.refresh() }
  const act = (run: () => Promise<{ success: boolean }>, words: string) => async () => {
    try { if (!(await run()).success) return FAILED } catch { return FAILED }
    done(words); router.refresh()
    return null
  }
  const off = (key: ApiKeyRow) => setAsk({ title: `Switch off “${key.label}”?`, verb: 'Switch off', words: 'The program that uses it is refused at once. This key cannot be switched on again: it needs a new one.', run: act(() => revokeApiKey(key.id), `“${key.label}” is switched off.`) })
  const remove = (key: ApiKeyRow) => setAsk({
    title: `Delete “${key.label}”?`, verb: 'Delete', words: `${stateOf(key, now).works ? 'The key works now: the program that uses it is refused at once. ' : ''}The line goes away for good. Change history keeps that the key was there.`,
    run: act(() => deleteApiKey(key.id), `“${key.label}” is deleted.`),
  })
  return (
    <SettingsPage title="Developer" subtitle="Keys and messages for your own programs." actions={<Button size="sm" variant="primary" onClick={() => setMaking(true)}><Plus size={13} aria-hidden /> New key</Button>}>
      <div id="set-keys">
        {keys === null ? <Banner tone="danger" title="The keys could not be read" action={<Button size="sm" onClick={() => router.refresh()}>Try again</Button>}>The keys still work. Nexus only cannot show them now.</Banner>
          : keys.length === 0 ? <EmptyState icon={<KeyRound size={20} aria-hidden />} title="No key yet" description="A program of yours needs a key to read or change something in Nexus." action={<Button size="sm" variant="primary" onClick={() => setMaking(true)}>New key</Button>} />
            : <Lines label="API keys">{keys.map((key) => {
              const state = stateOf(key, now), next = key.rotatedToId ? keys.find((one) => one.id === key.rotatedToId) : undefined
              return (
                <Line key={key.id} quiet={!state.works} name={key.label} state={<Pill size="sm" dot tone={state.tone}>{state.label}</Pill>}
                  sub={<><span className={p.mono}>{key.keyPrefix}</span>{next && <> · the new one is <span className={p.mono}>{next.keyPrefix}</span></>}</>}
                  facts={<>
                    {rightsWords(key.scopes, WORKSPACES_ENABLED).map((right) => <Tag key={right} tone={right === 'Everything' || !key.scopes.length ? 'warning' : 'neutral'}>{right}</Tag>)}
                    <span className={endsSoon(key, now) || state.id === 'soon' ? p.warn : undefined}>{lifeWords(key, now).join(' · ')}</span>
                    {key.ipAllowlist.length > 0 && <span title={key.ipAllowlist.join('\n')}>only from {key.ipAllowlist.length <= 2 ? <span className={p.mono}>{key.ipAllowlist.join(', ')}</span> : plural(key.ipAllowlist.length, 'address', 'addresses')}</span>}
                  </>}>
                  {state.id === 'works' && <Button size="sm" onClick={() => setReplacing(key)}><RefreshCw size={13} aria-hidden /> Replace…</Button>}
                  {!key.revokedAt && <Button size="sm" onClick={() => off(key)}><Power size={13} aria-hidden /> Switch off…</Button>}
                  <Button size="sm" variant="quiet" className="icon" aria-label={`Delete ${key.label}`} title="Delete" onClick={() => remove(key)}><Trash2 size={13} aria-hidden /></Button>
                </Line>
              )
            })}</Lines>}
      </div>
      <NewKey open={making} onClose={() => setMaking(false)} onMade={made} />
      <ReplaceKey row={replacing} onClose={() => setReplacing(null)} onMade={made} />
      <AskWindow ask={ask} onClose={() => setAsk(null)} />
      <OnceWindow once={once} onClose={() => setOnce(null)} />
    </SettingsPage>
  )
}

function NewKey({ open, onClose, onMade }: { open: boolean; onClose: () => void; onMade: (name: string, secret: string) => void }) {
  const [f, setF] = useState(NEW), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  const set = (more: Partial<typeof NEW>) => setF((old) => ({ ...old, ...more })), all = f.scopes.includes(EVERYTHING), held = busy ? 'One moment…' : whyHeld(f)
  const close = () => { setF(NEW); setProblem(null); onClose() }
  const save = async () => {
    if (held) return
    setBusy(true); setProblem(null)
    try {
      const answer = await generateApiKey({ label: f.name.trim(), scopes: f.scopes, ipAllowlist: addressesOf(f.addresses), expiresInDays: f.ends ? Number(f.ends) : null })
      if (answer.success) { setF(NEW); onMade(f.name.trim(), answer.rawKey) } else setProblem(answer.error)
    } catch { setProblem(FAILED) }
    setBusy(false)
  }
  const box = (area: string, label: string, change: boolean) => <Checkbox aria-label={`${label}: ${change ? 'change' : 'read'}`} checked={all || f.scopes.includes(code(area, change))} disabled={all} onChange={() => set({ scopes: toggled(f.scopes, area, change) })} />
  const bad = badAddresses(f.addresses)
  return (
    <Modal open={open} onClose={close} size="md" busy={busy} title="New key" footer={<><Button onClick={close}>Cancel</Button><Button variant="primary" heldReason={held} onClick={() => void save()}>Make the key</Button></>}>
      <div className={p.stack}>
        {problem && <Banner tone="danger" title="No key was made">{problem}</Banner>}
        <div className={p.pair}>
          <Field label="Name" hint="So that you know later which program uses it"><Input autoFocus value={f.name} maxLength={80} placeholder="Warehouse screen" onChange={(e) => set({ name: e.target.value })} /></Field>
          <Field label="It ends"><Listbox ariaLabel="It ends" width="100%" value={f.ends} onChange={(ends) => set({ ends })} options={ENDS.map((one) => ({ ...one }))} /></Field>
        </div>
        <SummaryTable label="What the key opens" density="roomy" columns={['It opens', 'Read', 'Change']} align={['left', 'left', 'left']} widths={[undefined, '76px', '76px']} rows={[
          ...AREAS.map(({ id, label, words }) => ({ id, cells: [<>{label} <span className={p.sub}>{words}</span></>, box(id, label, false), canChange(id) ? box(id, label, true) : null] })),
          { id: EVERYTHING, tone: 'muted' as const, cells: [<>Everything <span className={p.sub}>Also settings, messages, prices and advertising. Only for a program you trust fully.</span></>, <Checkbox key="all" tone="warning" aria-label="Everything" checked={all} onChange={(e) => set({ scopes: e.target.checked ? [EVERYTHING] : [] })} />, null] },
        ]} />
        <Field label="Only from these addresses" hint="Empty: from everywhere. One for each line, for example 203.0.113.5 or 198.51.100.0/24." error={bad.length ? `This is no address: ${bad.join(', ')}` : undefined}>
          <Textarea rows={2} honourRows value={f.addresses} onChange={(e) => set({ addresses: e.target.value })} />
        </Field>
      </div>
    </Modal>
  )
}

function ReplaceKey({ row, onClose, onMade }: { row: ApiKeyRow | null; onClose: () => void; onMade: (name: string, secret: string) => void }) {
  const [grace, setGrace] = useState('24'), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  const close = () => { setProblem(null); setGrace('24'); onClose() }
  const go = async () => {
    if (!row || busy) return
    setBusy(true); setProblem(null)
    try {
      const answer = await rotateApiKey({ keyId: row.id, graceHours: Number(grace) })
      if (answer.success) { setGrace('24'); onMade(row.label, answer.rawKey) } else setProblem(answer.error)
    } catch { setProblem(FAILED) }
    setBusy(false)
  }
  return (
    <Modal open={row !== null} onClose={close} size="sm" busy={busy} title={row ? `Replace “${row.label}”` : ''} footer={<><Button onClick={close}>Cancel</Button><Button variant="primary" heldReason={busy ? 'One moment…' : null} onClick={() => void go()}>Make the new key</Button></>}>
      <div className={p.stack}>
        {problem && <Banner tone="danger" title="Nothing was changed">{problem}</Banner>}
        <p className={p.note}>You get a new key that opens the same, from the same addresses, with the same end. Put it into your program while the old key still works.</p>
        <Field label="The old key works"><Listbox ariaLabel="The old key works" width="100%" value={grace} onChange={setGrace} options={GRACE.map((one) => ({ ...one }))} /></Field>
      </div>
    </Modal>
  )
}
