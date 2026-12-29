'use client'

/**
 * Settings › Team and access: who works here, what each person may do, invitations, and the roles.
 * New build of 25 December 2026: dense lists in place of one card for each person, and one page for both ways Nexus can run (with several
 * businesses, and without). Every action of the two pages before is here; new: which shops each person reaches stands in the list, a role
 * can start from another one, and the rules of the server (the last owner, owner only) are told before the press. Your own two-step
 * sign-in stands in My account.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { LogOut, Plus, ShieldOff, UserPlus } from 'lucide-react'
import { Banner, EmptyState, Field, Listbox, Modal } from '@/design-system/components'
import { Button, Checkbox, Input, Pill, SegmentedControl, Skeleton, Tag } from '@/design-system/primitives'
import { ConnectedApps } from '@/components/connected-apps/ConnectedApps'
import { usePermission } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { FEATURES } from '@nexus/shared/permissions'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { PlainList, type PlainColumn } from '../../_shared/plain-list/PlainList'
import { finds } from '../../_shared/plain-list/plainList'
import { agoWords, dateWords } from '../../channels/_lib/words'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { SettingsPage, settingsStyles as s } from '../_shell/SettingsShell'
import { Line, Lines, partStyles as p } from '../_parts/Lines'
import { AskWindow, OnceWindow, type Ask, type Once } from '../_parts/windows'
import { BUSINESSES, deleteRole, invite, readShops, readTeam, resetTwoStep, saveAccess, saveRole, saveShops, signOutEverywhere, takeBack } from './teamApi'
import { accessHeld, inviteHeld, reachOf, rightGroups, rightsWords, roleDeleteHeld, roleHeld, roleWords, shopsWords, shopWords, type Person, type Role, type Shop, type ShopAccess, type Team } from './teamModel'
import c from './team.module.css'

export default function TeamPage() {
  const { done } = useUndo(false), seesApps = usePermission(FEATURES.sessionsManage), mayManage = usePermission('users.manage')
  const [team, setTeam] = useState<Team | null>(null), [error, setError] = useState<string | null>(null), [shops, setShops] = useState<{ shops: Shop[]; access: ShopAccess[] } | null>(null)
  const [search, setSearch] = useState(''), [person, setPerson] = useState<Person | null>(null), [inviting, setInviting] = useState(false), [role, setRole] = useState<{ role: Role | null } | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null), [once, setOnce] = useState<Once | null>(null)
  const load = useCallback(async () => {
    const answer = await readTeam()
    setError(answer.error)
    if (!answer.team) return
    setTeam(answer.team)
    if (!answer.team.held) setShops(await readShops())
  }, [])
  useEffect(() => { void load() }, [load])
  /** The team and the shops read again behind an open window of a person: it goes on with what stands now. */
  const again = useCallback(async () => {
    const [now, reach] = await Promise.all([readTeam(), readShops()])
    if (now.team) { const people = now.team.people; setTeam(now.team); setPerson((old) => old && (people.find((one) => one.id === old.id) ?? old)) }
    if (reach) setShops(reach)
  }, [])
  const say = (words: string) => { setPerson(null); setRole(null); setInviting(false); void load(); done(words) }
  const held = team?.held ?? (BUSINESSES || mayManage ? null : 'You do not have the right to change the team. Ask an owner.')

  const columns = useMemo<PlainColumn<Person>[]>(() => [
    { id: 'name', head: 'Person', grow: 1.4, min: 210, first: 'asc', by: (one) => one.name, phone: 'title', draw: (one) => <span className={p.name}><b className={one.on ? undefined : p.quiet}>{one.name}</b>{one.name !== one.email && <span className={`${p.sub} ${p.oneLine}`} title={one.email}>{one.email}</span>}</span> },
    { id: 'roles', head: 'May do', grow: 1.2, min: 170, by: (one) => one.roles.map((r) => r.name).join(), draw: (one) => <span className={p.facts}>{one.roles.length ? one.roles.map((r) => <Tag key={r.id} className={p.tag} tone={r.key === 'OWNER' ? 'info' : 'neutral'} title={r.name}>{r.name}</Tag>) : <span className={p.warn}>No role: nothing</span>}</span> },
    ...(BUSINESSES ? [{ id: 'shops', head: 'Shops', width: 130, help: 'Which accounts on Amazon, eBay, Shopify and Etsy this person reaches', draw: (one: Person) => (shops ? shopsWords(one, shops.access.find((a) => a.membershipId === one.id), shops.shops) : <span className={p.quiet}>—</span>) }]
      : [{ id: 'two', head: 'Two-step sign-in', width: 130, by: (one: Person) => Number(one.twoStep), draw: (one: Person) => (one.twoStep ? 'On' : <span className={p.warn}>Off</span>) }, { id: 'seen', head: 'Last sign-in', width: 130, by: (one: Person) => one.lastSeen, draw: (one: Person) => (one.lastSeen ? agoWords(new Date(one.lastSeen), new Date()) : <span className={p.quiet}>Never</span>) }]),
    { id: 'state', head: 'State', width: 120, by: (one) => Number(!one.on), phone: 'aside', draw: (one) => <Pill size="sm" dot tone={one.on ? 'success' : 'neutral'}>{one.on ? 'Works here' : 'Taken out'}</Pill> },
  ], [shops])
  const people = useMemo(() => team && team.people.filter((one) => finds(search, one.name, one.email, ...one.roles.map((r) => r.name))), [team, search])
  const inviteButton = <Button size="sm" variant="primary" heldReason={!team ? 'Reading the team…' : held} onClick={() => setInviting(true)}><UserPlus size={13} aria-hidden /> Invite a person</Button>

  return (
    <SettingsPage title="Team and access" subtitle="Who works here, and what each person may see and change." actions={inviteButton}>
      <div className={p.stack}>
        {error && <Banner tone={team ? 'warning' : 'danger'} title={team ? 'Could not read again' : 'The team could not be read'} action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>{error}{team && ' You see what was read before.'}</Banner>}
        {team?.held && <Banner tone="info">{team.held}</Banner>}
        {!team && !error && <Skeleton height={220} />}
        {team && <>
          <section id="set-members" className={c.part} aria-label="People">
            <PlainList label="People" noun={['person', 'people']} rows={people} of={team.people.length} rowId={(one) => one.id} columns={columns} onOpen={setPerson} opens="open what they may do"
              empty={<EmptyState title="Nobody found" action={<Button size="sm" onClick={() => setSearch('')}>Show everybody</Button>} />}
              search={team.people.length > 8 ? <Input type="search" size="sm" aria-label="Find a person" placeholder="Find a person" value={search} onChange={(e) => setSearch(e.target.value)} /> : undefined}
              tools={<span className={p.sub}>Your own two-step sign-in: <Link href="/settings/my-account?find=two-step">My account</Link></span>} />
          </section>
          {team.invitations.length > 0 && (
            <section id="set-invite" className={c.part} aria-label="Open invitations"><header><h3>Open invitations <small className={p.count}>{team.invitations.length}</small></h3></header>
              <Lines label="Open invitations">{team.invitations.map((one) => (
                <Line key={one.id} name={one.email} facts={<>{one.roles.map((r) => <Tag key={r} className={p.tag} title={r}>{r}</Tag>)}<span>can be used until {dateWords(new Date(one.endsAt))}</span></>}>
                  <Button size="sm" heldReason={held} onClick={() => setAsk({ title: `Take back the invitation for ${one.email}?`, verb: 'Take it back', words: 'The link stops working at once. You can invite them again.', run: async () => { const no = await takeBack(one.id); if (!no) say('The invitation is taken back.'); return no } })}>Take back…</Button>
                </Line>
              ))}</Lines>
            </section>
          )}
          <section id="set-roles" className={c.part} aria-label="Roles"><header><h3>Roles <small className={p.count}>{team.roles.length}</small></h3><Button size="sm" heldReason={held} onClick={() => setRole({ role: null })}><Plus size={13} aria-hidden /> New role</Button></header>
            <Lines label="Roles">{team.roles.map((one) => (
              <Line key={one.id} name={one.name} sub={[one.system && 'Built-in role', roleWords(one)].filter(Boolean).join(' · ')} facts={<><span>{rightsWords(one)}</span><span>{one.people} {one.people === 1 ? 'person' : 'people'}</span></>}>
                <Button size="sm" onClick={() => setRole({ role: one })}>{one.owner || (one.system && BUSINESSES) || held ? 'Look' : 'Change…'}</Button>
                {!one.system && !BUSINESSES && <Button size="sm" heldReason={held ?? roleDeleteHeld(one)} onClick={() => setAsk({ title: `Delete the role “${one.name}”?`, verb: 'Delete', words: 'Nobody has it, so nobody loses a right.', run: async () => { const no = await deleteRole(one); if (!no) say(`The role “${one.name}” is deleted.`); return no } })}>Delete…</Button>}
              </Line>
            ))}</Lines>
          </section>
          {BUSINESSES && seesApps && <ConnectedApps scope="business" headingLevel={3} />}
        </>}
      </div>
      {team && <PersonWindow person={person} team={team} held={held} shops={shops} onClose={() => setPerson(null)} onAgain={again} onSaved={say} onAsk={(next) => { setPerson(null); setAsk(next) }} />}
      {team && <InviteWindow open={inviting} roles={team.roles} onClose={() => setInviting(false)} onDone={(email, link, words) => { setInviting(false); void load(); if (link) setOnce({ title: `The invitation for ${email}`, words, secret: link }); else done(`The invitation for ${email} is made.`) }} />}
      {team && <RoleWindow open={role} roles={team.roles} held={held} onClose={() => setRole(null)} onAgain={again} onSaved={say} />}
      <AskWindow ask={ask} onClose={() => setAsk(null)} />
      <OnceWindow once={once} onClose={() => setOnce(null)} />
    </SettingsPage>
  )
}

