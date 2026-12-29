'use client'

/** The rows of "Send only the photos": a product, and under it a line for each place. */
import Link from '@/lib/workspaces/Link'
import { ArrowRight } from 'lucide-react'
import { Thumbnail } from '@/design-system/components'
import { AliasMark, Checkbox, Pill } from '@/design-system/primitives'
import { CHANNEL_NAME, studio } from '../_tabs/places'
import { isTicked, numberWords, placeId, sentWords, type ManyFamily, type ManyPlace, type SentFamily, type SentPlace, type Ticks, type Tone } from './model'
import s from './photosMany.module.css'

/** "14:05" today, "27 Dec 14:05" before. */
export function when(iso: string, now = new Date()): string {
  const at = new Date(iso), clock = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return at.toDateString() === now.toDateString() ? clock : `${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${clock}`
}
const images = (id: string) => `${studio(id)}?tab=images`
const STATE: Record<ManyPlace['state'], [Tone, string]> = { GO: ['info', 'New photos'], LOOK: ['neutral', 'Look first'], SAME: ['success', 'Nothing new'], NO: ['warning', 'Cannot go'] }

const Head = ({ family }: { family: Pick<ManyFamily, 'id' | 'sku' | 'name' | 'photo'> }) => (
  <div className={s.head}><Thumbnail src={family.photo} alt="" size="lg" hoverPreview={false} /><div><b title={family.name}>{family.name}</b><span className={s.sku}>{family.sku}</span><Link href={images(family.id)} target="_blank">Images page</Link></div></div>
)
const Name = ({ place }: { place: Pick<ManyPlace, 'name' | 'account'> & { mark?: number | null } }) => <span className={s.name}>{place.mark !== null && place.mark !== undefined && <AliasMark position={place.mark} />}<b>{place.name}</b>{place.account && <small title={place.account}>{place.account}</small>}</span>

export function PlanRows({ families, ticks, held, onTurn }: { families: readonly ManyFamily[]; ticks: Ticks; held: boolean; onTurn: (id: string) => void; narrow: boolean }) {
  return <ul className={s.rows}>{families.map((f) => (
    <li key={f.id}>
      <Head family={f} />
      {f.why ? <p className={s.why}><Pill tone="warning" dot>Cannot go</Pill> {f.why}</p> : <ul>{f.places.map((p) => {
        const [tone, words] = STATE[p.state], ticked = isTicked(f, p, ticks), name = `${f.sku}, ${p.name}`
        return (
          <li key={p.key} data-off={(p.state === 'GO' && !ticked) || undefined}>
            <span className={s.tick}>{p.state === 'GO' && <Checkbox aria-label={`Send the photos of ${name}`} checked={ticked} disabled={held} onChange={() => onTurn(placeId(f.id, p.key))} />}</span>
            <Name place={p} />
            <span className={s.numbers} aria-label={`Photos now and after: ${numberWords(p)}`}><Mini url={p.now?.first ?? null} /><ArrowRight size={12} aria-hidden /><Mini url={p.after.first} /><span aria-hidden>{numberWords(p)}</span></span>
            <span className={s.state}><Pill tone={p.ask ? 'warning' : tone} dot>{p.state === 'GO' && p.ask ? 'Look before you tick' : p.state === 'GO' && p.changed ? `${p.changed} new` : words}</Pill>{(p.ask ?? (p.state === 'SAME' ? null : p.why)) && <span>{p.ask ?? p.why}</span>}{p.note && <span>{p.note}</span>}</span>
          </li>
        )
      })}</ul>}
    </li>
  ))}</ul>
}
/** The first photo a buyer sees. */
const Mini = ({ url }: { url: string | null }) => <span className={s.mini} data-empty={!url || undefined}>{url && <img src={url} alt="" loading="lazy" />}</span>

export function SentRows({ families }: { families: readonly SentFamily[] }) {
  return <ul className={s.rows}>{families.map((f) => (
    <li key={f.id}><Head family={f} /><ul>{f.places.map((p) => <SentLine key={p.key} place={p} />)}</ul></li>
  ))}</ul>
}
function SentLine({ place }: { place: SentPlace }) {
  const { tone, words } = sentWords(place)
  return (
    <li className={s.sent}>
      <Name place={place} />
      <span className={s.state}><Pill tone={tone} dot>{words}</Pill>{place.bad.map((l) => <span key={l.id} className={s.bad}><b>{l.sku}</b> {l.message ? `${CHANNEL_NAME[place.channel] ?? place.channel}: ${l.message}` : 'No clear answer came.'}</span>)}{place.more > 0 && <span className={s.bad}>And {place.more} more.</span>}</span>
    </li>
  )
}
