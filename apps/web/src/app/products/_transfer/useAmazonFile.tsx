'use client'

/**
 * "Amazon's own file (.xlsm)" (24 December 2026): the choice inside Export of the product sheet and of Import & export. It writes
 * the template the shop once uploaded, through the same door as Channels → Mapping → Export; stock is never in it.
 */
import { useEffect, useState } from 'react'
import type { MappingSetSummary } from '@nexus/shared/channel-mapping'
import { Banner, Field, Listbox } from '@/design-system/components'
import { Toggle } from '@/design-system/primitives'
import { num } from '@/design-system/lib/format'
import { errorText, exportMappingSet, listMappingSets, saveFile } from '../../channels/mapping/files/api'
import { exportSummarySentence, needsTemplateUpload } from '../../channels/mapping/files/model'
import { TemplateUpload } from '../../channels/mapping/files/TemplateUpload'
import { amazonBlocker, amazonForms, firstForm, formWords, STOCK_LEFT_OUT } from './amazonFile'

export function useAmazonFile({ on, market, skus }: { on: boolean; market: string; skus: string[] }) {
  const [forms, setForms] = useState<MappingSetSummary[] | null>(null), [form, setForm] = useState(''), [prices, setPrices] = useState(true), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), [upload, setUpload] = useState(false), [done, setDone] = useState<{ file: string; words: string; notes: string[] } | null>(null), [look, setLook] = useState(0)
  useEffect(() => {
    if (!on) return
    const stop = new AbortController()
    listMappingSets(stop.signal).then((sets) => { const mine = amazonForms(sets); setForms(mine); setForm((f) => (mine.some((x) => x.id === f) ? f : firstForm(mine, market))) }).catch((e) => { if (!stop.signal.aborted) { setForms([]); setProblem(errorText(e)) } })
    return () => stop.abort()
  }, [on, market, look])
  const run = async (): Promise<boolean> => {
    setBusy(true); setProblem(null); setDone(null)
    try {
      const out = await exportMappingSet(form, { skus, includePrices: prices }), file = out.filename ?? 'Amazon.xlsm'
      saveFile(out.blob, file)
      const cut = (out.summary?.truncated?.items ?? []).map((t) => `${t.sku}: ${t.label} has ${t.held} values, the file has room for ${t.columns}`)
      setDone({ file, words: out.summary ? exportSummarySentence(out.summary, num) : 'The file is written.', notes: [...cut, ...(out.summary?.notes?.items ?? [])] })
      return true
    } catch (e) { setProblem(errorText(e)); if (needsTemplateUpload(errorText(e))) setUpload(true); return false } finally { setBusy(false) }
  }
  const none = forms?.length === 0 && !problem
  const element = !on ? null : (
    <>
      {problem && <Banner tone="danger" title="The file could not be made">{problem}</Banner>}
      {done && <Banner tone="success" title={`Downloaded ${done.file}`}>{done.words}{done.notes.length > 0 && <ul>{done.notes.map((n) => <li key={n}>{n}</li>)}</ul>}</Banner>}
      {(none || upload) && <Field label="Amazon's template" hint="Download it once in Seller Central (Catalogue → Add products via upload) and give it to Nexus. It stays here."><TemplateUpload onUploaded={() => { setProblem(null); setLook((n) => n + 1) }} /></Field>}
      {!!forms?.length && <Field label="Template" hint="One template per country and kind of product. The whole family comes with each product."><Listbox ariaLabel="Template" width="100%" options={forms.map((f) => ({ value: f.id, label: formWords(f) }))} value={form} onChange={setForm} disabled={busy} emptyLabel="Choose the template" /></Field>}
      <Field label="Prices" hint="Off: the price cells stay empty, and Amazon keeps its prices."><Toggle checked={prices} onChange={setPrices} aria-label="Put the prices in the file" /></Field>
      <p>{STOCK_LEFT_OUT}</p>
    </>
  )
  return { element, run, busy, blocker: on ? amazonBlocker(forms, form, skus) : null }
}
