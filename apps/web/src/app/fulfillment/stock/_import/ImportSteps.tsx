'use client'

/**
 * ISR v2 ST-16 — the import's first three steps (board S11b) and the five-step bar (S11, S11P).
 *
 *   StepBar      Upload · Map · Resolve · Preview · Apply (done ones ticked, the current one strong; a done step can be
 *                opened again by click or Enter)
 *   UploadCard   drop or choose a file (csv · tsv · txt · xlsx · json, ≤ 10 MB, ≤ 5 000 rows), paste from the
 *                clipboard, the saved column mappings (20 kept, last used first)
 *   MapCard      Field · Column in your file · where the header comes from; SET / ADJUST; Warehouse / Channel / Both;
 *                Pin as channel override; Location (all rows go there; FBA is not offered); the live count of rows kept
 *                and dropped (+ the dropped rows file); the file's first rows
 *   ResolveCard  how each SKU was matched (a bar that filters the rows), the rows that need a person: the fuzzy match
 *                to confirm or a product to pick, save as alias, Assign, Skip / Restore
 */
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, ClipboardPaste, Download, Search, Upload } from 'lucide-react'
import { Banner, Card, Disclosure, FileDropzone, Modal } from '@/design-system/components'
import { StageBar, type StageTone } from '@/design-system/charts/stage-bar'
import { downloadCsv } from '@/design-system/grid'
import { Button, Checkbox, Input, SegmentedControl, Select, Tag, Textarea } from '@/design-system/primitives'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { searchProducts, type ProductHit } from './importApi'
import {
  ACCEPT, MAX_BYTES, STEPS, TIER_ORDER, TIER_WORDS, columnFor, droppedCsv, droppedWords, headerOrigin, needsLook,
  openUnresolved, pageOf, savedMappingNames, setColumn, tierCounts, tierOf,
  type MapField, type ResolutionTier, type StockLocation, type WizardStep,
} from './importModel'
import type { ImportWizard } from './useImportWizard'
import s from './import.module.css'

const STEP_WORDS: Record<WizardStep, [string, string]> = {
  UPLOAD: ['Upload', 'file or paste'],
  MAP: ['Map', 'columns, mode, target'],
  RESOLVE: ['Resolve', 'match every SKU'],
  PREVIEW: ['Preview', 'every row, before → after'],
  APPLY: ['Apply', 'one job, cancel, revert once'],
}

export function StepBar({ step, phone, onStep }: { step: WizardStep; phone: boolean; onStep: (s: WizardStep) => void }) {
  const at = STEPS.indexOf(step)
  return (
    <ol className={s.stepper} aria-label="Import steps">
      {STEPS.map((id, i) => {
        const done = i < at && step !== 'APPLY'
        const finished = step === 'APPLY' && i < at
        const cls = `${s.step} ${done || finished ? s.stepDone : ''} ${i === at ? s.stepCur : ''}`
        const [label, sub] = STEP_WORDS[id]
        const body = (
          <>
            <span className={s.stepNo} aria-hidden>{done || finished ? <Check size={13} /> : i + 1}</span>
            <span className={s.stepText}><span>{label}</span>{!phone && <span>{sub}</span>}</span>
          </>
        )
        return (
          <li key={id} className={cls} aria-current={i === at ? 'step' : undefined}>
            {done
              ? <Button size="sm" variant="ghost" touch={phone} className={s.row} aria-label={`Back to ${label}`} onClick={() => onStep(id)}>{body}</Button>
              : body}
          </li>
        )
      })}
    </ol>
  )
}

// ── 1 · Upload ──────────────────────────────────────────────────────────────────────────────────────────────────────

