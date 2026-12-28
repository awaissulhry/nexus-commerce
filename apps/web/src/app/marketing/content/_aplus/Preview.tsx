'use client'

/**
 * A copy of Amazon's page with the modules of one document. Every kind of Amazon is drawn from its own table of fields (GET …/kinds),
 * so a new kind needs no code here; how it stands (words over, beside or below the picture) comes from `layoutOf`. With `tools` a text
 * and a picture are changed where they stand; without, it is a picture to look at (the send window, the versions).
 */
import { createContext, useContext, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Copy, ImagePlus, Plus, Trash2, X } from 'lucide-react'
import { Listbox } from '@/design-system/components'
import { Button, Input, SegmentedControl, ToolbarButton } from '@/design-system/primitives'
import { Picture, Press } from '../_parts/Press'
import { EditText } from './EditText'
import { CHOICES, compareOf, fieldWords, layoutOf, moduleTitle, numbered, PAGE_TITLE, paragraphOf, paragraphText, pictureKey, picturesOf, pictureUrl, readAt, STORY_TITLE, withProduct, withRow, writeAt, type Field, type Json, type Kind, type Module, type PictureInfo } from './model'
import s from './preview.module.css'

export interface Tools {
  on: number | null
  select(module: number): void
  change(module: number, payload: Record<string, Json>, tag: string | null): void
  picture(module: number, path: string): void
  move(module: number, by: -1 | 1): void
  copy(module: number): void
  drop(module: number): void
  marks(module: number, path: string): string[]
}
interface Here { payload: Record<string, Json>; module: number; phone: boolean; on: boolean; lang?: string; pictures: Record<string, PictureInfo>; english: Record<string, string> | null; tools: Tools | null }
const Spot = createContext<Here | null>(null)
const useSpot = () => useContext(Spot)!
const join = (base: string, name: string) => (base && name ? `${base}.${name}` : base || name)

export function AmazonPage({ kinds, modules, pictures, language, phone = false, english = null, tools = null, changed, story = false }: {
  kinds: readonly Kind[]; modules: readonly Module[]; pictures: Record<string, PictureInfo>; language: string; phone?: boolean; /** English below a text, by the text; null = off. */ english?: Record<string, string> | null; tools?: Tools | null; changed?: readonly number[]; story?: boolean
}) {
  return <div className={s.amazon} data-phone={phone || undefined} lang={language}>
    <h4>{(story ? STORY_TITLE : PAGE_TITLE)[language] ?? (story ? STORY_TITLE.en : PAGE_TITLE.en)}</h4>
    {modules.map((m, i) => {
      const kind = kinds.find(k => k.type === m.type), on = tools?.on === i, choice = (name: string) => { const v = readAt(m.payload, name); return typeof v === 'string' ? v : undefined }
      return <Spot.Provider key={i} value={{ payload: m.payload, module: i, phone, on, lang: language, pictures, english, tools }}>
        <section className={s.mod} data-on={on || undefined} data-new={changed?.includes(i) || undefined} data-blank={(kind && moduleTitle(kind, m.payload) === kind.name && !picturesOf(kind.fields, m.payload).some(p => pictureKey(p.value))) || undefined} data-module={i} aria-label={`Module ${i + 1}: ${kind?.name ?? m.type}`} onClick={tools ? () => tools.select(i) : undefined} onFocusCapture={tools ? () => tools.select(i) : undefined}>
          {on && tools && <div className={s.modTools} onFocusCapture={event => event.stopPropagation()}>
            <ToolbarButton icon={<ArrowUp size={14} />} label="Move up" disabled={i === 0} onClick={() => tools.move(i, -1)} /><ToolbarButton icon={<ArrowDown size={14} />} label="Move down" disabled={i === modules.length - 1} onClick={() => tools.move(i, 1)} />
            <ToolbarButton icon={<ImagePlus size={14} />} label="Change the pictures" disabled={!hasPicture(kind?.fields ?? [])} onClick={() => tools.picture(i, '')} /><ToolbarButton icon={<Copy size={14} />} label="Copy the module" onClick={() => tools.copy(i)} /><ToolbarButton icon={<Trash2 size={14} />} label="Take the module out" onClick={() => tools.drop(i)} />
          </div>}
          <div className={s.body} data-layout={layoutOf(m.type)} data-type={m.type} data-side={choice('imagePositionType') ?? choice('positionType')} data-tone={choice('overlayColorType') ?? choice('colorType')}>
            {!kind ? <p className={s.unknown}>Nexus does not know this kind of module ({m.type}). It stays as it is.</p> : compareOf(m.type, m.payload) ? <CompareTable type={m.type} fields={kind.fields} /> : <Block fields={kind.fields} base="" root />}
          </div>
          {on && tools && <Settings fields={kind?.fields ?? []} />}
        </section>
      </Spot.Provider>
    })}
    {!modules.length && <p className={s.unknown}>There is no module yet.</p>}
  </div>
}
const hasPicture = (fields: readonly Field[]): boolean => fields.some(f => f.kind === 'image' || hasPicture(f.fields ?? []) || (f.of ? hasPicture([f.of]) : false))
const PLAIN = new Set(['enum', 'choice', 'boolean', 'number'])
const isTitle = (name: string) => /headline|title|navText|question|label|specKey|metricName/i.test(name)

