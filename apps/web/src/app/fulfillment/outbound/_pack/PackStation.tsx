'use client'

/**
 * Outbound › Shipments › Pack (`/fulfillment/outbound/pack/<shipmentId>`, plan U4, P3 §3.4). A floor screen, phone
 * first, top to bottom in the order the packer works:
 *
 *   Scan       the scan box (focused; a scanner types the SKU and Enter), what the last scan did, the lines with their
 *              state. "Split" swaps the box for a move quantity per line → Confirm split (a new package of the order).
 *   Box        weight (needed) and size, with the weight check against the products' weights
 *   Customs    international only: HS code and origin per line, what blocks the label
 *   Notes
 *   Bar        stays at the bottom: what is left, and Mark packed (it says why it waits) → Shipments with the order open
 *
 * Who packed is the signed-in person (Outbound T3: the API reads the session; the page sends nothing). A refused move
 * (409 from the state table, 403 when signed out) is said in words in a Banner, never a silent toast.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Boxes, CheckCircle2, FileText, ScanLine } from 'lucide-react'
import { Banner, Card, EmptyState, Field, SummaryTable, ToastProvider, useToast } from '@/design-system/components'
import {
  GridCard, GridFooterStrip, NexusGrid, useGridShortcuts, type ColDef, type GridShortcut, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button, InfoTip, Input, SegmentedControl, Skeleton, Tag, Textarea } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { useTranslations } from '@/lib/i18n/use-translations'
import { emitInvalidation } from '@/lib/sync/invalidation-channel'
import { useRouter } from '@/lib/workspaces/navigation'
import { OutboundFrame } from '../_shell/OutboundShell'
import { readRefusal, refusalWords, type ShipmentRefusalBody } from '../_lib/shipmentAnswer'
import {
  afterPackHref, applyScan, canSplit, clampMove, lineState, measureText, moneyWords, packBody, packHeldReason, scanNotice,
  shipmentSubtitle, splitPlan, statusBlock, unitsLeft, weightCheck,
  type CustomsPreflight, type PackForm, type PackShipment, type ScanCounts, type ScanOutcome,
} from './packModel'
import s from './pack.module.css'

type Mode = 'scan' | 'split'

interface LineRow { id: string; sku: string; quantity: number; scanned: number }

const ROW_ID: NonNullable<NexusGridProps<LineRow>['getRowId']> = (p) => p.data.id

const StateCell = ({ data }: ICellRendererParams<LineRow>) => {
  if (!data) return null
  const state = lineState({ id: data.id, sku: data.sku, quantity: data.quantity, productId: null }, data.scanned)
  return <Tag tone={state.tone}>{state.label}</Tag>
}

const LINE_COLUMNS: ColDef<LineRow>[] = [
  { colId: 'sku', headerName: 'SKU', field: 'sku', minWidth: 130, flex: 1, sortable: false },
  { colId: 'quantity', headerName: 'Expected', field: 'quantity', minWidth: 80, width: 100, sortable: false, type: 'rightAligned' },
  { colId: 'scanned', headerName: 'Scanned', field: 'scanned', minWidth: 80, width: 100, sortable: false, type: 'rightAligned' },
  { colId: 'state', headerName: 'State', cellRenderer: StateCell, minWidth: 100, width: 120, sortable: false },
]

const EMPTY_FORM: PackForm = { weight: '', length: '', width: '', height: '', notes: '' }

export default function PackStation({ shipmentId }: { shipmentId: string }) {
  return (
    <ToastProvider>
      <Station shipmentId={shipmentId} />
    </ToastProvider>
  )
}

function Station({ shipmentId }: { shipmentId: string }) {
  const router = useRouter()
  const { toast } = useToast()
  const { t } = useTranslations()
  const { status: authStatus, has } = useAuth()
  const canManage = authStatus !== 'authed' || has('outbound.manage')

  // ── Read: the shipment, and the customs preflight beside it ──
  const [shipment, setShipment] = useState<PackShipment | null>(null)
  const [readError, setReadError] = useState<{ words: string; missing: boolean } | null>(null)
  const [customs, setCustoms] = useState<CustomsPreflight | null>(null)
  const [customsError, setCustomsError] = useState<string | null>(null)
  const [form, setForm] = useState<PackForm>(EMPTY_FORM)
  const load = useCallback(async () => {
    setReadError(null)
    try {
      const [shipRes, customsRes] = await Promise.all([
        fetch(`${getBackendUrl()}/api/fulfillment/shipments/${shipmentId}`, { cache: 'no-store' }),
        fetch(`${getBackendUrl()}/api/fulfillment/shipments/${shipmentId}/customs-preflight`, { cache: 'no-store' }).catch(() => null),
      ])
      if (!shipRes.ok) {
        setReadError({ words: await readRefusal(shipRes, 'open the pack station'), missing: shipRes.status === 404 })
        return
      }
      const next = await shipRes.json() as PackShipment
      setShipment(next)
      // What an earlier pack stored comes back into the fields.
      setForm({ weight: measureText(next.weightGrams), length: measureText(next.lengthCm), width: measureText(next.widthCm), height: measureText(next.heightCm), notes: next.notes ?? '' })
      if (customsRes?.ok) { setCustoms(await customsRes.json() as CustomsPreflight); setCustomsError(null) }
      else { setCustoms(null); setCustomsError(customsRes ? await readRefusal(customsRes, 'read the customs check') : 'No answer.') }
    } catch (e) {
      setReadError({ words: e instanceof Error ? e.message : 'The shipment could not be read.', missing: false })
    }
  }, [shipmentId])
  useEffect(() => { void load() }, [load])

  // ── Scan ──
  const [mode, setMode] = useState<Mode>('scan')
  const [counts, setCounts] = useState<ScanCounts>({})
  const [lastScan, setLastScan] = useState<ScanOutcome | null>(null)
  const [code, setCode] = useState('')
  const scanRef = useRef<HTMLInputElement>(null)
  const items = useMemo(() => shipment?.items ?? [], [shipment])
  const onScan = useCallback(() => {
    const result = applyScan(items, counts, code)
    setCounts(result.counts)
    setLastScan(result.outcome)
    setCode('')
  }, [items, counts, code])
  const resetScans = useCallback(() => { setCounts({}); setLastScan(null); scanRef.current?.focus() }, [])
  const rows = useMemo<LineRow[]>(() => items.map((it) => ({ id: it.id, sku: it.sku, quantity: it.quantity, scanned: counts[it.id] ?? 0 })), [items, counts])
  const left = unitsLeft(items, counts)
  const notice = scanNotice(lastScan)

  // ── Pack ──
  const [saving, setSaving] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const held = shipment ? packHeldReason({ status: shipment.status, items, counts, weight: form.weight, saving, splitting: mode === 'split', canManage }) : 'Reading…'
  const pack = useCallback(async () => {
    if (!shipment || held) return
    setSaving(true)
    setRefusal(null)
    try {
      const res = await fetch(`${getBackendUrl()}/api/fulfillment/shipments/${shipment.id}/pack`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(packBody(form, items)),
      })
      if (!res.ok) { setRefusal(await readRefusal(res, 'pack')); return }
      const out = await res.json().catch(() => null) as { orderId?: string | null } | null
      toast(t('pack.toast.packed'), 'success')
      emitInvalidation({ type: 'shipment.updated', id: shipment.id })
      router.push(afterPackHref(out?.orderId ?? shipment.orderId))
    } catch (e) {
      setRefusal(e instanceof Error ? e.message : t('pack.toast.packFailed'))
    } finally {
      setSaving(false)
    }
  }, [shipment, held, form, items, toast, t, router])

  // ── Split ──
  const [moves, setMoves] = useState<Record<string, number>>({})
  const [splitting, setSplitting] = useState(false)
  const split = useMemo(() => splitPlan(items, moves), [items, moves])
  const switchMode = useCallback((next: string) => {
    setMode(next as Mode)
    setMoves({})
    if (next === 'scan') window.setTimeout(() => scanRef.current?.focus(), 0)
  }, [])
  const confirmSplit = useCallback(async () => {
    if (!shipment || split.heldReason) return
    setSplitting(true)
    setRefusal(null)
    try {
      // One key per Split intent (COMMAND_SCOPES): a resend after a lost answer replays, never makes a second parcel.
      const { response: res, body: out } = await sendCommand<{ created?: { id?: string } } & ShipmentRefusalBody>(commandKeyFor(`split:${shipment.id}`), `${getBackendUrl()}/api/fulfillment/shipments/${shipment.id}/split`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: split.items }),
      })
      if (!res.ok) { setRefusal(refusalWords(res.status, out, 'split it')); return }
      toast(t('pack.split.toast.created'), 'success')
      emitInvalidation({ type: 'shipment.created', id: out?.created?.id })
      // The lines changed: the scans start again on what stays in this box.
      setCounts({})
      setLastScan(null)
      switchMode('scan')
      void load()
    } catch (e) {
      setRefusal(e instanceof Error ? e.message : 'The split did not go through.')
    } finally {
      setSplitting(false)
    }
  }, [shipment, split, toast, t, switchMode, load])

  const printSlip = useCallback(() => {
    window.open(`${getBackendUrl()}/api/fulfillment/shipments/${shipmentId}/pack-slip.html`, '_blank', 'noopener')
  }, [shipmentId])
  const back = useCallback(() => router.push(afterPackHref(shipment?.orderId)), [router, shipment])

  // ── Keys (ONE info icon in the lines' footer lists them) ──
  const hostRef = useRef<HTMLDivElement>(null)
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Scan box', run: () => { if (mode !== 'scan') switchMode('scan'); scanRef.current?.focus() } },
    { key: 's', label: 'Scan or split', run: () => switchMode(mode === 'scan' ? 'split' : 'scan'), disabled: shipment && !canSplit(shipment.status) ? 'This shipment cannot be split' : false },
    { key: 'm', label: 'Mark packed', run: () => void pack(), disabled: held ?? false },
  ]
  const hints = useGridShortcuts(hostRef, shortcuts)
  const keysTip = `Keys: a scanner types the SKU and Enter · ${hints.filter((h) => !h.disabled).map((h) => `${h.keyLabel} ${h.label}`).join(' · ')}`

  const frameActions = (
    <>
      <Button size="sm" onClick={printSlip}><FileText size={13} aria-hidden /> {t('pack.printPackSlip')}</Button>
      <Button size="sm" onClick={back}><ArrowLeft size={13} aria-hidden /> {t('common.back')}</Button>
    </>
  )

  if (readError) {
    return (
      <OutboundFrame title={t('pack.title')} actions={frameActions} kind="page">
        <EmptyState
          title={readError.missing ? t('pack.notFound') : 'The shipment could not be read'}
          description={readError.words}
          action={readError.missing
            ? <Button size="sm" onClick={back}>Open Shipments</Button>
            : <Button size="sm" onClick={() => void load()}>Try again</Button>}
        />
      </OutboundFrame>
    )
  }

  if (!shipment) {
    return (
      <OutboundFrame title={t('pack.title')} actions={frameActions} kind="page">
        <div className={s.page} aria-busy="true" aria-label={t('pack.loading')}>
          <Skeleton height={44} />
          <Skeleton height={160} />
          <Skeleton height={120} />
        </div>
      </OutboundFrame>
    )
  }

  const blocked = statusBlock(shipment.status)
  const weight = weightCheck(customs?.weightCheck?.expectedGrams, form.weight)
  const set = (key: keyof PackForm) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }))

  return (
    <OutboundFrame title={t('pack.title')} subtitle={shipmentSubtitle(shipment)} actions={frameActions} kind="page">
      <div ref={hostRef} className={s.page}>
        {blocked && <Banner tone="warning" title="Not packable now">{blocked}</Banner>}
        {!blocked && shipment.status === 'PACKED' && (
          <Banner tone="info" title="Packed before">Packing again stores the new weight, size and notes.</Banner>
        )}
        {refusal && (
          <Banner tone="danger" title="Nexus refused this" action={<Button size="sm" onClick={() => { setRefusal(null); void load() }}>Refresh</Button>} onDismiss={() => setRefusal(null)}>
            {refusal}
          </Banner>
        )}

        {/* ── Scan ── */}
        <section className={s.section} aria-label={t('pack.scanItems')}>
          <div className={s.scanHead}>
            <SegmentedControl
              ariaLabel="Scan or split"
              value={mode}
              onChange={switchMode}
              options={[
                { value: 'scan', label: 'Scan', icon: <ScanLine size={13} aria-hidden /> },
                { value: 'split', label: t('pack.split.cta'), icon: <Boxes size={13} aria-hidden />, disabled: !canSplit(shipment.status) },
              ]}
            />
          </div>
          {mode === 'scan' ? (
            <form className={s.scanForm} onSubmit={(e) => { e.preventDefault(); onScan() }}>
              <Field label={t('pack.scanItems')} hint={left > 0 ? `${left} ${left === 1 ? 'unit' : 'units'} to scan` : t('pack.allVerified')}>
                <Input
                  ref={scanRef}
                  autoFocus
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  enterKeyHint="enter"
                  placeholder={t('pack.scanPlaceholder')}
                  leadingIcon={<ScanLine size={15} aria-hidden />}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  disabled={saving}
                />
              </Field>
              <Button type="submit" heldReason={code.trim() ? undefined : 'Type or scan a SKU'}>Count</Button>
            </form>
          ) : (
            <div className={s.split}>
              <Banner tone="info">{t('pack.split.hint')}</Banner>
              {items.map((it) => (
                <Field key={it.id} label={it.sku} hint={`of ${it.quantity}`}>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={it.quantity}
                    prefix={t('pack.split.move')}
                    value={String(moves[it.id] ?? 0)}
                    onChange={(e) => setMoves((m) => ({ ...m, [it.id]: clampMove(e.target.value, it.quantity) }))}
                  />
                </Field>
              ))}
              <div className={s.row}>
                <Button variant="primary" onClick={() => void confirmSplit()} heldReason={splitting ? 'Working…' : split.heldReason}>
                  <Boxes size={13} aria-hidden /> {t('pack.split.confirm', { n: split.units })}
                </Button>
                <Button onClick={() => switchMode('scan')}>{t('common.cancel')}</Button>
              </div>
              <p className={s.muted}>{t('pack.split.willCreate')}</p>
            </div>
          )}
          {mode === 'scan' && notice && <Banner tone={notice.tone} title={notice.title}>{notice.detail}</Banner>}

          <GridCard
            toolbar={(
              <GridToolbar
                count={`${rows.filter((r) => r.scanned >= r.quantity).length} of ${rows.length} ${rows.length === 1 ? 'line' : 'lines'} done`}
                right={<Button size="sm" variant="link" onClick={resetScans} heldReason={Object.keys(counts).length ? undefined : 'Nothing scanned yet'}>Start the scans again</Button>}
              />
            )}
            footer={<GridFooterStrip><InfoTip tip={keysTip} /></GridFooterStrip>}
          >
            <NexusGrid<LineRow> domLayout="autoHeight" rows="media" rowData={rows} getRowId={ROW_ID} columnDefs={LINE_COLUMNS} suppressCellFocus={false} />
          </GridCard>
        </section>

        {/* ── Box ── */}
        <Card header={t('pack.measurements')} headingLevel={2}>
          <div className={s.measures}>
            <Field label={t('pack.weightGrams')} required>
              <Input type="number" inputMode="decimal" min={1} value={form.weight} onChange={set('weight')} suffix="g" />
            </Field>
            <Field label={t('pack.lengthCm')}><Input type="number" inputMode="decimal" min={0} value={form.length} onChange={set('length')} suffix="cm" /></Field>
            <Field label={t('pack.widthCm')}><Input type="number" inputMode="decimal" min={0} value={form.width} onChange={set('width')} suffix="cm" /></Field>
            <Field label={t('pack.heightCm')}><Input type="number" inputMode="decimal" min={0} value={form.height} onChange={set('height')} suffix="cm" /></Field>
          </div>
          {weight && <div className={s.check}><Tag tone={weight.tone}>Weight check</Tag> <span>{weight.words}</span></div>}
          {!form.weight && <p className={s.muted}>{t('pack.weightRequired')}</p>}
        </Card>

        {/* ── Customs (international only) ── */}
        {customsError && (
          <Banner tone="warning" title="The customs check could not be read" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>
            {customsError}
          </Banner>
        )}
        {customs?.isInternational && (
          <Card
            header={t('pack.customs.title')}
            headingLevel={2}
            description={`${t('pack.customs.destination')} ${customs.destinationCountry ?? '—'} · ${t('pack.customs.total')} ${moneyWords(customs.totalValue, customs.currency)}`}
            headerAction={<Tag tone={customs.ready ? 'success' : 'warning'}>{customs.ready ? t('pack.customs.ready') : t('pack.customs.actionRequired')}</Tag>}
          >
            <SummaryTable
              label={t('pack.customs.title')}
              columns={['SKU', 'HS code', 'Origin', 'Value']}
              stackOnPhone
              rows={customs.lines.map((l) => ({
                id: l.sku,
                cells: [
                  l.sku,
                  l.hsCode ?? <Tag tone="danger">{t('pack.customs.hsMissing')}</Tag>,
                  l.originCountry ?? <Tag tone="warning">—</Tag>,
                  `×${l.quantity} · ${moneyWords(l.totalValue, customs.currency)}`,
                ],
              }))}
            />
            {customs.issues.length > 0 && (
              <ul className={s.issues}>
                {customs.issues.map((issue, i) => <li key={`${issue.sku}-${issue.code}-${i}`}><Tag tone={issue.severity === 'error' ? 'danger' : 'warning'}>{issue.sku}</Tag> {issue.message}</li>)}
              </ul>
            )}
            {!customs.ready && <p className={s.muted}>{t('pack.customs.hint')}</p>}
          </Card>
        )}

        {/* ── Notes ── */}
        <Field label={t('pack.notes')}>
          <Textarea rows={2} value={form.notes} onChange={set('notes')} placeholder={t('pack.notesPlaceholder')} />
        </Field>

        {/* ── The bar: what is left, and Mark packed ── */}
        <div className={s.bar}>
          <Tag tone={left === 0 ? 'success' : 'warning'}>{left === 0 ? t('pack.allVerified') : t('pack.itemsToScan', { n: rows.filter((r) => r.scanned < r.quantity).length })}</Tag>
          <span className={s.grow} />
          <Button variant="primary" size="md" onClick={() => void pack()} heldReason={held}>
            <CheckCircle2 size={14} aria-hidden /> {t('pack.markPacked')}
          </Button>
        </div>
      </div>
    </OutboundFrame>
  )
}
