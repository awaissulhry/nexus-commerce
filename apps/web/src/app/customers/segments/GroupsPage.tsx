'use client'

/**
 * Orders › Buyer groups: who belongs together, by rules that Nexus keeps up to date. A group is for a file of addresses or for a tag.
 * New build of 25 December 2026 in the low band, beside Buyers. Every action of the page before is here; new: who is in a group, a number
 * that follows the rules while you make them (it is only counted: before, "Preview" saved a group and deleted it again), money in euros
 * and not in cents, Undo after Delete, and a warning on groups with a rule that never worked.
 */
import { useEffect, useMemo, useState } from 'react'
import { Download, Pencil, Plus, RefreshCw, Tags, Trash2, UsersRound } from 'lucide-react'
import { Banner, EmptyState, Field, Listbox, Modal, MultiSelect, Tabs, type TabLinkComponent } from '@/design-system/components'
import { Button, Input, Skeleton, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { FEATURES } from '@nexus/shared/permissions'
import { PlainList, type PlainColumn } from '../../_shared/plain-list/PlainList'
import { finds } from '../../_shared/plain-list/plainList'
import { seg, send, useRead } from '../../channels/_lib/api'
import { agoWords, count, plural } from '../../channels/_lib/words'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { TabsBand } from '../../products/_tabs/TabsBand'
import { TabsPage, WithToasts } from '../../products/_tabs/TabsPage'
import { brokenRules, BUYER_KINDS, conditionOf, FACTS, factOf, newRule, opsOf, ruleAsks, ruleOf, ruleProblem, ruleWords, whyHeld, type Buyer, type Group, type Op, type Rule } from './groupsModel'
import { downloadGroup } from './groupFile'
import g from './groups.module.css'

const PATH = '/customers/segments'
const euros = (cents: number) => new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(cents / 100)
const rulesText = (one: Group) => one.conditions.map(ruleWords).join(' · ') || 'Every buyer'

export function GroupsPage() { return <WithToasts><Groups /></WithToasts> }
function Groups() {
  const { status, has } = useAuth(), { done, failed } = useUndo(), read = useRead<{ segments: Group[] }>(PATH)
  const [search, setSearch] = useState(''), [open, setOpen] = useState<Group | null>(null), [edit, setEdit] = useState<{ row: Group | null } | null>(null), [busy, setBusy] = useState<string | null>(null)
  const right = (permission: string, words: string) => (status === 'loading' ? 'Checking your access…' : has(permission) ? null : `You do not have the right to ${words}. Ask an owner.`)
  const held = right(FEATURES.customersSegmentsManage, 'change buyer groups'), fileHeld = right(FEATURES.customersExport, 'take addresses of buyers out')
  const all = read.data?.segments ?? null, rows = useMemo(() => all && all.filter((one) => finds(search, one.name, one.description, rulesText(one))), [all, search])
  const again = async (one: Group) => { setBusy(one.id); const { data, error } = await send<{ count: number }>('POST', `${PATH}/${seg(one.id)}/evaluate`); setBusy(null); void read.reload(); if (data) done(`“${one.name}”: ${plural(data.count, 'buyer')} now.`); else failed(error!) }
  const file = async (one: Group) => { setBusy(one.id); const no = await downloadGroup(one); setBusy(null); if (no) failed(no) }
  const drop = async (one: Group) => {
    setOpen(null)
    const { error } = await send('DELETE', `${PATH}/${seg(one.id)}`)
    void read.reload()
    if (error) failed(error); else done(`The group “${one.name}” is deleted. The buyers stay.`, async () => { const back = await send('POST', PATH, { name: one.name, description: one.description ?? undefined, conditions: one.conditions }); void read.reload(); return back.error })
  }
  const columns = useMemo<PlainColumn<Group>[]>(() => [
    { id: 'name', head: 'Group', grow: 1.1, min: 200, first: 'asc', by: (one) => one.name, phone: 'title', draw: (one) => <span className={g.two}><b>{one.name}</b>{one.description && <small title={one.description}>{one.description}</small>}</span> },
    { id: 'rules', head: 'Who belongs in it', grow: 2, min: 260, draw: (one) => (brokenRules(one).length ? <Tag tone="danger" title={`Nexus cannot use: ${brokenRules(one).join(', ')}. The group holds more buyers than it says.`}>A rule does not work</Tag> : <span title={rulesText(one)}>{rulesText(one)}</span>) },
    { id: 'count', head: 'Buyers', width: 110, number: true, by: (one) => one.customerCount, draw: (one) => count(one.customerCount) },
    { id: 'counted', head: 'Counted', width: 130, by: (one) => one.lastCountedAt, draw: (one) => (one.lastCountedAt ? agoWords(new Date(one.lastCountedAt), new Date()) : <span className={g.quiet}>Not yet</span>) },
    { id: 'act', head: '', width: 214, phone: 'footer', draw: (one) => <span className={g.verbs}>
      <Button size="sm" heldReason={busy === one.id ? 'One moment…' : held} aria-label={`Count ${one.name} again`} onClick={() => void again(one)}><RefreshCw size={13} aria-hidden /> Count</Button>
      <Button size="sm" heldReason={busy === one.id ? 'One moment…' : fileHeld} aria-label={`File of ${one.name}`} onClick={() => void file(one)}><Download size={13} aria-hidden /> File</Button>
    </span> },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [busy, held, fileHeld])
  const add = <Button size="sm" variant="primary" heldReason={held} onClick={() => setEdit({ row: null })}><Plus size={13} aria-hidden /> New group</Button>
  const tabs = <Tabs ariaLabel="Buyers" linkAs={Link as unknown as TabLinkComponent} active="groups" tabs={[{ id: 'buyers', label: 'Buyers', href: '/orders/buyers' }, { id: 'groups', label: 'Buyer groups', href: PATH }]} />
  return (
    <TabsPage band={<TabsBand title="Buyer groups" tabs={tabs} actions={add} phoneActions={add} />}>
      <div className={g.page}>
        {read.error && all && <Banner tone="warning" title="Could not read again" action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.error} You see what was read before.</Banner>}
        <PlainList label="Buyer groups" noun={['group', 'groups']} rows={read.error && !all ? [] : rows} of={all?.length} rowId={(one) => one.id} columns={columns} onOpen={setOpen} opens="see who is in it"
          empty={read.error && !all ? <EmptyState title="The groups could not be read" description={read.error} action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>} />
            : all?.length ? <EmptyState title="No group found" action={<Button size="sm" onClick={() => setSearch('')}>Show all groups</Button>} /> : <EmptyState icon={<UsersRound size={20} aria-hidden />} title="No group yet" description="For example: spent €500 or more, last order in the last 90 days. Nexus keeps it up to date." action={add} />}
          search={!!all?.length && <Input type="search" size="sm" aria-label="Find a group" placeholder="Find a group" value={search} onChange={(e) => setSearch(e.target.value)} />} />
      </div>
      <InsideWindow group={open} held={held} fileHeld={fileHeld} onClose={() => setOpen(null)} onEdit={(one) => { setOpen(null); setEdit({ row: one }) }} onDrop={(one) => void drop(one)} onFile={(one) => void file(one)} onSaid={(words, bad) => (bad ? failed(words) : done(words))} />
      <GroupWindow open={edit} onClose={() => setEdit(null)} onSaved={(one) => { setEdit(null); void read.reload(); done(`“${one.name}” is saved: ${plural(one.customerCount, 'buyer')}.`) }} />
    </TabsPage>
  )
}