const RoleTicks = ({ roles, picked, disabled, onChange }: { roles: readonly Role[]; picked: readonly string[]; disabled?: boolean; onChange: (ids: string[]) => void }) => (
  <div className={c.ticks} role="group" aria-label="Roles">{roles.map((one) => <Checkbox key={one.id} disabled={disabled} checked={picked.includes(one.id)} onChange={() => onChange(picked.includes(one.id) ? picked.filter((id) => id !== one.id) : [...picked, one.id])} label={<><b>{one.name}</b> <span className={p.sub}>{roleWords(one) || rightsWords(one)}</span></>} />)}</div>
)

function PersonWindow({ person, team, held, shops, onClose, onAgain, onSaved, onAsk }: { person: Person | null; team: Team; held: string | null; shops: { shops: Shop[]; access: ShopAccess[] } | null; onClose: () => void; onAgain: () => Promise<void>; onSaved: (words: string) => void; onAsk: (ask: Ask) => void }) {
  const [ids, setIds] = useState<string[]>([]), [asked, setAsked] = useState<{ some: boolean; reach: readonly string[]; seen: ShopAccess | undefined } | null>(null), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  const access = person ? shops?.access.find((one) => one.membershipId === person.id) : undefined
  // Only another person starts the window afresh: read again for the same one (`onAgain`), the ticks and the words of the refusal stay.
  useEffect(() => { if (person) { setIds(person.roles.map((one) => one.id)); setAsked(null); setProblem(null) } }, [person?.id])
  if (!person) return null
  const roles = team.roles.filter((one) => ids.includes(one.id)), owner = roles.some((one) => one.owner), sorted = (list: readonly string[]) => [...list].sort().join()
  // What the person may reach today, until somebody presses here: the shops can be read after the window is open.
  const { some, reach, changed } = reachOf(access, asked)
  // The first press says what stood here: the list behind the window can be read again after it.
  const ask = (next: { some: boolean; reach: readonly string[] }) => setAsked((was) => ({ ...next, seen: was ? was.seen : access }))
  const rolesNew = sorted(ids) !== sorted(person.roles.map((one) => one.id)), shopsNew = shops !== null && !owner && changed
  const why = busy ? 'Saving…' : held ?? accessHeld(team, person, { on: person.on, roleIds: ids }) ?? (rolesNew || shopsNew ? null : 'Nothing is changed yet.')
  const outHeld = held ?? accessHeld(team, person, { on: !person.on, roleIds: person.roles.map((one) => one.id) })
  const save = async () => {
    if (why) return
    setBusy(true); setProblem(null)
    let no = rolesNew ? await saveAccess(person, { on: person.on, roles }) : null
    if (!no && shopsNew) {
      const refused = await saveShops(person, some, reach, asked?.seen)
      if (refused) {
        no = rolesNew ? `The roles are saved, the shops are not. ${refused.words}` : refused.words
        // The roles have a new version now, or somebody else changed the shops: the window shows what stands.
        if (rolesNew || refused.old) await onAgain()
        if (refused.old) setAsked(null)
      }
    }
    setBusy(false)
    if (no) setProblem(no); else onSaved(`${person.name}: saved. It counts from their next click.`)
  }
  const flip = () => onAsk({
    title: person.on ? `Take ${person.name} out?` : `Let ${person.name} in again?`, verb: person.on ? 'Take out' : 'Let in', calm: !person.on,
    words: person.on ? `They cannot open ${BUSINESSES ? 'this business' : 'Nexus'} any more, and are signed out. What they did stays, and you can let them in again.` : 'They get the same roles as before.',
    run: async () => { const no = await saveAccess(person, { on: !person.on, roles: team.roles.filter((one) => person.roles.some((r) => r.id === one.id)) }); if (!no) onSaved(person.on ? `${person.name} is taken out.` : `${person.name} is in again.`); return no },
  })
  return (
    <Modal open onClose={onClose} size="md" busy={busy} title={person.name} subtitle={person.email}
      footer={<><Button heldReason={outHeld} onClick={flip}>{person.on ? 'Take out…' : 'Let in again…'}</Button><span className="grow" /><Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={why} onClick={() => void save()}>Save</Button></>}>
      <div className={p.stack}>
        {problem && <Banner tone="danger" title="Not saved">{problem}</Banner>}
        <h3 className={c.head}>May do <small className={p.count}>all rights of the ticked roles together</small></h3>
        <RoleTicks roles={team.roles} picked={ids} disabled={held !== null || busy} onChange={setIds} />
        {BUSINESSES && <><h3 className={c.head}>Shops</h3>
          {owner ? <p className={p.note}>An owner reaches every shop.</p> : !shops ? <p className={p.note}>{held ? 'Only an owner sees this.' : 'The shops could not be read, so they stay as they are.'}</p> : <>
            <SegmentedControl ariaLabel="Which shops" options={[{ value: 'all', label: 'All shops' }, { value: 'some', label: 'Only these' }]} value={some ? 'some' : 'all'} onChange={(value) => ask({ some: value === 'some', reach })} />
            {some && <div className={c.ticks} role="group" aria-label="Shops">{shops.shops.map((one) => <Checkbox key={one.id} checked={reach.includes(one.id)} label={shopWords(one)} onChange={() => ask({ some, reach: reach.includes(one.id) ? reach.filter((id) => id !== one.id) : [...reach, one.id] })} />)}{reach.length === 0 && <p className={`${p.note} ${p.warn}`}>Nothing is ticked: this person reaches no shop.</p>}</div>}
          </>}</>}
        {!BUSINESSES && <div className={s.row}>
          <Button size="sm" heldReason={held} onClick={() => onAsk({ title: `Sign ${person.name} out everywhere?`, verb: 'Sign out', calm: true, words: 'On every device. They can sign in again at once.', run: async () => { const no = await signOutEverywhere(person); if (!no) onSaved(`${person.name} is signed out everywhere.`); return no } })}><LogOut size={13} aria-hidden /> Sign out everywhere…</Button>
          {person.twoStep && <Button size="sm" heldReason={held} onClick={() => onAsk({ title: `Switch two-step sign-in off for ${person.name}?`, verb: 'Switch off', words: 'For somebody who lost the phone. They sign in with the password alone, and should switch it on again.', run: async () => { const no = await resetTwoStep(person); if (!no) onSaved(`Two-step sign-in is off for ${person.name}.`); return no } })}><ShieldOff size={13} aria-hidden /> Lost their phone…</Button>}
        </div>}
      </div>
    </Modal>
  )
}

