'use client'

/**
 * One family: its own attributes in their order (drag, or the arrow keys on the grip), what comes from the families above, and where a
 * value is needed. Every press saves by itself, one after the other (`familySave.ts`), so there is no Save button.
 * New build of 25 December 2026; every action of the page before is here, and new: add many attributes at once, channels to tick instead
 * of codes to type, Undo after taking one out, the names of the families above (it showed their ids), and Delete.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Pencil, Plus, Trash2 } from 'lucide-react'
import { Banner, EmptyState, MultiSelect, OrderedList, ResourcePickerDialog, SummaryTable } from '@/design-system/components'
import { Button, Checkbox, Skeleton, ToolbarButton, TooltipPortalProvider } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { get, send, useRead } from '../../../../channels/_lib/api'
import { plural } from '../../../../channels/_lib/words'
import { useUndo } from '../../../../marketing/content/_parts/useUndo'
import { partStyles as p } from '../../../_parts/Lines'
import { AskWindow, type Ask } from '../../../_parts/windows'
import { channelWord, kindWords, refusalWords } from '../../catalogWords'
import { FamilyWindow, type FamilyAsk } from '../FamilyWindow'
import { addable, channelChoices, deletionWords, inOrder, needWords, type Effective, type FamilyDetail, type FamilyRow, type OwnLink, type PoolRow } from '../familiesModel'
import { familySave, sendAttributeOrder } from './familySave'
import c from '../families.module.css'

interface Seen { family: FamilyDetail; effective: Effective[] }
const LIST = '/settings/pim/families'
const must = <T,>(answer: { data: T; error: null } | { data: null; error: string }): T => { if (answer.error !== null) throw new Error(refusalWords(answer.error)); return answer.data as T }

export function FamilyClient({ id }: { id: string }) {
  const router = useRouter(), { done, failed } = useUndo(false), families = useRead<{ families: FamilyRow[] }>('/families'), pool = useRead<{ attributes: PoolRow[] }>('/attributes')
  const [seen, setSeen] = useState<Seen | null>(null), [problem, setProblem] = useState<string | null>(null), [order, setOrder] = useState<string[] | null>(null)
  const [change, setChange] = useState<FamilyAsk | null>(null), [adding, setAdding] = useState(false), [ask, setAsk] = useState<Ask | null>(null)
  const line = useRef<ReturnType<typeof familySave<Seen>> | null>(null)
  line.current ??= familySave<Seen>({
    read: async () => { const [family, effective] = await Promise.all([get<{ family: FamilyDetail }>(`/families/${id}`), get<{ attributes: Effective[] }>(`/families/${id}/effective`)]); return { family: must(family).family, effective: must(effective).attributes } },
    paint: (got) => { setSeen(got); setOrder(null); setProblem(null) },
    readFailed: (error) => setProblem(error instanceof Error ? error.message : 'Try again.'),
  })
  const { refresh, write } = line.current
  useEffect(() => { void refresh() }, [refresh])
  /** One press: in line with the others; a refusal is told, and the page shows what the server has. */
  const press = useCallback(async (run: () => Promise<unknown>): Promise<boolean> => { try { await write(run); return true } catch (error) { failed(error instanceof Error ? error.message : 'Try again.'); return false } }, [write, failed])

  if (!seen) return problem ? <EmptyState title="This family could not be read" description={problem} action={<><Button size="sm" onClick={() => void refresh()}>Try again</Button><Button size="sm" asChild><Link href={LIST}>All families</Link></Button></>} /> : <div className={p.stack} aria-busy="true"><Skeleton height={32} /><Skeleton height={260} /></div>
  const { family, effective } = seen, own = inOrder(family.familyAttributes), byId = new Map(own.map((one) => [one.id, one])), ids = (order ?? own.map((one) => one.id)).filter((one) => byId.has(one))
  const above = effective.filter((one) => one.source !== 'self'), nameOf = (from: string) => families.data?.families.find((one) => one.id === from)?.label ?? (family.parentFamily?.id === from ? family.parentFamily.label : 'a family above')
  const choices = pool.data ? addable(pool.data.attributes, own, effective) : []
  const patch = (link: OwnLink, body: { required?: boolean; channels?: string[] }) => { setSeen((old) => old && { ...old, family: { ...old.family, familyAttributes: old.family.familyAttributes.map((one) => (one.id === link.id ? { ...one, ...body } : one)) } }); void press(async () => must(await send('PATCH', `/family-attributes/${link.id}`, body))) }
  const move = (next: string[]) => { setOrder(next); void press(() => sendAttributeOrder(id, next)) }
  const takeOut = async (link: OwnLink) => {
    if (await press(async () => must(await send('DELETE', `/family-attributes/${link.id}`)))) done(`“${link.attribute.label}” is out of this family. Values in products stay.`, async () => {
      try { await write(async () => must(await send('POST', `/families/${id}/attributes`, { attributeId: link.attributeId, required: link.required, channels: link.channels, sortOrder: link.sortOrder }))); return null } catch (error) { return error instanceof Error ? error.message : 'Try again.' }
    })
  }
  const add = async (picked: string[]) => {
    setAdding(false)
    const last = Math.max(-1, ...own.map((one) => one.sortOrder))
    let count = 0
    for (const attributeId of picked) if (await press(async () => must(await send('POST', `/families/${id}/attributes`, { attributeId, required: false, channels: [], sortOrder: last + 1 + count })))) count++; else break
    if (count) done(`${plural(count, 'attribute')} added. Tick “Needed” where a product cannot go without.`)
  }
  const drop = () => setAsk({
    title: `Delete the family “${family.label}”?`, verb: 'Delete', words: <ul className={c.lines}>{deletionWords(family, { products: family._count.products, attributes: own.length, under: family.childFamilies.length }).map((one) => <li key={one}>{one}</li>)}<li>There is no Undo.</li></ul>,
    run: async () => { const { error } = await send('DELETE', `/families/${id}`); if (error) return refusalWords(error); router.push(LIST); return null },
  })
  return (
    <div className={p.stack}>
      <div className={c.head}>
        <Link className={c.back} href={LIST}><ArrowLeft size={13} aria-hidden /> Families</Link>
        <h2>{family.label}</h2>
        <span className={p.count}><span className={p.mono}>{family.code}</span> · {plural(family._count.products, 'product')}{family.parentFamily && <> · under <Link className={c.back} href={`${LIST}/${family.parentFamily.id}`}>{family.parentFamily.label}</Link></>}
          {family.childFamilies.length > 0 && <> · above {family.childFamilies.map((one, i) => <span key={one.id}>{i > 0 && ', '}<Link className={c.back} href={`${LIST}/${one.id}`}>{one.label}</Link></span>)}</>}</span>
        <span><Button size="sm" onClick={() => setChange({ row: family })}><Pencil size={13} aria-hidden /> Change…</Button><Button size="sm" onClick={drop}><Trash2 size={13} aria-hidden /> Delete…</Button></span>
      </div>
      {family.description && <p className={p.note}>{family.description}</p>}
      {problem && <Banner tone="warning" title="Could not read again" action={<Button size="sm" onClick={() => void refresh()}>Try again</Button>}>{problem} You see what was read before.</Banner>}
      <section className={c.part} aria-label="Its own attributes">
        <header><h3>Its own attributes <small className={p.count}>{own.length}</small></h3><Button size="sm" variant="primary" heldReason={!pool.data ? pool.error ?? 'Reading the attributes…' : choices.length ? null : 'Every attribute is here already.'} onClick={() => setAdding(true)}><Plus size={13} aria-hidden /> Add attributes</Button></header>
        {own.length === 0 ? <p className={p.note}>None yet.{above.length > 0 && ` It takes over ${plural(above.length, 'attribute')} from above.`}</p>
          : <OrderedList label="Its own attributes, in the order of the product page" items={ids} onChange={move} keyboardGrip liveDrag itemLabel={(one) => byId.get(one)?.attribute.label ?? one}
            renderItem={(one) => { const link = byId.get(one)!; return (
              <span className={c.own}>
                <span className={p.name}><b>{link.attribute.label}</b><span className={`${p.sub} ${p.mono}`}>{link.attribute.code}</span></span>
                <span className={p.sub}>{kindWords(link.attribute.type)}</span>
                <Checkbox checked={link.required} label="Needed" aria-label={`${link.attribute.label} is needed`} onChange={(e) => patch(link, { required: e.target.checked })} />
                <MultiSelect size="sm" className={c.where} ariaLabel={`${link.attribute.label} is needed on`} heldReason={link.required ? null : 'Tick “Needed” first.'} placeholder="Everywhere" options={channelChoices(link.channels)} value={link.channels} onChange={(channels) => patch(link, { channels })} formatLabel={(value) => (value.length ? value.map(channelWord).join(', ') : 'Everywhere')} />
              </span>
            ) }}
            renderTrailing={(one) => { const link = byId.get(one)!; return <TooltipPortalProvider><ToolbarButton icon={<Trash2 size={13} aria-hidden />} label={`Take ${link.attribute.label} out of the family`} onClick={() => void takeOut(link)} /></TooltipPortalProvider> }} />}
      </section>
      {above.length > 0 && (
        <section className={c.part} aria-label="From the families above">
          <header><h3>From the families above <small className={p.count}>{above.length}</small></h3><span className={p.sub}>Change them there. This family can add to them, never take one away.</span></header>
          <SummaryTable label="From the families above" stackOnPhone columns={['Attribute', 'Kind', 'Needed', 'From']} align={['left', 'left', 'left', 'left']} rows={above.map((one) => { const what = pool.data?.attributes.find((a) => a.id === one.attributeId); return {
            id: one.attributeId, cells: [<><b>{what?.label ?? '…'}</b> <span className={`${p.sub} ${p.mono}`}>{what?.code}</span></>, what ? kindWords(what.type) : '…', needWords(one), <Link key="from" className={c.back} href={`${LIST}/${one.source}`}>{nameOf(one.source)}</Link>],
          } })} />
        </section>
      )}
      <ResourcePickerDialog open={adding} title="Add attributes" noun={{ one: 'attribute', other: 'attributes' }} choices={choices} initialSelected={[]} searchPlaceholder="Name, group or code" onCancel={() => setAdding(false)} onDone={(picked) => void add(picked)} />
      <FamilyWindow open={change} families={families.data?.families ?? []} onClose={() => setChange(null)} onSaved={(_id, words) => { setChange(null); void refresh(); void families.reload(); done(words) }} />
      <AskWindow ask={ask} onClose={() => setAsk(null)} />
    </div>
  )
}