const BUYERS: PlainColumn<Buyer>[] = [
  { id: 'who', head: 'Buyer', grow: 1.5, min: 200, phone: 'title', by: (b) => b.name ?? b.email, draw: (b) => <span className={g.two}><Link className={g.link} href={`/orders/buyers?buyer=${encodeURIComponent(b.id)}`}>{b.name || b.email || 'No name'}</Link>{b.name && <small>{b.email}</small>}</span> },
  { id: 'spent', head: 'Spent', width: 120, number: true, by: (b) => b.totalSpentCents, draw: (b) => euros(b.totalSpentCents) },
  { id: 'orders', head: 'Orders', width: 80, number: true, by: (b) => b.totalOrders ?? 0, draw: (b) => count(b.totalOrders ?? 0) },
  { id: 'last', head: 'Last order', width: 120, by: (b) => b.lastOrderAt ?? null, draw: (b) => (b.lastOrderAt ? agoWords(new Date(b.lastOrderAt), new Date()) : '—') },
  { id: 'kind', head: 'Kind', width: 140, by: (b) => b.rfmLabel, draw: (b) => BUYER_KINDS.find((one) => one.value === b.rfmLabel)?.label ?? '—' },
  { id: 'tags', head: 'Tags', grow: 1, min: 120, draw: (b) => b.tags?.join(', ') || <span className={g.quiet}>—</span> },
]
const SHOWN = 200
function InsideWindow({ group, held, fileHeld, onClose, onEdit, onDrop, onFile, onSaid }: { group: Group | null; held: string | null; fileHeld: string | null; onClose: () => void; onEdit: (one: Group) => void; onDrop: (one: Group) => void; onFile: (one: Group) => void; onSaid: (words: string, bad?: boolean) => void }) {
  const read = useRead<{ customers: Buyer[] }>(group ? `${PATH}/${seg(group.id)}/customers?limit=${SHOWN}` : null), [tag, setTag] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => setTag(''), [group])
  if (!group) return null
  const buyers = read.data?.customers ?? null, broken = brokenRules(group)
  const put = async () => { setBusy(true); const { data, error } = await send<{ updated: number }>('POST', `${PATH}/${seg(group.id)}/tag`, { tag: tag.trim() }); setBusy(false); if (data) { setTag(''); void read.reload(); onSaid(data.updated ? `${plural(data.updated, 'buyer')} got the tag “${tag.trim()}”.` : `All of them have the tag “${tag.trim()}” already.`) } else onSaid(error!, true) }
  return (
    <Modal open onClose={onClose} size="xl" title={group.name} subtitle={rulesText(group)}
      footer={<><Button heldReason={held} onClick={() => onDrop(group)}><Trash2 size={13} aria-hidden /> Delete</Button><span className="grow" /><Button heldReason={fileHeld} onClick={() => onFile(group)}><Download size={13} aria-hidden /> File with addresses</Button><Button variant="primary" heldReason={held} onClick={() => onEdit(group)}><Pencil size={13} aria-hidden /> Change the group</Button></>}>
      <div className={g.stack}>
        {broken.length > 0 && <Banner tone="danger" title={`Nexus cannot use this rule: ${broken.join(', ')}`}>It never worked, so the group holds more buyers than it says. Change the group before you use it.</Banner>}
        <div className={g.tag}><Field label="Give all of them a tag" hint="Up to 10,000 buyers. Buyers who come in later do not get it by themselves."><Input value={tag} maxLength={40} placeholder="vip" onChange={(e) => setTag(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && tag.trim() && !held && !busy) void put() }} /></Field>
          <Button heldReason={busy ? 'One moment…' : held ?? (tag.trim() ? null : 'Write the tag first.')} onClick={() => void put()}><Tags size={13} aria-hidden /> Give the tag</Button></div>
        {read.error ? <Banner tone="danger" title="The buyers could not be read" action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.error}</Banner>
          : !buyers ? <Skeleton height={200} /> : <PlainList label={`Buyers in ${group.name}`} noun={['buyer', 'buyers']} rows={buyers} of={Math.max(buyers.length, buyers.length === SHOWN ? group.customerCount : 0)} rowId={(b) => b.id} columns={BUYERS} size={25} empty={<EmptyState title="Nobody is in this group now" />} />}
      </div>
    </Modal>
  )
}

