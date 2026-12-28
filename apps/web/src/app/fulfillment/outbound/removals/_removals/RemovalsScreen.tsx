'use client'

/**
 * Outbound › Removals (`/fulfillment/outbound/removals`, plan U11; board O28Removals). Coming later.
 *
 *   Header   Removals [Coming later] · How it will work · New removal (primary, held)
 *   Banner   "Coming later: removals are not read yet", the rest in its InfoTip (visual pass)
 *   Tabs     Open · Done (keys 1–2)
 *   Card     "Preview of the list" · "Sample row, not live data" · the board's one MOSS sample row (Open) or the empty
 *            state (Done) · pager: the ONE key hint · "Coming later: this list reads nothing yet"
 *   Modal    "New removal: how it will work": three steps, Back / Next step; the last step's Send to Amazon is held.
 *
 * Reads nothing and writes nothing (no fetch at all): the FBA removal tables have no service or route yet. Every control
 * that would write is held with its reason (aria-disabled + aria-description), never plain disabled.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Eye, Inbox, Plus } from 'lucide-react'
import { Banner, EmptyState, Modal, Tabs, Timeline, useNarrow } from '@/design-system/components'
import { GridCard, GridSheetFooter, NexusGrid, useGridShortcuts, type ColDef, type GridShortcut, type NexusGridProps } from '@/design-system/grid'
import { GridCardList, useCardList } from '@/design-system/grid/card-list'
import { GridToolbar } from '@/design-system/patterns'
import { Button, InfoTip, Tag } from '@/design-system/primitives'
import { usePageKeys } from '@/lib/page-keys'
import { OutboundFrame } from '../../_shell/OutboundShell'
import { REMOVAL_COLUMNS, REMOVAL_DEFAULT_COLDEF, RouteCell, WhereCell } from './removalsColumns'
import {
  EMPTY_WORDS, FOOT_WORDS, LAST_STEP, LATER_BANNER, LATER_TAG, NEW_REMOVAL_HELD, REMOVALS_KEY_HINTS, REMOVALS_SUBTITLE, REMOVALS_TABS,
  REMOVALS_TITLE, SAMPLE_TAG, SEND_HELD, STEPS_SUBTITLE, STEPS_TITLE, TOOLBAR_COUNT, clampStep, removalRows, removalSteps,
  type RemovalRow, type RemovalsView,
} from './removalsModel'
import s from './removals.module.css'

const ROW_ID: NonNullable<NexusGridProps<RemovalRow>['getRowId']> = (p) => p.data.id
const TIMELINE_WORDS = { notYet: '' }

/** The phone card (no phone board; as FBA shipments and MCF do on a phone): the removal, its status, then the lines. */
const CARD_COLUMNS: ColDef<RemovalRow>[] = [
  { colId: 'id', headerName: 'Removal', valueGetter: (p) => p.data?.id ?? '' },
  { colId: 'where', headerName: 'Where it is' },
  { colId: 'type', headerName: 'Type' },
  { colId: 'items', headerName: 'Items' },
  { colId: 'route', headerName: 'From → to' },
  { colId: 'created', headerName: 'Created' },
]
const CARD_FIELDS = {
  id: { role: 'title' as const, draw: (r: RemovalRow) => <span className="nds-cell-sku">{r.id}</span> },
  where: { role: 'subtitle' as const, draw: (r: RemovalRow) => <WhereCell data={r} /> },
  type: { role: 'subtitle' as const, draw: (r: RemovalRow) => <>{r.typeText} · <RouteCell data={r} /></> },
  items: { role: 'subtitle' as const, draw: (r: RemovalRow) => <>{r.title} · {r.variant} · × {r.qty} <span className={`nds-cell-sku ${s.whole}`}>{r.sku}</span></> },
  route: { role: 'hidden' as const },
  created: { role: 'subtitle' as const, draw: (r: RemovalRow) => <span className={s.muted}>{r.source} · {r.created}</span> },
}

/** The heading: the page name and its "Coming later" tag. */
export function RemovalsTitle() {
  return <>{REMOVALS_TITLE} <Tag tone="neutral" className={s.laterTag}>{LATER_TAG}</Tag></>
}

/** The header's actions: How it will work opens the steps; New removal is held. */
export function RemovalsActions({ onSteps, phone }: { onSteps: () => void; phone?: boolean }) {
  return (
    <>
      <Button size="sm" onClick={onSteps}><Eye size={13} aria-hidden /> How it will work</Button>
      <Button size="sm" variant="primary" touch={phone} heldReason={NEW_REMOVAL_HELD} aria-label={phone ? 'New removal' : undefined}><Plus size={13} aria-hidden />{phone ? null : ' New removal'}</Button>
    </>
  )
}

/** The steps modal's footer: Close · Back (after the first step) · Next step, or the held Send to Amazon at the end. */
export function StepsFooter({ step, onClose, onBack, onNext }: { step: number; onClose: () => void; onBack: () => void; onNext: () => void }) {
  return (
    <>
      <Button onClick={onClose}>Close</Button>
      {step > 0 && <Button onClick={onBack} data-removals-back="">Back</Button>}
      {step < LAST_STEP
        ? <Button variant="primary" onClick={onNext} data-removals-next="">Next step</Button>
        : <Button variant="primary" heldReason={SEND_HELD} data-removals-send="">Send to Amazon</Button>}
    </>
  )
}

