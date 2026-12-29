'use client'

/** "Look": every collected change, family by family, with the colour and the size Nexus read; then one press does all of it. */
import { ArrowRight, Boxes, ExternalLink, ImageOff, Info, Send, Tag as TagIcon, TriangleAlert, Undo2, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Modal, useNarrow } from '@/design-system/components'
import { Button, Input, Pill, Select } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { plural, studio } from '../../../products/_tabs/places'
import { goalOf, groupsOf, type Change, type FamilyView, type Make } from './model'
import s from './families.module.css'

// The photos come from the channels and from the library: plain pictures, as in every list of Nexus.
// eslint-disable-next-line @next/next/no-img-element
export const Pic = ({ src, className }: { src: string | null; className?: string }) => (src ? <img src={src} alt="" loading="lazy" className={className ?? s.pic} /> : <span className={`${className ?? s.pic} ${s.noPic}`}><ImageOff size={14} aria-hidden /></span>)

function Happens({ items }: { items: { icon: ReactNode; b: string; small: string }[] }) {
  return <ul className={s.happens}>{items.map((x) => <li key={x.b}><span aria-hidden>{x.icon}</span><span><b>{x.b}</b><small>{x.small}</small></span></li>)}</ul>
}

const OTHER = '\u0000other'
/** A colour the business uses already, or a new word for one. */
function ColourField({ label, colours, value, size, touch, onChange }: { label: string; colours: readonly string[]; value: string; size: 'sm' | 'md'; touch: boolean; onChange: (colour: string) => void }) {
  const [typing, setTyping] = useState(false)
  if (typing) return <Input size={size} touch={touch} autoFocus aria-label={label} placeholder="Colour" value={value} onChange={(e) => onChange(e.target.value)} />
  const list = value && !colours.some((c) => c === value) ? [value, ...colours] : colours
  return (
    <Select size={size} touch={touch} aria-label={label} value={value} onChange={(e) => { if (e.target.value === OTHER) { setTyping(true); onChange('') } else onChange(e.target.value) }}>
      <option value="">No colour</option>
      {list.map((c) => <option key={c} value={c}>{c}</option>)}
      <option value={OTHER}>Another colour…</option>
    </Select>
  )
}