function GroupWindow({ open, onClose, onSaved }: { open: { row: Group | null } | null; onClose: () => void; onSaved: (group: Group) => void }) {
  const [name, setName] = useState(''), [words, setWords] = useState(''), [rules, setRules] = useState<Rule[]>([]), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  const [inside, setInside] = useState<{ count: number | null; error: string | null }>({ count: null, error: null }), row = open?.row ?? null
  useEffect(() => { if (open) { setName(open.row?.name ?? ''); setWords(open.row?.description ?? ''); setRules(open.row ? open.row.conditions.map(ruleOf) : [newRule()]); setProblem(null) } }, [open])
  const ready = rules.every((one) => ruleProblem(one) === null), body = ready ? JSON.stringify({ conditions: rules.map(conditionOf) }) : null
  // The number follows the rules, half a second after the last letter. It is only counted, nothing is saved.
  useEffect(() => {
    if (!open || body === null) { setInside({ count: null, error: null }); return }
    let mine = true
    const timer = window.setTimeout(() => { void send<{ count: number }>('POST', `${PATH}/count`, JSON.parse(body)).then(({ data, error }) => { if (mine) setInside({ count: data?.count ?? null, error }) }) }, 500)
    return () => { mine = false; window.clearTimeout(timer) }
  }, [open, body])
  const same = row !== null && name.trim() === row.name.trim() && words.trim() === (row.description ?? '').trim() && JSON.stringify(rules.map(conditionOf)) === JSON.stringify(row.conditions.map(ruleOf).map(conditionOf))
  const held = busy ? 'Saving…' : whyHeld(name, rules) ?? (same ? 'Nothing is changed yet.' : null), set = (key: string, more: Partial<Rule>) => setRules((old) => old.map((one) => (one.key === key ? { ...one, ...more } : one)))
  const save = async () => {
    if (held) return
    setBusy(true); setProblem(null)
    const what = { name: name.trim(), description: words.trim(), conditions: rules.map(conditionOf) }
    const answer = row ? await send<{ segment: Group }>('PATCH', `${PATH}/${seg(row.id)}`, what) : await send<{ segment: Group }>('POST', PATH, what)
    setBusy(false)
    if (answer.error !== null) setProblem(answer.error); else onSaved(answer.data.segment)
  }
  return (
    <Modal open={open !== null} onClose={onClose} size="lg" busy={busy} title={row ? 'Change the group' : 'New group'}
      footer={<><span className={g.inside} role="status">{inside.error ? <span className={g.bad}>{inside.error}</span> : !ready ? <span className={g.bad}>{ruleAsks(rules)}</span> : inside.count === null ? 'Counting…' : rules.length ? `${plural(inside.count, 'buyer')} now` : `Every buyer: ${count(inside.count)}`}</span><span className="grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held} onClick={() => void save()}>Save</Button></>}>
      <div className={g.stack}>
        {problem && <Banner tone="danger" title="Not saved">{problem}</Banner>}
        <div className={g.pair}><Field label="Name"><Input data-autofocus value={name} maxLength={80} placeholder="Good buyers of this year" onChange={(e) => setName(e.target.value)} /></Field><Field label="What it is for"><Input value={words} maxLength={200} onChange={(e) => setWords(e.target.value)} /></Field></div>
        <section className={g.rules} aria-label="Rules"><header><h3>All of these are true</h3><Button size="sm" onClick={() => setRules((old) => [...old, newRule()])}><Plus size={13} aria-hidden /> Add a rule</Button></header>
          {rules.length === 0 && <p className={g.quiet}>Without a rule, every buyer is in the group.</p>}
          <ul>{rules.map((one) => { const fact = factOf(one.field), wide = one.op === 'exists'; return (
            <li key={one.key}>
              <Listbox width="100%" ariaLabel="What" value={one.field} onChange={(field) => set(one.key, { ...newRule(field), key: one.key })} options={FACTS.map((x) => ({ value: x.id, label: x.label }))} />
              <Listbox width="100%" ariaLabel={`${fact.label}: how`} value={one.op} onChange={(op) => set(one.key, { op: op as Op, picked: op === 'ne' ? one.picked.slice(0, 1) : one.picked })} options={opsOf(one.field).map((x) => ({ ...x }))} />
              {wide ? <span /> : fact.kind === 'choice' ? (one.op === 'ne' ? <Listbox width="100%" ariaLabel={`${fact.label}: which`} placeholder="Choose" value={one.picked[0] ?? ''} onChange={(value) => set(one.key, { picked: [value] })} options={(fact.choices ?? []).map((x) => ({ ...x }))} />
                : <MultiSelect ariaLabel={`${fact.label}: which`} placeholder="Choose" options={(fact.choices ?? []).map((x) => ({ ...x }))} value={one.picked} onChange={(picked) => set(one.key, { picked })} formatLabel={(picked) => picked.map((value) => fact.choices?.find((x) => x.value === value)?.label ?? value).join(' or ') || 'Choose'} />)
                : <Input aria-label={`${fact.label}: value`} inputMode={fact.kind === 'tag' || fact.kind === 'text' ? 'text' : 'decimal'} suffix={fact.kind === 'money' ? '€' : fact.kind === 'day' ? 'days' : undefined} placeholder={fact.kind === 'tag' ? (one.op === 'in' ? 'vip, club' : 'vip') : fact.kind === 'money' ? '500' : fact.kind === 'day' ? '90' : '2'} value={one.text} onChange={(e) => set(one.key, { text: e.target.value })} />}
              <Button variant="quiet" className="icon" aria-label={`Take out the rule “${fact.label}”`} title="Take out" onClick={() => setRules((old) => old.filter((x) => x.key !== one.key))}><Trash2 size={13} aria-hidden /></Button>
            </li>
          ) })}</ul>
        </section>
      </div>
    </Modal>
  )
}