function InviteWindow({ open, roles, onClose, onDone }: { open: boolean; roles: readonly Role[]; onClose: () => void; onDone: (email: string, link: string | null, words: string) => void }) {
  const [email, setEmail] = useState(''), [ids, setIds] = useState<string[]>([]), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), why = busy ? 'One moment…' : inviteHeld(email, ids)
  useEffect(() => { if (open) { setEmail(''); setIds([]); setProblem(null) } }, [open])
  const go = async () => {
    if (why) return
    setBusy(true); setProblem(null)
    const { link, words, error } = await invite(email.trim(), roles.filter((one) => ids.includes(one.id)))
    setBusy(false)
    if (error) setProblem(error); else onDone(email.trim(), link, words)
  }
  return (
    <Modal open={open} onClose={onClose} size="md" busy={busy} title="Invite a person" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={why} onClick={() => void go()}>Make the invitation</Button></>}>
      <div className={p.stack}>
        {problem && <Banner tone="danger" title="No invitation was made">{problem}</Banner>}
        <Field label="E-mail address"><Input data-autofocus type="email" autoComplete="off" maxLength={254} value={email} placeholder="name@company.example" onChange={(e) => setEmail(e.target.value)} /></Field>
        {/* Without businesses an invitation carries exactly one role. */}
        <RoleTicks roles={roles} picked={ids} disabled={busy} onChange={(next) => setIds(BUSINESSES ? next : next.slice(-1))} />
        <p className={p.note}>{BUSINESSES ? 'You get a link and send it to them yourself.' : 'You get a link. When Nexus can send mails, they get it by mail too.'}</p>
      </div>
    </Modal>
  )
}

