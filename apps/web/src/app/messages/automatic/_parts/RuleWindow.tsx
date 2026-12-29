'use client'

/**
 * Messages › Automatic — one message as ONE plain sentence: change the parts in the boxes. At the right: what it does to a
 * real open order, and which orders of the last 7 days it would ask, with the reason when not. "Test run" asks the server
 * the engine's own questions with the words as they stand here; it writes and sends nothing.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Ban, Check, FlaskConical, MessageSquareText, Package, PackageCheck, PauseCircle, ShoppingCart, Undo2 } from 'lucide-react'
import { RULE_KIND_WORDS, RULE_KINDS, type AutomationView, type RuleKind, type RuleView, type TestRunView, type TextsRow } from '@nexus/shared/messages'
import { Listbox, Modal, useToast } from '@/design-system/components'
import { Button, FilterChip, Input, SegmentedControl, Skeleton, Tag, Toggle, TokenChip, Tooltip } from '@/design-system/primitives'
import { useFootStays } from '../../../_shared/foot-stays/footStays'
import { send } from '../../_lib/api'
import { momentWords } from '../../_lib/timeWords'
import { ChannelMark } from '../../_parts/ChannelMark'
import { ASK_WORDS, channelsOf, delayWords, MODE_WORDS, plural, ruleChanges, ruleProblem, testInput, waits, WHEN_WORDS } from './automaticModel'
import { auto, useOffer } from './useAutomatic'
import s from './ruleWindow.module.css'

const option = (value: string, label: string) => ({ value, label })
const HOURS = Array.from({ length: 25 }, (_, hour) => hour)
const clock = (hour: number) => `${String(hour).padStart(2, '0')}:00`
const DELAYS: Record<RuleKind, number[]> = { SIZE_CHECK: [0, 15, 30, 60], ADDRESS_CHECK: [0, 15, 30, 60], ORDER_RECEIVED: [0, 15, 60], AFTER_DELIVERY: [1440, 2 * 1440, 3 * 1440, 5 * 1440, 7 * 1440] }
const CAPS = [5, 10, 20, 50, 100, 200]
const withNow = (list: number[], now: number) => (list.includes(now) ? list : [...list, now].sort((a, b) => a - b))

export interface RuleWindowProps {
  /** null = a new message. */
  rule: RuleView | null
  view: AutomationView
  /** The product lines, to pick one by name. */
  lines: readonly TextsRow[]
  now: Date
  held: string | null
  narrow: boolean
  onClose: () => void
  onSaved: () => Promise<void>
  /** Opens the window again with what was typed. */
  onAgain: (draft: RuleView) => void
  draft?: RuleView | null
}