export function UploadCard({ w, held, phone }: { w: ImportWizard; held: string | null; phone: boolean }) {
  const [pasting, setPasting] = useState(false)
  const [text, setText] = useState('')
  const zone = useRef<HTMLDivElement | null>(null)
  const [saved, setSaved] = useState<ReturnType<typeof savedMappingNames>>([])
  useEffect(() => { setSaved(savedMappingNames(typeof window === 'undefined' ? null : window.localStorage)) }, [])
  const choose = () => zone.current?.querySelector<HTMLInputElement>('input[type=file]')?.click()
  const paste = async () => {
    try {
      const clip = await navigator.clipboard.readText()
      if (clip.trim()) { await w.takeText(clip); return }
    } catch { /* no clipboard access: the box below takes the paste */ }
    setPasting(true)
  }
  return (
    <Card header="1 · Upload" headingLevel={2}>
      <div className={s.cardBody}>
        <div ref={zone} className={s.drop}>
          <FileDropzone
            accept={ACCEPT}
            maxBytes={MAX_BYTES}
            disabled={!!held || w.busy}
            onFiles={(files) => { if (files[0]) void w.takeFile(files[0]) }}
            hint="csv · tsv · txt · xlsx · json · up to 10 MB and 5 000 rows"
            labels={{ prompt: w.busy ? 'Reading the file…' : 'Drop a file or choose one' }}
          />
          <div className={s.row}>
            <Button variant="primary" size="sm" touch={phone} heldReason={held ?? (w.busy ? 'Reading the file…' : null)} onClick={choose}><Upload size={14} aria-hidden /> Choose file</Button>
            <Button size="sm" touch={phone} heldReason={held ?? (w.busy ? 'Reading the file…' : null)} onClick={() => void paste()}><ClipboardPaste size={14} aria-hidden /> Paste from clipboard</Button>
          </div>
        </div>
        {w.uploadError && <Banner tone="danger" title="The file was not read">{w.uploadError}</Banner>}
        {pasting && (
          <div className={s.cardBody}>
            <Textarea
              rows={6}
              aria-label="Paste the rows"
              placeholder={'sku,quantity\nGAL-JK-BLK-M,+5\nGAL-JK-YEL-L,-2'}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <div className={s.row}>
              <Button size="sm" variant="primary" touch={phone} heldReason={text.trim() ? held : 'Paste rows first'} onClick={() => void w.takeText(text)}>Read the rows</Button>
              <Button size="sm" variant="quiet" touch={phone} onClick={() => { setPasting(false); setText('') }}>Cancel</Button>
            </div>
          </div>
        )}
        <div className={s.cardBody}>
          <p className={s.h3}>Saved column mappings ({saved.length ? `${saved.length} kept` : '20 kept'}, last used first)</p>
          {saved.length
            ? <div className={s.chips}>{saved.map((m) => <Tag key={m.key} tone="neutral" title={`Columns: ${m.columns}. Used again by itself for a file with the same headers.`}>{m.name}</Tag>)}</div>
            : <p className={s.foot}>None yet. A mapping you confirm comes back by itself for the next file with the same headers.</p>}
        </div>
      </div>
    </Card>
  )
}

// ── 2 · Map ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const FIELDS: Array<{ field: MapField; label: string; required?: boolean; note?: string }> = [
  { field: 'identifier', label: 'SKU', required: true, note: 'SKU, ASIN, EAN or name' },
  { field: 'quantity', label: 'Qty', required: true },
  { field: 'follow', label: 'Follow', note: 'Follow, Pinned or Paused' },
  { field: 'buffer', label: 'Buffer', note: 'units kept back from channels' },
  { field: 'unitCost', label: 'Unit cost', note: 'optional · a cost layer for units added' },
  { field: 'notes', label: 'Notes', note: 'optional · on the movement' },
  { field: 'channel', label: 'Channel', note: 'optional · Channel or Both' },
  { field: 'marketplace', label: 'Market', note: 'optional · Channel or Both' },
]