export interface LookProps {
  changes: readonly Change[]; makes: Readonly<Record<string, Make>>; families: readonly FamilyView[]; colours: readonly string[]
  problems: Readonly<Record<string, string>>; problem: string | null; busy: boolean
  onChange: (productId: string, patch: Partial<Pick<Change, 'colour' | 'size'>>) => void
  onMake: (key: string, patch: Partial<Make>) => void
  onDrop: (productId: string) => void; onClose: () => void; onDo: () => void
}
export function Look({ changes, makes, families, colours, problems, problem, busy, onChange, onMake, onDrop, onClose, onDo }: LookProps) {
  const narrow = useNarrow()
  const groups = groupsOf(changes), own = changes.filter((c) => c.kind === 'IN' && c.ownPage)
  const first = groups.map((g) => families.find((f) => f.id === g)).find((f): f is FamilyView => !!f)
  const size = narrow ? 'md' as const : 'sm' as const
  return (
    <Modal
      open onClose={onClose} size="xxl" sheet={narrow}
      title={`Look: ${plural(changes.length, 'product')} in ${plural(groups.length, 'family', 'families')}`}
      subtitle="Nexus read the colour and the size from the names. Change what is wrong. Nothing has happened yet."
      footer={<><span className={s.footWords}><Undo2 size={14} aria-hidden /> You can undo it for 48 hours</span><span className="grow" /><Button touch={narrow} onClick={onClose}>Go on collecting</Button><Button touch={narrow} variant="primary" onClick={onDo} heldReason={busy ? 'Nexus is doing it now.' : changes.length ? null : 'Nothing is left to do.'}>{busy ? 'Doing it…' : `Do it · ${changes.length}`}</Button></>}
    >
      <div className={s.look}>
        <div className={s.lookList}>
          {problem && <p className={s.problem} role="alert"><TriangleAlert size={14} aria-hidden /><span>{problem} Nothing has changed.</span></p>}
          {groups.map((g) => {
            const rows = changes.filter((c) => goalOf(c) === g)
            const key = g.startsWith('new:') ? g.slice(4) : null, f = key ? null : families.find((x) => x.id === g), make = key ? makes[key] : null
            const before = f?.sizeCount ?? 0, after = before + rows.reduce((n, c) => n + (c.kind === 'OUT' ? -1 : 1), 0)
            const title = f?.name ?? make?.name ?? rows[0].name
            return (
              <section className={s.box} key={g} aria-label={title}>
                <header className={s.boxHead}>
                  {f ? <Pic src={f.photo} className={s.mini} /> : <Boxes size={18} aria-hidden />}
                  <b>{title}</b>{make && <Pill tone="info" size="sm">new family</Pill>}
                  <span>{make ? <em>{plural(after, 'size')}</em> : <>{plural(before, 'size')} <ArrowRight size={12} aria-hidden className={s.arrow} /> <em>{plural(after, 'size')}</em></>}</span>
                </header>
                {make && key && (
                  <div className={s.makeLine}>
                    <label><span>Name of the new family</span><Input size={size} touch={narrow} value={make.name} onChange={(e) => onMake(key, { name: e.target.value })} /></label>
                    <label><span>Its SKU</span><Input size={size} touch={narrow} value={make.sku} onChange={(e) => onMake(key, { sku: e.target.value })} /></label>
                  </div>
                )}
                {rows.map((c) => (
                  <div className={s.line} key={c.productId}>
                    <Pic src={c.photo} />
                    <span className={s.min0}><span className={s.name}>{c.kind === 'OUT' ? 'Take out' : 'Put in'}: {[c.colour, c.size].filter(Boolean).join(', ') || c.name}</span><span className={`${s.sub} ${s.sku}`}>{c.sku}</span></span>
                    {c.kind === 'OUT' ? <span /> : <ColourField size={size} touch={narrow} label={`Colour of ${c.sku}`} colours={colours} value={c.colour} onChange={(colour) => onChange(c.productId, { colour })} />}
                    {c.kind === 'OUT' ? <span /> : <Input size={size} touch={narrow} aria-label={`Size of ${c.sku}`} placeholder="Size" value={c.size} onChange={(e) => onChange(c.productId, { size: e.target.value })} />}
                    {problems[c.productId] ? <span className={s.note} data-bad role="alert"><TriangleAlert size={13} aria-hidden /> {problems[c.productId]}</span>
                      : c.kind === 'OUT' ? <span className={s.note}><Info size={13} aria-hidden /> Stays in Nexus as its own product, with its stock</span>
                        : c.ownPage ? <span className={s.note} data-warn><TriangleAlert size={13} aria-hidden /> Own page on {c.ownPage}. It joins when you publish</span>
                          : c.places.length ? <span className={s.note} data-warn><TriangleAlert size={13} aria-hidden /> On sale on {c.places.join(', ')}. It joins when you publish</span>
                            : <span className={s.note}>Not listed yet</span>}
                    <Button variant="quiet" size={size} touch={narrow} className="icon" aria-label={`Leave out ${c.sku}`} title="Leave this one out" onClick={() => onDrop(c.productId)}><X size={14} aria-hidden /></Button>
                  </div>
                ))}
              </section>
            )
          })}
        </div>
        <aside>
          <h3 className={s.h}>When you press “Do it”</h3>
          <Happens items={[
            { icon: <Boxes size={14} />, b: 'Only the families in Nexus change', small: 'No stock, no price and no text moves.' },
            { icon: <Send size={14} />, b: 'Buyers see nothing yet', small: `The channels change when you publish the ${groups.length === 1 ? 'family' : `${groups.length} families`}. Nexus gives you the button after this.` },
            ...(own.length ? [{ icon: <TagIcon size={14} />, b: `${own.length} ${own.length === 1 ? 'keeps its' : 'keep their'} page until then`, small: 'Amazon joins the pages after you publish. The reviews stay.' }] : []),
            { icon: <Undo2 size={14} />, b: 'Undo for 48 hours', small: 'All together or one by one, in the tab Last changes.' },
          ]} />
          {first && <Button asChild variant="link" size="sm"><Link href={studio(first.id)} target="_blank">Open {groups.length === 1 ? 'the' : 'a'} family in the studio <ExternalLink size={12} aria-hidden /></Link></Button>}
        </aside>
      </div>
    </Modal>
  )
}