export function RuleWindow({ rule, view, lines, now, held, narrow, onClose, onSaved, onAgain, draft: kept }: RuleWindowProps) {
  const { toast } = useToast()
  const offer = useOffer()
  const start = useMemo<RuleView>(() => rule ?? newRule(view, 'SIZE_CHECK'), [rule, view])
  // The page behind reads itself again; the window keeps the version it was opened with.
  const [before] = useState(start)
  const [draft, setDraft] = useState<RuleView>(kept ?? start)
  const [busy, setBusy] = useState(false)
  // What went wrong stands in the foot of the window until the next press: a short note in the corner lay over the choices there.
  const [wrong, setWrong] = useState<string | null>(null)
  const foot = useFootStays<HTMLParagraphElement>(wrong)
  const [test, setTest] = useState<{ view: TestRunView | null; error: string | null; busy: boolean }>({ view: null, error: null, busy: true })
  const set = (change: Partial<RuleView>) => setDraft((now) => ({ ...now, ...change }))
  const changes = ruleChanges(before, draft)
  const changed = !rule || Object.keys(changes).length > 0
  const problem = ruleProblem(draft)
  const { scope } = draft
  const turn = useRef(0)

  const runTest = useCallback(async (of: RuleView) => {
    const mine = ++turn.current
    setTest((was) => ({ ...was, busy: true }))
    const answer = await send<TestRunView>('POST', auto.test(rule?.id ?? `new:${of.kind}`), testInput(of))
    if (mine === turn.current) setTest({ view: answer.data, error: answer.error, busy: false })
  }, [rule])
  useEffect(() => { void runTest(draft) /* once, when the window opens */ }, [runTest]) // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setBusy(true); setWrong(null)
    const answer = rule ? await send<{ id: string }>('PATCH', auto.rule(rule.id), { version: before.version, ...changes }) : await send<{ id: string }>('POST', auto.rules, { ...draft, isOn: false })
    setBusy(false)
    if (!answer.data) {
      if (answer.code === 'VERSION') { toast(`Not saved. ${answer.error}`, 'danger', { duration: 7_000 }); await onSaved(); onClose() } else setWrong(`Not saved. ${answer.error}`)
      return
    }
    await onSaved()
    onClose()
    if (!rule) toast(`Saved: ${draft.name}. It is off: switch it on in the list.`, 'success', { duration: 7_000 })
    else offer(`Saved: ${draft.name}. It works from the next order on.`, async () => { const back = await send('POST', auto.back(answer.data.id), { version: before.version + 1 }); await onSaved(); return back.error })
  }
  const close = () => { onClose(); if (rule ? changed : draft !== start) toast(<span>Your changes are not saved. <Button size="sm" variant="quiet" onClick={() => onAgain(draft)}>Open again</Button></span>, 'info', { duration: 10_000 }) }
  const goBack = async () => {
    setBusy(true); setWrong(null)
    const answer = await send('POST', auto.back(rule!.id), { version: before.version })
    setBusy(false)
    if (answer.error) { setWrong(answer.error); return }
    await onSaved(); onClose(); toast('The version before the last change is back.', 'success')
  }

  const types = view.choices?.types ?? []
  const families = view.choices?.families ?? []
  const named = new Map(lines.filter((l) => l.level === 'LINE').map((l) => [l.targetId, l.name]))
  const picked = [
    ...scope.types.map((id) => ({ key: `type:${id}`, name: types.find((t) => t.id === id)?.name ?? id, off: () => set({ scope: { ...scope, types: scope.types.filter((x) => x !== id) } }) })),
    ...scope.familyIds.map((id) => ({ key: `family:${id}`, name: families.find((f) => f.id === id)?.name ?? 'A family', off: () => set({ scope: { ...scope, familyIds: scope.familyIds.filter((x) => x !== id) } }) })),
    ...scope.lineIds.map((id) => ({ key: `line:${id}`, name: named.get(id) ?? 'One product', off: () => set({ scope: { ...scope, lineIds: scope.lineIds.filter((x) => x !== id) } }) })),
  ]
  const more = [
    ...types.filter((t) => !scope.types.includes(t.id)).map((t) => option(`type:${t.id}`, `${t.name} (${t.lines})`)), ...families.filter((f) => !scope.familyIds.includes(f.id)).map((f) => option(`family:${f.id}`, `Family ${f.name} (${f.lines})`)),
    ...[...named].filter(([id]) => !scope.lineIds.includes(id)).map(([id, name]) => option(`line:${id}`, name)),
  ]
  const add = (value: string) => {
    if (value === 'all') { set({ scope: { ...scope, all: true } }); return }
    const [kind, ...rest] = value.split(':')
    const id = rest.join(':')
    set({ scope: { ...scope, ...(kind === 'type' ? { types: [...scope.types, id] } : kind === 'family' ? { familyIds: [...scope.familyIds, id] } : { lineIds: [...scope.lineIds, id] }) } })
  }
  const kind = draft.kind
  // On a page that sends by itself a message still needs an owner's yes of its own.
  const alone = !!rule?.alone?.yes
  const pageMode = view.state.mode === 'SEND' && !alone ? 'by itself after an owner’s yes' : MODE_WORDS[view.state.mode].toLowerCase()

  return (
    <Modal open onClose={close} size="xxl" initialFocus="dialog" title={rule ? before.name : 'New message'} subtitle={alone ? 'It goes to buyers by itself now. After a change it writes drafts again, until an owner reads them and says yes.' : 'Read it like a sentence. Change the parts in the boxes.'}
      footer={(
        <div className={s.foot}>
          <p ref={foot} className={s.wrong} role="alert">{wrong}</p>
          <span className={s.modeLabel}>This message</span>
          <SegmentedControl size="sm" touch={narrow} ariaLabel="How automatic is this message" overflow="scroll" value={draft.mode} onChange={(mode) => set({ mode: mode as RuleView['mode'] })}
            options={[{ value: 'INHERIT', label: `As the page: ${pageMode}` }, { value: 'DRAFT', label: 'Drafts first' }]} />
          <span className={s.grow} />
          {rule && rule.version > 1 && <Button touch={narrow} variant="quiet" heldReason={held ?? (busy ? 'One moment…' : null)} onClick={() => void goBack()}><Undo2 size={14} aria-hidden />Go back one version</Button>}
          <Button touch={narrow} heldReason={test.busy ? 'The test runs.' : problem} onClick={() => void runTest(draft)}><FlaskConical size={15} aria-hidden />Test run</Button>
          <Button touch={narrow} onClick={close}>Cancel</Button>
          <Button touch={narrow} variant="primary" heldReason={held ?? problem ?? (busy ? 'One moment…' : !changed ? 'Nothing is changed.' : null)} onClick={() => void save()}>Save</Button>
        </div>
      )}
    >
      <div className={s.body}>
        <ol className={s.sentence}>
          {!rule && <li><span className={s.word}>Name</span><div className={s.line}><Input {...(narrow ? { touch: true } : { size: 'sm' })} value={draft.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} aria-label="Name of the message" fieldClassName={s.name} /></div></li>}
          <li><span className={s.word}>When</span><div className={s.line}>
            <b>{WHEN_WORDS[kind]}</b>
            <Listbox size={narrow ? 'md' : 'sm'} ariaLabel="How much later" value={String(draft.delayMinutes)} onChange={(v) => set({ delayMinutes: Number(v) })} width={128} options={withNow(DELAYS[kind], draft.delayMinutes).map((m) => option(String(m), delayWords(m)))} />
            <span>on</span>
            {channelsOf(draft).map((c) => c.state === 'no'
              ? <Tooltip key={c.channel} label={c.why!} portal><span className={s.cannot} tabIndex={0}><Ban size={12} aria-hidden />{c.name}</span></Tooltip>
              : <FilterChip key={c.channel} pressed={c.state === 'yes'} onClick={() => set({ channels: c.state === 'yes' ? draft.channels.filter((x) => x !== c.channel) : [...draft.channels, c.channel] })}>{c.name}</FilterChip>)}
          </div><p>{kind === 'AFTER_DELIVERY' ? 'Only when the carrier or the channel says it was delivered.' : 'Only orders we ship. When Amazon ships, Amazon forbids the question.'}</p></li>
          <li><span className={s.word}>for</span><div className={s.line}>
            {scope.all ? <TokenChip onRemove={() => set({ scope: { ...scope, all: false } })} removeLabel="Pick products instead">All products</TokenChip> : picked.map((p) => <TokenChip key={p.key} onRemove={p.off} removeLabel={`Take ${p.name} out`}>{p.name}</TokenChip>)}
            {!scope.all && <Listbox size={narrow ? 'md' : 'sm'} ariaLabel="Add products" placeholder="Add products" value="" onChange={(v) => v && add(v)} width={148} searchable searchPlaceholder="Type, family or product" options={[option('all', 'All products'), ...more]} />}
            {kind === 'SIZE_CHECK' && <label className={s.toggle}><Toggle size="sm" checked={draft.twoSizes} onChange={(twoSizes) => set({ twoSizes })} aria-label="Also every order with 2 sizes of one product" />and orders with 2 sizes of one product</label>}
          </div><p>{scope.types.length || scope.familyIds.length || scope.all ? 'A new product comes in by itself.' : 'Only what you pick here.'}{scope.never.length > 0 && ` Never for ${plural(scope.never.length, 'product')}.`}</p></li>
          <li><span className={s.word}>ask</span><div className={s.line}>
            {rule ? <b>{ASK_WORDS[kind]}</b> : <Listbox size={narrow ? 'md' : 'sm'} ariaLabel="What to ask" value={kind} onChange={(v) => setDraft(newRule(view, v as RuleKind))} width={236} options={RULE_KINDS.map((k) => option(k, ASK_WORDS[k]))} />}
            <span>in the buyer’s language, with the text of the product.</span>
          </div>{!!rule?.missing && <p data-warn="">{plural(rule.missing, 'text is', 'texts are')} missing. Nexus asks nobody in a language without words.</p>}</li>
          {waits(kind) && <li><span className={s.word}>Hold</span><div className={s.line}>
            <span>the parcel until</span><Listbox size={narrow ? 'md' : 'sm'} ariaLabel="How long before the ship-by time" value={String(draft.waitHours ?? 2)} onChange={(v) => set({ waitHours: Number(v) })} width={104} options={[2, 6, 12].map((h) => option(String(h), `${h} hours`))} /><span>before the ship-by time.</span>
          </div><p>Never later: no order is late because of a question.</p></li>}
          <li><span className={s.word}>Then</span><div className={s.answers}>
            {kind === 'SIZE_CHECK' && <><div><Tag tone="success">Size is right</Tag><span>you press Release, and it ships</span></div><div><Tag tone="info">Another size</Tag><span>you see the size card in the chat</span></div></>}
            {!waits(kind) ? <div><Tag tone="info">An answer</Tag><span>you see it in the chats</span></div> : <>
              {kind === 'ADDRESS_CHECK' && <div><Tag tone="info">An answer</Tag><span>you change the address, then press Release</span></div>}
              <div><Tag tone="neutral">No answer</Tag><Listbox size={narrow ? 'md' : 'sm'} ariaLabel="If nobody answers" value={draft.onSilence} onChange={(v) => set({ onSilence: v as RuleView['onSilence'] })} width={232} options={[option('SHIP', 'it ships as ordered'), option('TELL_ME', 'it ships, and the chat tells me')]} /></div>
            </>}
          </div></li>
          <li><span className={s.word}>Never</span><div className={s.line}>
            <span className={s.cannot}><Ban size={12} aria-hidden />Amazon ships it</span><span className={s.cannot}><Ban size={12} aria-hidden />Buyer wants no messages</span>
            {([...(kind === 'SIZE_CHECK' ? [['SIZE_BEFORE', 'Bought this size before']] : []), ['COMPANY', 'Company orders']] as [string, string][]).map(([id, words]) => <FilterChip key={id} pressed={draft.skipWhen.includes(id)} onClick={() => set({ skipWhen: draft.skipWhen.includes(id) ? draft.skipWhen.filter((x) => x !== id) : [...draft.skipWhen, id] })}>{words}</FilterChip>)}
          </div></li>
          <li><span className={s.word}>Only</span><div className={s.line}>
            <span>from</span><Listbox size={narrow ? 'md' : 'sm'} ariaLabel="First hour" value={String(draft.sendFrom)} onChange={(v) => set({ sendFrom: Number(v) })} width={84} options={HOURS.slice(0, 24).map((h) => option(String(h), clock(h)))} />
            <span>to</span><Listbox size={narrow ? 'md' : 'sm'} ariaLabel="Last hour" value={String(draft.sendTo)} onChange={(v) => set({ sendTo: Number(v) })} width={84} options={HOURS.slice(1).map((h) => option(String(h), clock(h)))} />
            <span>where the buyer lives, at most</span><Listbox size={narrow ? 'md' : 'sm'} ariaLabel="At most in one day" value={String(draft.dailyCap)} onChange={(v) => set({ dailyCap: Number(v) })} width={78} options={withNow(CAPS, draft.dailyCap).map((n) => option(String(n), String(n)))} /><span>a day.</span>
          </div></li>
        </ol>
        <Side test={test} now={now} rule={draft} sends={alone} />
      </div>
    </Modal>
  )
}