/** Fields that stand together: the picture first, then its words. `block1 … block4` are columns. */
function Block({ fields, base, root = false }: { fields: readonly Field[]; base: string; root?: boolean }) {
  const { phone, payload } = useSpot(), value = (name: string) => readAt(payload, join(base, name))
  const seen = fields.filter(f => !PLAIN.has(f.kind) && !(f.name === 'mobileImage' && !phone && fields.some(x => x.name === 'desktopImage')) && !(f.name === 'desktopImage' && phone && fields.some(x => x.name === 'mobileImage')))
  const columns = seen.filter(f => f.kind === 'object' && /^block\d$/.test(f.name)), pictures = seen.filter(f => f.kind === 'image' || f.kind === 'video'), words = seen.filter(f => !pictures.includes(f) && !columns.includes(f))
  const marks = base === '' && fields.some(f => f.name === 'hotSpots')
  // A title that belongs to the whole module stands above its columns, its cards and its one block.
  const above = root && (columns.length > 0 || words.some(f => f.kind === 'list' && f.of?.kind === 'object') || words.some(f => f.kind === 'object' && f.fields?.some(x => x.kind === 'image'))) ? words.filter(f => f.kind === 'text') : [], rest = words.filter(f => !above.includes(f))
  return <>
    {above.map(f => <One key={f.name} field={f} path={join(base, f.name)} value={value(f.name)} />)}
    {columns.length > 0 && <div className={s.columns} data-n={columns.length}>{columns.map(f => <div className={s.block} key={f.name}><Block fields={f.fields ?? []} base={join(base, f.name)} /></div>)}</div>}
    {pictures.length > 0 && rest.length > 0 && !marks ? <div className={root ? s.block : s.same}>{pictures.map(f => <One key={f.name} field={f} path={join(base, f.name)} value={value(f.name)} />)}<div className={s.words}>{rest.map(f => <One key={f.name} field={f} path={join(base, f.name)} value={value(f.name)} />)}</div></div>
      : <>{pictures.map(f => <div key={f.name} className={marks ? s.marked : s.same}><One field={f} path={join(base, f.name)} value={value(f.name)} />{marks && <Markers />}</div>)}{rest.map(f => <One key={f.name} field={f} path={join(base, f.name)} value={value(f.name)} />)}</>}
  </>
}

function One({ field: f, path, value, label }: { field: Field; path: string; value: Json; label?: string }) {
  const { payload, module, on, tools, lang } = useSpot(), name = label ?? fieldWords(f.name), look = isTitle(f.name) ? (f.name === 'subheadline' || f.name === 'subtitle' ? 'small' : 'title') : f.name === 'caption' ? 'small' : 'text'
  const write = tools ? (next: Json, tag: string | null = path) => tools.change(module, writeAt(payload, path, next), tag ? `${module}:${tag}` : null) : null, marks = tools?.marks(module, path) ?? []
  switch (f.kind) {
    case 'text': { const text = (value as { value?: string } | undefined)?.value ?? ''; return <div data-f={f.name}><EditText look={look} value={text} label={name} max={f.max} marks={marks} lang={lang} needed={f.required} onChange={write && (v => write({ value: v }))} /><English of={text} /></div> }
    case 'string': return <div data-f={f.name}><EditText look={look} value={typeof value === 'string' ? value : ''} label={name} max={f.max} marks={marks} lang={lang} needed={f.required} onChange={write && (v => write(v))} /><English of={typeof value === 'string' ? value : ''} /></div>
    case 'item': { const item = value as { value?: string } | undefined; return <div data-f={f.name}><EditText look="text" value={item?.value ?? ''} label={name} max={f.max} marks={marks} lang={lang} onChange={write && (v => write({ ...item, value: v }))} /><English of={item?.value ?? ''} /></div> }
    case 'paragraph': { const text = paragraphText(value); return <div data-f={f.name}><EditText look={f.name === 'question' ? 'title' : 'text'} lines value={text} label={name} max={f.max} marks={marks} lang={lang} needed={f.required} onChange={write && (v => write(paragraphOf(v, value)))} /><English of={text} /></div> }
    case 'image': return <PictureBox path={path} value={value} field={f} />
    case 'video': return <div className={s.video}>{value ? 'The video that stands at Amazon' : 'No video. Amazon takes only a video that is at Amazon already: add it in Seller Central, then press “Read again”.'}</div>
    case 'asin': { const asin = typeof value === 'string' ? value : (value as { value?: string } | undefined)?.value ?? ''; return on && write ? <div className={s.asin} data-f={f.name}><span>ASIN</span><EditText look="cell" value={asin} label={`${name}${f.required ? ' (needed)' : ''}`} onChange={v => { const next = v.trim().toUpperCase(); write(f.form === 'string' ? next : { value: next }) }} /></div> : null }
    case 'object': return <div className={s.block} data-f={f.name}><Block fields={f.fields ?? []} base={path} /></div>
    case 'list': return <Items field={f} path={path} value={value} />
    case 'coordinate': return on && write ? <Input size="sm" fieldClassName={s.coordinate} type="number" min={0} max={f.max} aria-label={/^x/.test(f.name) ? 'From the left' : 'From the top'} value={(value as { value?: string } | undefined)?.value ?? ''} onChange={event => write({ value: event.target.value })} /> : null
    default: return null
  }
}