export function StepsBody({ step }: { step: number }) {
  return <Timeline label="How a removal will work" steps={removalSteps(step)} labels={TIMELINE_WORDS} />
}

export default function RemovalsScreen() {
  const narrow = useNarrow()
  const phone = useCardList()
  const [view, setView] = useState<RemovalsView>('open')
  const [stepsOpen, setStepsOpen] = useState(false)
  const [step, setStep] = useState(0)
  const rows = useMemo(() => removalRows(view), [view])

  const openSteps = useCallback(() => { setStep(0); setStepsOpen(true) }, [])
  const go = useCallback((by: number) => setStep((n) => clampStep(n + by)), [])
  // A step change removes the button that was pressed (Next step at the end, Back at the start): the focus goes to the
  // button now in its place, so it never falls out of the dialog.
  const pressed = useRef(false)
  useEffect(() => {
    if (!pressed.current) return
    pressed.current = false
    const active = document.activeElement
    if (active && active !== document.body && active.isConnected) return
    const target = step === LAST_STEP ? '[data-removals-send]' : '[data-removals-next]'
    document.querySelector<HTMLElement>(`[role="dialog"] ${target}`)?.focus()
  }, [step])
  const press = useCallback((by: number) => { pressed.current = true; go(by) }, [go])

  // ── Keys (ONE info glyph left of the pager lists them) ──
  const hostRef = useRef<HTMLDivElement>(null)
  const shortcuts: GridShortcut[] = REMOVALS_TABS.map((t) => ({ key: t.key, label: t.label, run: () => setView(t.id) }))
  useGridShortcuts(hostRef, shortcuts, { enabled: !narrow && !stepsOpen, fromPage: true })
  usePageKeys(narrow ? null : REMOVALS_KEY_HINTS)

  const tabs = useMemo(() => REMOVALS_TABS.map((t) => ({ id: t.id, label: t.label })), [])

  return (
    <OutboundFrame
      kind="sheet"
      title={<RemovalsTitle />}
      subtitle={REMOVALS_SUBTITLE}
      actions={<RemovalsActions onSteps={openSteps} phone={phone} />}
    >
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          {/* Visual pass (board O28): one line; the rest in its InfoTip. */}
          <Banner tone="info" title={<span className={s.bannerTitle}>{LATER_BANNER.title}<InfoTip tip={LATER_BANNER.description} /></span>} />
          <Tabs ariaLabel="Removals" tabs={tabs} active={view} onChange={(id) => setView(id as RemovalsView)} overflow="scroll" />
        </div>
        <div className={phone ? s.card : s.sheet}>
          {phone ? (
            <>
            <GridCardList<RemovalRow>
              label="Removals"
              rows={rows}
              rowId={(r) => r.id}
              columns={CARD_COLUMNS}
              fields={CARD_FIELDS}
              count={<>{TOOLBAR_COUNT} · <Tag tone="neutral">{SAMPLE_TAG}</Tag></>}
              state={rows.length === 0 ? <EmptyState icon={<Inbox size={20} aria-hidden />} title={EMPTY_WORDS.title} description={EMPTY_WORDS.description} /> : null}
              touch
            />
            <p className={s.foot}>{FOOT_WORDS}</p>
            </>
          ) : (
            <GridCard
              dock
              toolbar={<GridToolbar count={TOOLBAR_COUNT} right={<span id="removals-sample-note"><Tag tone="neutral">{SAMPLE_TAG}</Tag></span>} />}
              // The DS's one sheet footer (round 2, L2): the words and the `?`.
              footer={<GridSheetFooter count={FOOT_WORDS} hints={narrow ? null : REMOVALS_KEY_HINTS} touch={narrow} />}
            >
              {rows.length === 0 ? (
                <EmptyState icon={<Inbox size={20} aria-hidden />} title={EMPTY_WORDS.title} description={EMPTY_WORDS.description} />
              ) : (
                // The one row is the board's example: screen readers hear "Sample row, not live data" with the grid.
                <div className="nds-grid-card-fill" aria-describedby="removals-sample-note">
                <NexusGrid<RemovalRow>
                  key={view}
                  fill
                  rows="media"
                  density="compact"
                  rowData={rows}
                  getRowId={ROW_ID}
                  columnDefs={REMOVAL_COLUMNS}
                  defaultColDef={REMOVAL_DEFAULT_COLDEF}
                />
                </div>
              )}
            </GridCard>
          )}
        </div>
      </div>

      <Modal
        open={stepsOpen}
        onClose={() => setStepsOpen(false)}
        size="md"
        title={STEPS_TITLE}
        subtitle={STEPS_SUBTITLE}
        footer={<StepsFooter step={step} onClose={() => setStepsOpen(false)} onBack={() => press(-1)} onNext={() => press(1)} />}
      >
        <StepsBody step={step} />
      </Modal>
    </OutboundFrame>
  )
}