function RoleWindow({ open, roles, held, onClose, onAgain, onSaved }: { open: { role: Role | null } | null; roles: readonly Role[]; held: string | null; onClose: () => void; onAgain: () => Promise<void>; onSaved: (words: string) => void }) {
  const [name, setName] = useState(''), [words, setWords] = useState(''), [rights, setRights] = useState<string[]>([]), [search, setSearch] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null)
  const role = open?.role ?? null, look = held !== null || !!role?.owner || (!!role?.system && BUSINESSES), all = !!role?.owner
  useEffect(() => { if (open) { setName(open.role?.name ?? ''); setWords(open.role?.description ?? ''); setRights(open.role?.permissions ?? []); setSearch(''); setProblem(null) } }, [open])
  const why = busy ? 'Saving…' : roleHeld(role, { name, description: words, permissions: rights }), groups = useMemo(() => rightGroups(search), [search])
  const flip = (keys: readonly string[], on: boolean) => setRights((old) => (on ? [...new Set([...old, ...keys])] : old.filter((one) => !keys.includes(one))))
  const save = async () => {
    if (why || look) return
    setBusy(true); setProblem(null)
    const no = await saveRole(role, { name: name.trim(), description: words.trim(), permissions: rights })
    setBusy(false)
    if (!no) onSaved(`The role “${name.trim()}” is saved.`)
    else if (no.old) { setProblem('Somebody changed this role after you opened it. Close this window and open the role again: then you see what stands now.'); void onAgain() } else setProblem(no.words)
  }
  return (
    <Modal open={open !== null} onClose={onClose} size="xl" busy={busy} title={role ? `${look ? 'Role' : 'Change the role'} “${role.name}”` : 'New role'} subtitle={role?.people ? `${role.people} ${role.people === 1 ? 'person has' : 'people have'} it. A change counts for all of them.` : undefined}
      footer={look ? <Button onClick={onClose}>Close</Button> : <><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={why} onClick={() => void save()}>Save</Button></>}>
      <div className={p.stack}>
        {problem && <Banner tone="danger" title="Not saved">{problem}</Banner>}
        {look && role && <Banner tone="info">{role.owner ? 'An owner has every right, always. This role cannot be changed.' : held ?? 'A built-in role stays as it is. Make a new role and start from this one.'}</Banner>}
        <div className={p.pair}>
          <Field label="Name"><Input data-autofocus={look ? undefined : true} value={name} maxLength={80} readOnly={look} onChange={(e) => setName(e.target.value)} /></Field>
          {role ? <Field label="What it is for"><Input value={words} maxLength={500} readOnly={look} onChange={(e) => setWords(e.target.value)} /></Field>
            : <Field label="Start from" hint="Its ticks come in; then change them."><Listbox ariaLabel="Start from" width="100%" value="" placeholder="An empty role" onChange={(id) => setRights(roles.find((one) => one.id === id)?.permissions ?? [])} options={roles.filter((one) => !one.owner).map((one) => ({ value: one.id, label: one.name }))} /></Field>}
          {!role && <div className={p.wide}><Field label="What it is for"><Input value={words} maxLength={500} onChange={(e) => setWords(e.target.value)} /></Field></div>}
        </div>
        <div className={p.above}><Input type="search" size="sm" fieldClassName={p.search} aria-label="Find a right" placeholder="Find a right" value={search} onChange={(e) => setSearch(e.target.value)} /><span className={p.count}>{all ? 'every right' : `${rights.length} ticked`}</span></div>
        <div className={c.rights}>{groups.map((group) => { const keys = group.items.map((one) => one.key), full = all || keys.every((key) => rights.includes(key)); return (
          <section key={group.id} aria-label={group.label}>
            <header><b>{group.label}</b> {group.what && <span className={p.sub}>{group.what}</span>}{!look && <Button size="xs" variant="link" onClick={() => flip(keys, !full)}><SteadyWords now={full ? 'None' : 'All'} all={['None', 'All']} /></Button>}</header>
            {group.items.map((one) => <Checkbox key={one.key} label={one.label} checked={all || rights.includes(one.key)} disabled={look || busy} onChange={(e) => flip([one.key], e.target.checked)} />)}
          </section>
        ) })}{groups.length === 0 && <p className={p.note}>No right has this name.</p>}</div>
      </div>
    </Modal>
  )
}