function Items({ field: f, path, value }: { field: Field; path: string; value: Json }) {
  const { payload, module, on, tools } = useSpot(), items = Array.isArray(value) ? value : [], [least, most] = f.size ?? [0, 99], of = f.of!, points = of.kind === 'object' && of.fields?.length === 2 && of.fields.some(x => x.name === 'text')
  const put = (next: Json[]) => tools?.change(module, writeAt(payload, path, numbered(next, f.wrapper)), null)
  const add = () => { const last = items[items.length - 1], fresh = last === undefined ? emptyOf(of) : blanked(last); put([...items, last === undefined && f.wrapper ? { [f.wrapper]: fresh } : fresh]) }
  return <div className={s.list} data-f={f.name} data-points={points || undefined} data-n={items.length}>
    {items.map((item, i) => { const at = `${path}[${i}]${f.wrapper ? `.${f.wrapper}` : ''}`; return <div className={s.item} key={i}>
      {of.kind === 'object' ? <Block fields={points ? of.fields!.filter(x => x.name === 'text') : of.fields ?? []} base={at} /> : <One field={of} path={at} value={f.wrapper ? readAt(item, f.wrapper) : item} label={`Line ${i + 1}`} />}
      {on && tools && items.length > least && <span className={s.itemDrop}><ToolbarButton icon={<X size={12} />} label={`Take out number ${i + 1}`} onClick={() => put(items.filter((_, x) => x !== i))} /></span>}
    </div> })}
    {on && tools && items.length < most && <Button size="xs" variant="secondary" onClick={add}><Plus size={12} aria-hidden />{points ? 'One point more' : 'One more'}</Button>}
  </div>
}
/** A new item like the last one, with nothing in it. */
const blanked = (value: Json): Json => { if (typeof value === 'string') return ''; if (Array.isArray(value)) return value.length ? [blanked(value[0])] : []; if (!value || typeof value !== 'object') return value; return Object.fromEntries(Object.entries(value).filter(([k]) => !['assetId', 'uploadDestinationId', 'url', 'imageCropSpecification', 'decoratorSet'].includes(k)).map(([k, v]) => [k, /Type$/.test(k) ? v : k === 'xCoordinate' || k === 'yCoordinate' ? { value: '100' } : blanked(v)])) }
const emptyOf = (f: Field): Json => { switch (f.kind) { case 'text': return { value: '' }; case 'paragraph': return { textList: [{ value: '' }] }; case 'image': return { altText: '' }; case 'object': return Object.fromEntries((f.fields ?? []).map(x => [x.name, x.name === 'position' ? 1 : emptyOf(x)])); case 'list': return []; case 'enum': return f.values?.[0]; case 'choice': return { value: f.values?.[0] }; case 'number': return f.min ?? 1; case 'boolean': return false; case 'item': return { position: 1, value: '' }; case 'asin': return f.form === 'string' ? '' : { value: '' }; case 'coordinate': return { value: '100' }; default: return '' } }

