'use client'

/**
 * Settings › Data and privacy: a copy of the data, how long Nexus keeps things, the requests of buyers, the agreements, and what hangs on
 * your own sign-in. New build of 25 December 2026. Every action of the page before is here; what switches nothing is locked and told, and
 * the page says what a copy does NOT hold. A mail about an eBay deletion request leads here: "Requests of buyers" says what happens.
 */
import { useCallback, useMemo, useState } from 'react'
import { Download, FileDown } from 'lucide-react'
import { Banner, Field, SummaryTable } from '@/design-system/components'
import { Button, Input, Pill, Skeleton } from '@/design-system/primitives'
import { fileUrl } from '@/lib/file-url'
import Link from '@/lib/workspaces/Link'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { send, useRead } from '../../channels/_lib/api'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { partStyles as p } from '../_parts/Lines'
import { useSettingsForm } from '../_shell/SettingsSaveBar'
import { NotInUse, SetCard, SettingsPage, settingsStyles as s } from '../_shell/SettingsShell'
import { changedKeys, consentWords, daysProblem, DOCUMENTS, DOES_NOTHING, draftOf, exportState, hangsWords, IN_THE_COPY, LIMITS, NO_EFFECT, NOT_IN_THE_COPY, VERSION, WORKS, type AccountPreview, type Consents, type Draft, type ExportRow, type Retention } from './privacyModel'
import c from './privacy.module.css'

const PATH = '/settings/privacy'
const NotRead = ({ what, error, again }: { what: string; error: string; again: () => void }) => <Banner tone="danger" title={`${what} could not be read`} action={<Button size="sm" onClick={again}>Try again</Button>}>{error}</Banner>

export default function PrivacyClient() {
  return (
    <SettingsPage title="Data and privacy" subtitle="A copy of your data, how long Nexus keeps things, and requests of buyers.">
      <div className={c.two}>
        <div className={p.stack}><Copies /><BuyerRequests /></div>
        <div className={p.stack}><Keep /><Agreements /><MySignIn /></div>
      </div>
    </SettingsPage>
  )
}

function Copies() {
  const list = useRead<{ exports: ExportRow[] }>(`${PATH}/exports`), { done, failed } = useUndo(false), [busy, setBusy] = useState(false), now = new Date()
  const make = async () => {
    setBusy(true)
    const { error } = await send('POST', `${PATH}/export`, { scope: ['all'], format: 'json' })
    setBusy(false); void list.reload()
    if (error) failed(error); else done('The copy is ready. It stands in the list.')
  }
  return (
    <SetCard id="export" title="A copy of your data" action={<Button size="sm" variant="primary" heldReason={busy ? 'It is being made…' : null} onClick={() => void make()}><FileDown size={13} aria-hidden /> <SteadyWords now={busy ? 'Making it…' : 'Make a copy'} all={['Making it…', 'Make a copy']} /></Button>}>
      <p className={s.note}>One file (JSON) with {IN_THE_COPY}. {LIMITS} Passwords and secrets are never in it.</p>
      <p className={s.note}><b>Not in it:</b> {NOT_IN_THE_COPY}.</p>
      {list.error && <NotRead what="The copies" error={list.error} again={() => void list.reload()} />}
      {list.loading && !list.error && <Skeleton height={80} />}
      {list.data?.exports.length === 0 && <p className={s.note}>No copy was made yet.</p>}
      <ul className={s.lines}>{list.data?.exports.map((row) => { const state = exportState(row, now); return (
        <li key={row.id}>
          <span><b><Pill size="sm" dot tone={state.tone}>{state.label}</Pill></b><small>{state.words}</small></span>
          {state.canLoad && <Button size="sm" asChild><a href={fileUrl(row.downloadUrl!)} target="_blank" rel="noopener noreferrer" title="The file is made new at this moment, with the data of now"><Download size={13} aria-hidden /> Download</a></Button>}
        </li>
      ) })}</ul>
    </SetCard>
  )
}

function Keep() {
  const read = useRead<Retention>(`${PATH}/retention`), { done } = useUndo(false), [draft, setDraft] = useState<Draft | null>(null), r = read.data
  const now = draft ?? (r && draftOf(r.policies, r.defaults)), changed = useMemo(() => (r && draft ? changedKeys(draft, r) : []), [draft, r])
  const wrong = r && now ? WORKS.find(({ key }) => daysProblem(now[key], r.floors[key], r.ceilings[key])) : undefined
  const save = useCallback(async () => {
    if (!draft) return
    const { data, error } = await send<{ policies: Record<string, number> }>('PATCH', `${PATH}/retention`, { policies: Object.fromEntries(changed.map((key) => [key, Number(draft[key])])) })
    if (!data) throw new Error(error)
    read.set((old) => ({ ...old, policies: data.policies })); setDraft(null)
    done('Saved. It counts from tonight.')
  }, [draft, changed, read, done])
  const discard = useCallback(() => setDraft(null), [])
  useSettingsForm(useMemo(() => ({ id: 'settings/privacy', isDirty: changed.length > 0, count: changed.length, held: wrong ? `“${wrong.label}” needs another number.` : null, onSave: save, onDiscard: discard }), [changed.length, wrong, save, discard]))
  const usual = r && now && WORKS.some(({ key }) => now[key] !== String(r.defaults[key]))
  return (
    <SetCard id="keep" title="How long Nexus keeps things" action={usual ? <Button size="sm" variant="quiet" onClick={() => setDraft(draftOf(r.defaults, r.defaults))}>Put the usual numbers in</Button> : undefined}>
      {read.error && !r && <NotRead what="The limits" error={read.error} again={() => void read.reload()} />}
      {read.loading && !read.error && <Skeleton height={160} />}
      {r && now && WORKS.map(({ key, label, words }) => (
        <div key={key} className={c.keep}>
          <span><b>{label}</b><small className={p.sub}>{words}</small></span>
          <Field label={`${label}, days`} error={daysProblem(now[key], r.floors[key], r.ceilings[key])}><Input inputMode="numeric" size="sm" suffix="days" value={now[key]} onChange={(e) => setDraft({ ...now, [key]: e.target.value.replace(/\D/g, '') })} /></Field>
        </div>
      ))}
      {r && DOES_NOTHING.map(({ key, label, words }) => <div key={key} className={c.nothing}><NotInUse label={label} value={`${(r.policies[key] ?? r.defaults[key]).toLocaleString('en-GB')} days`} /><small className={p.sub}>{words}</small></div>)}
      <p className={s.note}>How long a chat keeps the name of a buyer is set in <Link href="/messages/settings">Messages › Settings</Link>.</p>
    </SetCard>
  )
}