const TARGET_HELP = {
  WAREHOUSE: 'Auto-syncs every channel where the product is listed (recommended).',
  CHANNEL: 'Pushes quantities straight to the matched channel listings.',
  BOTH: 'Updates the warehouse pool AND pushes directly to matched listings.',
} as const

export function MapCard({ w, locations, held, phone }: { w: ImportWizard; locations: readonly StockLocation[]; held: string | null; phone: boolean }) {
  const file = w.parsedFile
  if (!file) return null
  const idMapped = !!columnFor(w.colMap, 'identifier')
  const qtyMapped = !!columnFor(w.colMap, 'quantity')
  const kept = w.built.rows.length
  const dropped = w.built.dropped.length
  const live = !idMapped || !qtyMapped
    ? `Map the ${!idMapped && !qtyMapped ? 'SKU and Qty columns' : !idMapped ? 'SKU column' : 'Qty column'} to go on.`
    : `Live: ${kept} ${kept === 1 ? 'row' : 'rows'} kept${dropped ? ` · ${dropped} dropped (${droppedWords(w.built.dropped)})` : ''} · FBA locations are not offered.`
  const nextHeld = held ?? (w.busy ? 'Matching the SKUs…' : !idMapped || !qtyMapped ? 'Map the SKU and Qty columns first' : kept === 0 ? 'No row is left after the mapping: see the dropped rows' : !w.locationCode ? 'Pick the location first' : null)
  const loc = locations.find((l) => l.code === w.locationCode)
  return (
    <Card header="2 · Map" description={`${file.filename} · ${file.totalRows.toLocaleString('en-GB')} rows`} headingLevel={2}>
      <div className={s.cardBody}>
        <div className={s.mapGrid} role="group" aria-label="Columns">
          <span className={s.mapHead}>Field</span><span className={s.mapHead}>Column in your file</span><span className={s.mapHead} aria-hidden />
          {FIELDS.map(({ field, label, required, note }) => {
            const col = columnFor(w.colMap, field)
            return (
              <MapRow key={field} label={label} required={required}>
                <Select size="sm" touch={phone} aria-label={`${label} column`} value={col} onChange={(e) => w.setColMap(setColumn(w.colMap, field, e.target.value))}>
                  <option value="">—</option>
                  {file.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                </Select>
                <span className={s.sub}>{(col && headerOrigin(col)) ?? note ?? ''}</span>
              </MapRow>
            )
          })}
          <MapRow label="Location">
            <Select size="sm" touch={phone} aria-label="Location" value={w.locationCode} onChange={(e) => w.setLocationCode(e.target.value)}>
              {!w.locationCode && <option value="">Pick a location</option>}
              {locations.map((l) => <option key={l.code} value={l.code}>{l.code} — {l.name}</option>)}
            </Select>
            <span className={s.sub}>{loc ? `all rows → ${loc.code}` : 'one location per import'}</span>
          </MapRow>
        </div>
        <SegmentedControl
          ariaLabel="Mode"
          value={w.mode}
          onChange={(v) => w.setMode(v as 'SET' | 'ADJUST')}
          options={[{ value: 'SET', label: 'SET · set the count' }, { value: 'ADJUST', label: 'ADJUST · add or remove' }]}
        />
        <div className={s.cardBody}>
          <SegmentedControl
            ariaLabel="Target"
            value={w.target}
            onChange={(v) => w.setTarget(v as 'WAREHOUSE' | 'CHANNEL' | 'BOTH')}
            options={[{ value: 'WAREHOUSE', label: 'Warehouse' }, { value: 'CHANNEL', label: 'Channel' }, { value: 'BOTH', label: 'Both' }]}
          />
          <span className={s.sub}>{TARGET_HELP[w.target]}</span>
          {w.target !== 'WAREHOUSE' && (
            <Checkbox
              checked={w.pinOverride}
              onChange={(e) => w.setPinOverride(e.target.checked)}
              label={<span>Pin as channel override <span className={s.sub}>(Channel or Both) — the listing stops following warehouse stock until unpinned. Off = one-time push; future warehouse changes keep syncing.</span></span>}
            />
          )}
        </div>
        <p className={`${s.foot} ${kept === 0 && idMapped && qtyMapped ? s.danger : ''}`} role="status">{live}</p>
        {(dropped > 0 || file.truncated) && (
          <div className={s.between}>
            {file.truncated && <span className={s.warn}>The file has {file.totalRows.toLocaleString('en-GB')} rows: only the first {file.rows.length.toLocaleString('en-GB')} are imported.</span>}
            {dropped > 0 && <Button size="sm" variant="quiet" touch={phone} onClick={() => downloadCsv('import-dropped-rows.csv', droppedCsv(w.built.dropped))}><Download size={13} aria-hidden /> Dropped rows</Button>}
          </div>
        )}
        {file.preview.length > 0 && (
          <Disclosure summary="The file’s first rows">
            <div className={s.preview}>
              {[file.headers.map((h) => (w.colMap[h] ? `${h} → ${w.colMap[h]}` : h)).join('  |  '), ...file.preview.slice(0, 5).map((r) => file.headers.map((h) => String(r[h] ?? '')).join('  |  '))].join('\n')}
            </div>
          </Disclosure>
        )}
        <div className={s.between}>
          <Button size="sm" touch={phone} onClick={() => w.setStep('UPLOAD')}>Back</Button>
          <Button size="sm" variant="primary" touch={phone} heldReason={nextHeld} onClick={() => void w.toResolve()}>Next: match the SKUs</Button>
        </div>
      </div>
    </Card>
  )
}

function MapRow({ label, required, children }: { label: string; required?: boolean; children: ReactNode }) {
  return (
    <>
      <span className={s.mapField}>{label}{required && <span className={s.req} aria-label="required">*</span>}</span>
      {children}
    </>
  )
}

// ── 3 · Resolve ─────────────────────────────────────────────────────────────────────────────────────────────────────

const TIER_TONE: Record<ResolutionTier, 'success' | 'info' | 'warning' | 'danger' | 'neutral'> = {
  EXACT: 'success', ALIAS: 'info', CHANNEL_SKU: 'warning', BARCODE: 'success', FUZZY_NAME: 'warning', UNRESOLVED: 'danger',
}
const TIER_BAR: Record<ResolutionTier, StageTone> = {
  EXACT: 'good', ALIAS: 'cat-1', CHANNEL_SKU: 'cat-2', BARCODE: 'cat-3', FUZZY_NAME: 'warn', UNRESOLVED: 'bad',
}
type ResolveFilter = ResolutionTier | 'attention' | 'skipped' | null

export function ResolveCard({ w, held, phone }: { w: ImportWizard; held: string | null; phone: boolean }) {
  const counts = useMemo(() => tierCounts(w.resolved), [w.resolved])
  const attention = useMemo(() => w.resolved.filter(needsLook).length, [w.resolved])
  const [filter, setFilter] = useState<ResolveFilter>(attention > 0 ? 'attention' : null)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)
  const [assigning, setAssigning] = useState<number | null>(null)
  const entries = useMemo(() => w.resolved.map((row, idx) => ({ row, idx })).filter(({ row }) => (
    filter === null ? true
      : filter === 'attention' ? needsLook(row)
        : filter === 'skipped' ? !!row._skipped
          : !row._skipped && tierOf(row) === filter
  )), [w.resolved, filter])
  const shown = pageOf(entries, page, pageSize)
  const unresolved = openUnresolved(w.resolved)
  const total = w.resolved.length
  const segments = [
    ...TIER_ORDER.map((t) => ({ id: t, label: TIER_WORDS[t], value: counts[t], tone: TIER_BAR[t], heldReason: `No row matched by ${TIER_WORDS[t].toLowerCase()}` })),
    ...(counts.skipped ? [{ id: 'skipped', label: 'Skipped', value: counts.skipped, tone: 'neutral' as const }] : []),
  ]
  return (
    <Card header="3 · Resolve" headingLevel={2}>
      <div className={s.cardBody}>
        <StageBar
          label="How each SKU was matched"
          title="How each SKU was matched"
          summary={<><b>{total.toLocaleString('en-GB')}</b> rows{unresolved ? <> · <span className={s.danger}>{unresolved} unresolved</span></> : null}</>}
          noun="rows"
          percent
          segments={segments}
          selected={filter === 'attention' ? null : filter}
          onSelect={(id) => { setFilter((id as ResolveFilter) ?? null); setPage(1) }}
          phone="grid"
          size={phone ? 'sm' : undefined}
        />
        <div className={s.between}>
          <SegmentedControl
            ariaLabel="Rows shown"
            size="sm"
            value={filter === 'attention' ? 'attention' : filter === null ? 'all' : 'tier'}
            onChange={(v) => { setFilter(v === 'attention' ? 'attention' : null); setPage(1) }}
            options={[
              { value: 'attention', label: `Needs a look (${attention})` },
              { value: 'all', label: `All (${total})` },
              ...(filter && filter !== 'attention' ? [{ value: 'tier', label: filter === 'skipped' ? 'Skipped' : TIER_WORDS[filter as ResolutionTier] }] : []),
            ]}
          />
          <span className={s.sub}>A fuzzy match and a product you pick are saved as aliases (untick to not save).</span>
        </div>
        {entries.length === 0 ? (
          <p className={s.foot}>{filter === 'attention' ? 'Every SKU is matched: nothing needs a look.' : 'No row here.'}</p>
        ) : (
          <div className={s.resolveGrid} role="group" aria-label="SKU matches">
            <span className={s.mapHead}>In your file</span>
            <span className={s.mapHead}>Product</span>
            <span className={s.mapHead}>Alias</span>
            <span className={s.mapHead} aria-hidden />
            {shown.map(({ row, idx }) => {
              const pick = row._override ?? (row.tier !== 'UNRESOLVED' && row.resolvedSku ? { productId: row.productId!, sku: row.resolvedSku, name: row.productName ?? '' } : null)
              const top = row.candidates?.[0]
              const fuzzy = row.tier === 'FUZZY_NAME' && !row._override
              const canAlias = !!row._override || row.tier === 'FUZZY_NAME'
              return (
                <Fragment key={idx}>
                  <span className={`${s.mono} ${row._skipped ? s.skipped : ''}`}>{row.raw}</span>
                  <span className={s.pick}>
                    {row._skipped ? <span className={s.muted}>Skipped: not imported</span>
                      : fuzzy && row.candidates.length > 0 ? (
                        <Select
                          size="sm"
                          touch={phone}
                          aria-label={`Product for ${row.raw}`}
                          value={row.productId ?? top?.productId ?? ''}
                          onChange={(e) => { const c = row.candidates.find((x) => x.productId === e.target.value); if (c) w.assign(idx, { productId: c.productId, sku: c.sku, name: c.name }) }}
                        >
                          {row.candidates.slice(0, 5).map((c) => <option key={c.productId} value={c.productId}>{c.sku} · fuzzy, {c.score} {c.score === 1 ? 'word' : 'words'} alike</option>)}
                        </Select>
                      ) : pick ? (
                        <span><span className={s.mono}>{pick.sku}</span> <span className={s.sub}>{pick.name}</span> <Tag tone={TIER_TONE[tierOf(row)]}>{row._override ? 'picked' : TIER_WORDS[row.tier]}</Tag></span>
                      ) : (
                        <Button size="sm" touch={phone} heldReason={held} onClick={() => setAssigning(idx)}>Pick a product…</Button>
                      )}
                  </span>
                  <span>
                    {canAlias && !row._skipped
                      ? <Checkbox checked={row._saveAlias !== false} onChange={(e) => w.setSaveAlias(idx, e.target.checked)} label="save as alias" />
                      : <span className={s.muted}>—</span>}
                  </span>
                  <span className={s.rowEnd}>
                    {!row._skipped && <Button size="sm" touch={phone} heldReason={held} onClick={() => setAssigning(idx)}><Search size={12} aria-hidden /> Assign</Button>}
                    <Button size="sm" variant="quiet" touch={phone} onClick={() => w.skip(idx, !row._skipped)}>{row._skipped ? 'Restore' : 'Skip'}</Button>
                  </span>
                </Fragment>
              )
            })}
          </div>
        )}
        {entries.length > pageSize && (
          <AreaGridFooter offset={(page - 1) * pageSize} pageSize={pageSize} total={entries.length} onPage={(o) => setPage(Math.floor(o / pageSize) + 1)} onPageSize={(n) => { setPageSize(n); setPage(1) }} />
        )}
        {unresolved > 0 && <p className={s.foot}>{unresolved} unresolved {unresolved === 1 ? 'row is' : 'rows are'} not imported unless you pick a product: the preview shows {unresolved === 1 ? 'it' : 'them'} as Skipped.</p>}
        <div className={s.between}>
          <Button size="sm" touch={phone} onClick={() => w.setStep('MAP')}>Back</Button>
          <Button size="sm" variant="primary" touch={phone} heldReason={held ?? (w.busy ? 'Reading the preview…' : w.resolved.every((r) => r._skipped) ? 'Every row is skipped' : null)} onClick={() => void w.toPreview()}>Next: preview</Button>
        </div>
      </div>
      {assigning !== null && (
        <AssignDialog
          raw={w.resolved[assigning]?.raw ?? ''}
          phone={phone}
          onClose={() => setAssigning(null)}
          onPick={(p) => { w.assign(assigning, { productId: p.id, sku: p.sku, name: p.name }); setAssigning(null) }}
        />
      )}
    </Card>
  )
}