function English({ of }: { of: string }) {
  const { english } = useSpot(); if (!english || !of.trim()) return null
  const words = of.split('\n').map(line => english[line.trim()]).filter(Boolean).join(' ')
  return words ? <span className={s.en} lang="en">{words}</span> : null
}

function PictureBox({ path, value, field }: { path: string; value: Json; field: Field }) {
  const { module, pictures, tools } = useSpot(), url = pictureUrl(value, pictures), alt = String((value as { altText?: string } | undefined)?.altText ?? ''), slot = field.slot, ratio = slot ? { aspectRatio: `${slot.minWidth} / ${slot.minHeight}` } : undefined, name = fieldWords(field.name)
  const shown = url ? <Picture source={{ url }} px={970} alt={tools ? '' : alt} fit={/logo/i.test(field.name) ? 'contain' : 'cover'} /> : <span className={s.noPicture}><ImagePlus size={20} aria-hidden /><b>{name}</b>{slot && <small>{slot.minWidth} × {slot.minHeight} px or more</small>}</span>
  if (!tools) return url ? <div className={s.shot} style={ratio} data-f={field.name}>{shown}</div> : null
  return <div className={s.shotBox} data-f={field.name}><Press className={s.shotPress} aria-label={url ? `${name}: ${alt || 'no alt text'}. Change it` : `Choose: ${name}`} onClick={() => tools.picture(module, path)}><span className={s.shot} style={ratio}>{shown}</span></Press>{url && !alt.trim() && <span className={s.flag}>No alt text</span>}</div>
}
function Markers() {
  const { payload } = useSpot(), spots = (readAt(payload, 'hotSpots') as Json[]) ?? []
  return <>{spots.map((spot, i) => { const at = Object.values(spot as object)[0] as { xCoordinate?: { value?: string }; yCoordinate?: { value?: string } } | undefined; return <i key={i} className={s.marker} style={{ left: `${Math.min(100, (Number(at?.xCoordinate?.value) || 0) / 14.64)}%`, top: `${Math.min(100, (Number(at?.yCoordinate?.value) || 0) / 6)}%` }}>{i + 1}</i> })}</>
}

/** The choices of a module (dark or light, left or right, …): a small line under it while it is open. */
function Settings({ fields }: { fields: readonly Field[] }) {
  const { payload, module, tools } = useSpot(), list = fields.filter(f => PLAIN.has(f.kind) && f.name !== 'position'); if (!list.length) return null
  return <div className={s.settings}>{list.map(f => { const raw = readAt(payload, f.name), now = String(f.kind === 'choice' ? (raw as { value?: string } | undefined)?.value ?? '' : raw ?? (f.kind === 'boolean' ? false : f.min ?? '')), words = CHOICES[f.name], values = f.values ?? (f.kind === 'boolean' ? ['true', 'false'] : Array.from({ length: (f.max ?? 2) - (f.min ?? 1) + 1 }, (_, i) => String((f.min ?? 1) + i)))
    return <span key={f.name}><span>{words?.label ?? fieldWords(f.name)}</span><SegmentedControl size="sm" ariaLabel={words?.label ?? fieldWords(f.name)} value={now} options={values.map(v => ({ value: v, label: words?.values[v] ?? v }))} onChange={v => tools?.change(module, writeAt(payload, f.name, f.kind === 'boolean' ? v === 'true' : f.kind === 'number' ? Number(v) : f.kind === 'choice' ? { value: v } : v), null)} /></span> })}</div>
}