/** Only words, no button: deciding on and carrying out such a request deletes data for good, and that is not built. */
function BuyerRequests() {
  return (
    <SetCard id="requests" title="Requests of buyers">
        <p className={s.note}>A buyer may ask what you hold about them, or ask you to delete it. Nexus has no button for this yet. This is what happens today:</p>
        <SummaryTable label="What happens with a request today" stackOnPhone align={['left', 'left']} widths={['34%', undefined]} columns={['Who asks', 'What Nexus does']} rows={[
          { id: 'shopify', cells: ['A Shopify buyer, to be deleted', 'Takes away their yes to advertising, and cleans their chats. Orders, returns, invoices and reviews stay.'] },
          { id: 'shopify-copy', cells: ['A Shopify buyer, for a copy', 'Writes down that they asked. You answer them.'] },
          { id: 'ebay', cells: ['An eBay buyer, to be deleted', 'Looks for their order and tells you with an alert. It deletes nothing.'] },
          { id: 'direct', cells: ['A buyer who writes to you', 'Nothing by itself. You answer them.'] },
        ]} />
        <p className={s.note}>Invoices must stay for the tax office, so “delete” never means everything. Ask your adviser what you must do, and until when.</p>
    </SetCard>
  )
}

function Agreements() {
  const read = useRead<{ latest: Consents }>(`${PATH}/consent`), { failed } = useUndo(false), [busy, setBusy] = useState<string | null>(null), now = new Date(), latest = read.data?.latest
  const say = async (kind: string, accepted: boolean) => {
    setBusy(kind)
    const { error } = await send('POST', `${PATH}/consent`, { kind, version: VERSION, accepted })
    setBusy(null); void read.reload()
    if (error) failed(error)
  }
  return (
    <SetCard id="consents" title="Your agreements" used="Nexus writes down each answer with its day. Nothing else hangs on it today">
      {read.error && !latest && <NotRead what="Your answers" error={read.error} again={() => void read.reload()} />}
      {read.loading && !read.error && <Skeleton height={120} />}
      {latest && <ul className={s.lines}>{DOCUMENTS.map(({ kind, label, words }) => { const state = consentWords(latest[kind], now); return (
        <li key={kind}>
          <span><b>{label}</b><small>{[words, state.words].filter(Boolean).join(' ')}</small></span>
          <span className={c.verbs}>
            <Button size="sm" active={state.accepted} heldReason={busy ? 'One moment…' : state.accepted ? 'You said yes already.' : null} aria-label={`Yes to: ${label}`} onClick={() => void say(kind, true)}>Yes</Button>
            <Button size="sm" heldReason={busy ? 'One moment…' : latest[kind] && !latest[kind].accepted ? 'You said no already.' : null} aria-label={`No to: ${label}`} onClick={() => void say(kind, false)}>No</Button>
          </span>
        </li>
      ) })}</ul>}
      {latest && NO_EFFECT.map(({ kind, label }) => <NotInUse key={kind} label={label} value={latest[kind] ? consentWords(latest[kind], now).words : 'Nexus has none'} />)}
    </SetCard>
  )
}

function MySignIn() {
  const [seen, setSeen] = useState<AccountPreview | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const look = async () => { setBusy(true); const answer = await send<AccountPreview>('POST', `${PATH}/delete-account-dry-run`); setBusy(false); setSeen(answer.data); setError(answer.error) }
  return (
    <SetCard id="my-sign-in" title="Delete my account" action={<Button size="sm" heldReason={busy ? 'One moment…' : null} onClick={() => void look()}>Show what hangs on it</Button>}>
      <p className={s.note}>Nobody can delete an account here yet, and this button only shows. An owner can take a person out of the business in <Link href="/settings/team">Team and access</Link>.</p>
      {error && <Banner tone="danger" title="This could not be read">{error}</Banner>}
      {seen && <><SummaryTable label="What hangs on your account" columns={['What', 'How many']} rows={hangsWords(seen).map((one) => ({ id: one.id, cells: [one.label, one.count] }))} />
        <p className={s.note}>Products, listings, orders and the company belong to the business and would stay. So would the change history.</p></>}
    </SetCard>
  )
}