/** A new message of a kind: the values of the stored one of that kind are a good start, its products are not. */
function newRule(view: AutomationView, kind: RuleKind): RuleView {
  const like = view.rules.find((r) => r.kind === kind)!
  const taken = new Set(view.rules.map((r) => r.name))
  const base = `${RULE_KIND_WORDS[kind]} 2`
  let name = base
  for (let n = 3; taken.has(name); n++) name = `${RULE_KIND_WORDS[kind]} ${n}`
  return { ...like, id: '', name, isOn: false, mode: 'INHERIT', version: 0, scope: { all: false, types: [], familyIds: [], lineIds: [], productIds: [], never: [] }, twoSizes: false, numbers: { sent: 0, answered: 0, changed: 0 }, missing: 0 }
}

function Side({ test, now, rule, sends }: { test: { view: TestRunView | null; error: string | null; busy: boolean }; now: Date; rule: RuleView; sends: boolean }) {
  const { view, error, busy } = test
  const example = view?.example
  const others = view?.orders.slice(0, 6) ?? []
  return (
    <aside className={s.side} aria-label="What it does" aria-busy={busy}>
      {!view && busy ? <Skeleton height={300} radius={8} /> : error && !view ? <p className={s.quiet} role="alert">{error}</p> : <>
        <h3>{example ? `What it does: ${example.buyer}` : 'What it does'}</h3>
        {example ? (
          <ol className={s.time}>
            <li><i><ShoppingCart size={13} aria-hidden /></i><span><b>{momentWords(example.paidAt, now)}</b> {rule.kind === 'AFTER_DELIVERY' ? 'the parcel arrives' : 'pays'}{example.product ? `: ${example.product}` : ''}</span></li>
            <li><i data-on=""><MessageSquareText size={13} aria-hidden /></i><span><b>{momentWords(example.askAt, now)}</b> {sends ? 'gets the message' : 'a draft is ready. It goes after your yes'}</span></li>
            {example.waitUntil && <><li><i data-on=""><PauseCircle size={13} aria-hidden /></i><span>The parcel waits for the answer</span></li><li><i><PackageCheck size={13} aria-hidden /></i><span><b>{momentWords(example.waitUntil, now)}</b> the wait ends by itself</span></li></>}
            {example.shipBy && rule.kind !== 'AFTER_DELIVERY' && <li><i><Package size={13} aria-hidden /></i><span><b>{momentWords(example.shipBy, now)}</b> ship-by time</span></li>}
          </ol>
        ) : <p className={s.quiet}>No order of the last 7 days would be asked now.</p>}
        <h3>Orders of the last 7 days</h3>
        <p className={s.quiet} role="status">{view ? `${view.asked} of ${plural(view.looked, 'order')} would be asked.` : ''} Nothing was sent. An order Nexus looked at once is not asked again.</p>
        {others.length > 0 && <ul className={s.orders}>{others.map((o) => <li key={o.orderId}>{o.asked ? <Check size={14} data-yes="" aria-label="asked" /> : <Ban size={14} aria-label="not asked" />}<span><b>{o.buyer}</b> <ChannelMark channel={o.channel} market={o.market} /><em>{o.asked ? o.product ?? o.words : `Not asked. ${o.words}`}</em></span></li>)}</ul>}
      </>}
      <p className={s.back}><Undo2 size={13} aria-hidden />Every change can go back one version.</p>
    </aside>
  )
}