/** Search a product for a row (debounced; a slow answer never overwrites a newer one). */
export function AssignDialog({ raw, phone, onClose, onPick, title = 'Assign a product' }: { raw: string; phone: boolean; onClose: () => void; onPick: (p: ProductHit) => void; title?: string }) {
  const [q, setQ] = useState(raw)
  const [hits, setHits] = useState<ProductHit[] | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  useEffect(() => {
    if (!q.trim()) { setHits([]); return }
    const ctrl = new AbortController()
    const t = setTimeout(() => {
      searchProducts(q.trim(), ctrl.signal)
        .then((h) => { if (!ctrl.signal.aborted) { setHits(h); setFailed(null) } })
        .catch((e: unknown) => { if (!ctrl.signal.aborted) setFailed(e instanceof Error ? e.message : String(e)) })
    }, 250)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [q])
  return (
    <Modal open onClose={onClose} size="md" title={title} subtitle={raw ? <>For <span className={s.mono}>{raw}</span></> : undefined}>
      <div className={s.cardBody}>
        <Input autoFocus touch={phone} aria-label="Search a product" placeholder="Search SKU or product name" leadingIcon={<Search size={14} aria-hidden />} value={q} onChange={(e) => setQ(e.target.value)} />
        {failed && <Banner tone="danger" title="The search did not answer">{failed}</Banner>}
        <div className={s.hits}>
          {hits === null ? <span className={s.muted}>Searching…</span>
            : hits.length === 0 ? <span className={s.muted}>{q.trim() ? 'No product found.' : 'Type a SKU or a name.'}</span>
              : hits.map((p) => (
                <Button key={p.id} variant="ghost" touch={phone} block onClick={() => onPick(p)}>
                  <span className={s.mono}>{p.sku}</span> <span className={s.sub}>{p.name}</span>
                </Button>
              ))}
        </div>
      </div>
    </Modal>
  )
}
