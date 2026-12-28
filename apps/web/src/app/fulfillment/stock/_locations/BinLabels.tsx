'use client'

/**
 * "Print bin labels": from Locations › Bins (one bin, or every bin the search shows) and from ⋯ of the product window (the bins where the
 * product lies). A window with the size of the label, how many of each, and the first label as it prints; Print opens the print window of
 * the browser. Nothing is written and nothing leaves Nexus.
 *
 * What the printer gets is a paper of its own on body (as the pick list, outbound/_pick/Paper.tsx), in millimetres.
 */
import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { Printer } from 'lucide-react'
import { LabelPreview } from '@/design-system/components/LabelPreview'
import { Banner, Field, Modal, useNarrow } from '@/design-system/components'
import { Button, NumberStepper, Select, Skeleton } from '@/design-system/primitives'
import { keptLong } from '@/lib/workspaces/kept'
import Link from '@/lib/workspaces/Link'
import { ReadError } from '../../_ui/ReadError'
import { BIN_LABEL_SIZES, MOST_COPIES, barsWarning, binLabel, binLabelSize, labelPages, type BinLabelSize, type BinToLabel } from './binLabelsModel'
import s from './binLabels.module.css'

const ON = 'data-print-labels'
const KEPT = 'bin-label-size'
/** Pixels of CSS in one millimetre: at this scale the label has its true size on paper. */
const PX_PER_MM = 96 / 25.4
const n = (v: number) => v.toLocaleString('en-GB')

function LabelPaper({ bins, copies, size }: { bins: readonly BinToLabel[]; copies: number; size: BinLabelSize }) {
  const page = size.sheet ? 'A4' : `${size.widthMm}mm ${size.heightMm}mm`
  const box: CSSProperties = { width: `${size.widthMm}mm`, height: `${size.heightMm}mm` }
  // A hair less than the page: rounded up, the last line would open an empty page after each label.
  const roll: CSSProperties = { width: `${size.widthMm}mm`, height: `${size.heightMm - 0.2}mm` }
  return (
    <div className={s.paper}>
      <style>{`@page { size: ${page}; margin: 0; }`}</style>
      {labelPages(bins, copies, size).map((labels) => (
        <div key={labels[0]!.key} className={size.sheet ? `${s.page} ${s.sheet}` : s.page} style={size.sheet ? { gridTemplateColumns: `repeat(${size.sheet.columns}, ${size.widthMm}mm)` } : roll}>
          {labels.map((l) => <div key={l.key} className={s.label} style={box}><LabelPreview layout={binLabel(l.bin, size)} scale={PX_PER_MM} /></div>)}
        </div>
      ))}
    </div>
  )
}

export function BinLabelsDialog({ bins, title, failed, onRetry, binsHref, onClose }: {
  /** null = they are being read. */
  bins: readonly BinToLabel[] | null
  title: string
  failed?: string | null
  onRetry?: () => void
  /** Where a product without a bin gets one. */
  binsHref?: string
  onClose: () => void
}) {
  const narrow = useNarrow()
  const [size, setSize] = useState<BinLabelSize>(() => binLabelSize(keptLong.get(KEPT)))
  const [copies, setCopies] = useState(1)
  const [paper, setPaper] = useState(false)
  useEffect(() => {
    const done = () => { document.body.removeAttribute(ON); setPaper(false) }
    window.addEventListener('afterprint', done)
    return () => { window.removeEventListener('afterprint', done); document.body.removeAttribute(ON) }
  }, [])
  const print = useCallback(() => {
    document.body.setAttribute(ON, '')
    // The labels stand on the page before the browser looks at it.
    flushSync(() => setPaper(true))
    window.print()
  }, [])
  const list = bins ?? []
  const total = list.length * copies
  const warning = list.length ? barsWarning(list, size) : null
  const held = failed ? 'The bins could not be read.' : !bins ? 'Reading the bins…' : !list.length ? 'There is no bin to print.' : null
  return (
    <Modal
      open sheet={narrow} size="sm" onClose={onClose} title={title}
      subtitle={list.length === 1 ? `Bin ${list[0]!.code} at ${list[0]!.warehouse}` : list.length ? `${n(list.length)} bins at ${[...new Set(list.map((b) => b.warehouse))].join(', ')}` : undefined}
      footer={<>
        <Button touch={narrow} onClick={onClose}>Close</Button>
        <Button touch={narrow} variant="primary" heldReason={held} onClick={print}><Printer size={14} aria-hidden /> {total > 1 ? `Print ${n(total)} labels` : 'Print the label'}</Button>
      </>}
    >
      <div className={s.form}>
        {failed ? <ReadError thing="the bins" error={failed} shown={false} onRetry={() => onRetry?.()} reading={false} />
          : !bins ? <Skeleton height={150} />
            : !list.length ? <p className={s.note}>This product lies in no bin yet.{binsHref && <> Put it in one in <Link href={binsHref} className={s.link}>Locations › Bins</Link>.</>}</p>
              : <>
                <div className={s.pick}>
                  <Field label="Label">
                    <Select size={narrow ? 'md' : 'sm'} touch={narrow} value={size.id} onChange={(e) => { const next = binLabelSize(e.target.value); setSize(next); keptLong.set(KEPT, next.id) }}>
                      {BIN_LABEL_SIZES.map((x) => <option key={x.id} value={x.id}>{x.words}</option>)}
                    </Select>
                  </Field>
                  <Field label="Of each"><NumberStepper size={narrow ? 'md' : 'sm'} value={copies} min={1} max={MOST_COPIES} onChange={setCopies} aria-label="Labels of each bin" /></Field>
                </div>
                <LabelPreview layout={binLabel(list[0]!, size)} />
                {list.length > 1 && <p className={s.note}>The first of: {list.slice(0, 12).map((b) => b.code).join(' · ')}{list.length > 12 ? ` · and ${n(list.length - 12)} more` : ''}</p>}
                {warning && <Banner tone="warning" title="A scanner may not read every label">{warning}</Banner>}
                <p className={s.note}>In the print window choose the same paper, 100 % and no margins.</p>
              </>}
      </div>
      {paper && list.length > 0 && createPortal(<LabelPaper bins={list} copies={copies} size={size} />, document.body)}
    </Modal>
  )
}