function CompareTable({ type, fields }: { type: string; fields: readonly Field[] }) {
  const { payload, module, on, tools, phone, lang } = useSpot(), table = compareOf(type, payload)!, head = fields.filter(f => f.kind === 'text'), size = (name: string) => fields.find(f => f.name === name)?.size ?? [0, 9], rowMax = size(table.rowList), colMax = size(table.productList)
  const inner = fields.find(f => f.name === table.productList)?.of?.fields ?? [], rowInner = fields.find(f => f.name === table.rowList)?.of, slotOf = (n: string) => inner.find(f => f.name === n), titleMax = inner.find(f => /title/i.test(f.name))?.max
  const write = tools ? (path: string, next: Json) => tools.change(module, writeAt(payload, path, next), `${module}:${path}`) : null, all = (next: Record<string, Json>) => tools?.change(module, next, null)
  const edit = (path: string, label: string, max?: number, para = false): ReactNode => { const raw = readAt(payload, path), text = para ? paragraphText(raw) : typeof raw === 'string' ? raw : ''; return <><EditText look="cell" lines={para} value={text} label={label} max={max} lang={lang} marks={tools?.marks(module, path)} onChange={write && (v => write(path, para ? paragraphOf(v, raw) : v))} /><English of={text} /></> }
  const large = type !== 'STANDARD_COMPARISON_TABLE'
  return <>
    {head.map(f => <One key={f.name} field={f} path={f.name} value={readAt(payload, f.name)} />)}
    <div className={s.table} role="table" style={{ gridTemplateColumns: `minmax(90px, 1fr) repeat(${table.products.length}, minmax(0, 1.2fr))` }}>
      <div role="row" className={s.row}><span role="columnheader" className={s.cellHead} aria-label="What is compared" />{table.products.map((p, c) => { const pic = p.pictureNames.includes('mobileImage') && phone ? 1 : 0, name = p.pictureNames[pic]
        return <div role="columnheader" key={c} className={s.cell} data-best={readAt(payload, `${p.path}.highlight`) === true || undefined}><PictureBox path={p.pictures[pic]} value={readAt(payload, p.pictures[pic]) ?? {}} field={slotOf(name) ?? { name, kind: 'image', required: false }} />{edit(p.title, `Name of product ${c + 1}`, titleMax)}
          {on && tools && <div className={s.asin}><span>ASIN</span><EditText look="cell" label={`ASIN of product ${c + 1}`} value={large ? (readAt(payload, p.asin) as { value?: string } | undefined)?.value ?? '' : String(readAt(payload, p.asin) ?? '')} onChange={v => { const next = v.trim().toUpperCase(); write!(p.asin, large ? { value: next } : next) }} /></div>}
          {on && tools && <span className={s.cellTools}>{!large && <Button size="xs" variant={readAt(payload, `${p.path}.highlight`) === true ? 'tonal' : 'quiet'} aria-pressed={readAt(payload, `${p.path}.highlight`) === true} onClick={() => write!(`${p.path}.highlight`, readAt(payload, `${p.path}.highlight`) !== true)}>Stands out</Button>}{table.products.length > Math.max(1, colMax[0]) && <ToolbarButton icon={<X size={12} />} label={`Take out product ${c + 1}`} onClick={() => all(withProduct(type, payload, c, null))} />}</span>}
        </div> })}</div>
      {table.rows.map((row, r) => <div role="row" className={s.row} key={r}><div role="rowheader" className={s.cellHead}>{row.label && edit(row.label, `Line ${r + 1}`)}
        {on && tools && <span className={s.cellTools}>{row.type && <Listbox size="sm" width="auto" ariaLabel="This line shows" value={String(readAt(payload, row.type) ?? 'input-field')} onChange={v => write!(row.type!, v)} options={[{ value: 'input-field', label: 'Words' }, { value: 'checkbox', label: 'Ticks' }]} />}{table.rows.length > Math.max(1, rowMax[0]) && <ToolbarButton icon={<X size={12} />} label={`Take out line ${r + 1}`} onClick={() => all(withRow(type, payload, r))} />}</span>}
        {row.info && (on || readAt(payload, row.info)) ? edit(row.info, 'More about this line', 150) : null}</div>
        {row.cells.map((path, c) => <div role="cell" className={s.cell} key={c}>{row.type && readAt(payload, row.type) === 'checkbox' ? <Ticker value={String(readAt(payload, path) ?? '')} onChange={write && (v => write(path, v))} label={`Line ${r + 1}, product ${c + 1}`} /> : edit(path, `Line ${r + 1}, product ${c + 1}`, rowInner?.kind === 'object' && !large ? 250 : undefined, row.cellPaths === 'paragraph')}</div>)}</div>)}
    </div>
    {on && tools && <div className={s.tableAdd}>{table.rows.length < rowMax[1] && <Button size="xs" variant="secondary" onClick={() => all(withRow(type, payload, null))}><Plus size={12} aria-hidden />One line more</Button>}{table.products.length < colMax[1] && <Button size="xs" variant="secondary" onClick={() => all(withProduct(type, payload, null, blanked((readAt(payload, table.productList) as Json[])[0] ?? { position: 1, title: '', image: { altText: '' } })))}><Plus size={12} aria-hidden />One product more</Button>}</div>}
  </>
}
function Ticker({ value, onChange, label }: { value: string; onChange: ((value: string) => void) | null; label: string }) {
  const yes = /^(true|yes|1|checked)$/i.test(value)
  return onChange ? <Button size="xs" variant="quiet" aria-pressed={yes} aria-label={`${label}: ${yes ? 'yes' : 'no'}`} onClick={() => onChange(yes ? 'false' : 'true')}>{yes ? '✓' : '–'}</Button> : <span>{yes ? '✓' : '–'}</span>
}
