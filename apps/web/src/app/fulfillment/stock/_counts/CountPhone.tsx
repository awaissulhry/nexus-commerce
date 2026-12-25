'use client'

/**
 * ISR v2 ST-8 — the count on a phone (board S07PPhoneCount): scan a product → its size family (S M L XL …, each with its
 * saved count), a blind count on the 44 px number pad (the expected number is hidden while you count). The next scan,
 * another size or Enter saves the number; the counts go out on the desk's one-at-a-time save line. With no signal the
 * counts wait on this page, in order, and go when the signal is back (nothing is applied until Apply).
 * Finish shows what Apply books against live stock; Apply opens the same confirm as the desk.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, PressableRow } from '@/design-system/components'
import { CameraScan, OfflineBanner, QuantityPad, SizeButtons } from '@/design-system/floor'
import { IdentityCell, SkuTag } from '@/design-system/grid'
import { Button, Input } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { clock, familyOf, findLine, parseCounted, signed, sinceCountWords, sizeLabel, leftOutWords } from './countsModel'
import type { SessionRow } from './sessionColumns'
import s from './counts.module.css'

export interface CountPhoneProps {
  rows: readonly SessionRow[]
  status: string
  held: string | null
  productHref: (sku: string) => string
  onRecord: (row: SessionRow, raw: string) => void
  onApply: (rows: SessionRow[]) => void
  onStart: () => void
  startHeld: string | null
  last: { sku: string; at: number } | null
  online: boolean
  waiting: number
  /** Finish pressed in the header. */
  finishing: boolean
  onFinishing: (on: boolean) => void
  onScanMiss: (code: string, why: string) => void
}

export function CountPhone(p: CountPhoneProps) {
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [value, setValue] = useState<number | null>(null)
  const [code, setCode] = useState('')
  const current = p.rows.find((r) => r.id === currentId) ?? null
  const family = useMemo(() => (current ? familyOf(p.rows, current.sku) : []), [p.rows, current])
  const valueRef = useRef(value)
  valueRef.current = value

  // Save the number on screen (the next scan, another size, Enter, Finish).
  const flush = () => {
    const v = valueRef.current
    if (current && current.editable && v != null && v !== current.counted) p.onRecord(current, String(v))
  }
  const pick = (row: SessionRow) => {
    flush()
    setCurrentId(row.id)
    setValue(null)
  }
  const scan = (raw: string) => {
    const hit = findLine(p.rows, raw)
    if (!hit) { p.onScanMiss(raw.trim(), 'is not in this count'); return }
    if (!hit.editable) { p.onScanMiss(hit.sku, `is ${hit.statusWords.toLowerCase()} already`); return }
    pick(hit)
  }
  useEffect(() => { if (p.finishing) flush() }, [p.finishing]) // eslint-disable-line react-hooks/exhaustive-deps

  if (p.status === 'DRAFT') {
    return (
      <div className={s.phone}>
        <Banner tone="info" title="This count has not started">Start it at the shelf: counting begins then. The expected numbers were noted when it was made.</Banner>
        <Button touch variant="primary" heldReason={p.startHeld} onClick={p.onStart}>Start counting</Button>
      </div>
    )
  }

  const counted = p.rows.filter((r) => r.canApply && !r.unsaved)
  // Typed and not on the server, counted before or not: Apply leaves them out, and says so.
  const unsaved = p.rows.filter((r) => r.editable && r.unsaved).length
  if (p.finishing || p.status !== 'IN_PROGRESS') {
    const differ = counted.filter((r) => r.books != null && r.books !== 0)
    const net = counted.reduce((t, r) => t + (r.books ?? 0), 0)
    const list = p.status === 'IN_PROGRESS' ? counted : p.rows
    return (
      <div className={s.phone}>
        {p.status === 'IN_PROGRESS' && (
          <StageBar variant="meter" size="sm" label="What Apply books" max={Math.max(1, counted.length)}
            segments={[{ id: 'differ', label: 'differ', value: differ.length, tone: 'bad' }, { id: 'match', label: 'match', value: counted.length - differ.length, tone: 'good' }]}
            words={<><b>{differ.length}</b> differ · {counted.length - differ.length} match · net <b>{signed(net)}</b> {Math.abs(net) === 1 ? 'unit' : 'units'}</>}
            wordsText={`${differ.length} differ, ${counted.length - differ.length} match, net ${net} units`} />
        )}
        {p.status === 'IN_PROGRESS' && unsaved > 0 && <Banner tone="warning" title={leftOutWords(unsaved)}>Press Keep counting to see them.</Banner>}
        {list.length === 0 && <p className={s.phoneMeta}>Nothing counted and not applied yet.</p>}
        <ul className={s.phoneList}>
          {list.map((r) => (
            <li key={r.id} className={s.phoneCard}>
              <div className={s.cardHead}>
                <IdentityCell image={r.thumbnailUrl} title={<Link href={p.productHref(r.sku)} scroll={false} className="nds-cell-title-link">{r.title}</Link>} sub={<SkuTag>{r.sku}</SkuTag>} />
                {r.books != null && r.canApply ? <b className={r.books < 0 ? s.out : r.books > 0 ? s.in : s.num}>{signed(r.books)}</b> : <span className={s.sub}>{r.statusWords}</span>}
              </div>
              <span className={s.sub}>on hand now {r.now ?? '—'} · counted {r.counted ?? '—'}{r.canApply && r.movedSince !== 0 ? ` · ${sinceCountWords(r.movedSince)}` : ''}</span>
            </li>
          ))}
        </ul>
        {p.status === 'IN_PROGRESS' && (
          <div className={s.phoneBar}>
            <Button touch onClick={() => p.onFinishing(false)}>Keep counting</Button>
            <Button touch variant="primary" heldReason={p.held ?? (counted.length ? null : 'Nothing counted to apply.')} onClick={() => p.onApply(counted)}><Check size={16} aria-hidden /> {`Apply ${counted.length}`}</Button>
          </div>
        )}
      </div>
    )
  }

  const open = p.rows.filter((r) => r.editable)
  return (
    <div className={s.phone}>
      <form className={s.scanField} onSubmit={(e) => { e.preventDefault(); if (code.trim()) { scan(code); setCode('') } }}>
        <Input touch type="search" aria-label="Scan or type a SKU" placeholder="Scan or type a SKU" value={code} onChange={(e) => setCode(e.target.value)} />
        <CameraScan trigger="icon" onScan={scan} heldReason={p.held} />
      </form>
      {p.last && <p className={s.phoneMeta}>Last: {p.last.sku} · saved {clock(p.last.at)}</p>}
      {(!p.online || p.waiting > 0) && (
        <OfflineBanner
          online={p.online}
          pending={p.waiting}
          offlineLabel="No signal"
          sendingLabel="Sending the counts"
          pendingLabel={(n) => `${n === 1 ? 'count' : 'counts'} waiting to send`}
          description="They stay on this page and go in order when the signal is back. Nothing is applied until you press Apply."
          countPlacement="below"
        />
      )}
      {current ? (
        <section className={s.phoneCard} aria-label={`Count ${current.sku}`}>
          <div className={s.phoneProduct}>
            <IdentityCell image={current.thumbnailUrl} title={<Link href={p.productHref(current.sku)} scroll={false} className="nds-cell-title-link">{current.title}</Link>} sub={<SkuTag>{current.sku}</SkuTag>} />
          </div>
          {family.length > 1 && (
            <SizeButtons
              label="Size"
              hideLabel
              sizes={family.map((f) => ({ id: f.id, label: sizeLabel(f.sku), hint: f.id === current.id ? 'now' : f.draft ?? (f.counted == null ? '—' : `✓ ${f.counted}`), heldReason: f.editable ? null : `${f.statusWords} already` }))}
              value={current.id}
              onChange={(id) => { const r = family.find((f) => f.id === id); if (r) pick(r) }}
            />
          )}
          <div className={s.phoneBig}><span>Size {sizeLabel(current.sku)} · blind count</span><b>{value ?? current.draft ?? current.counted ?? '—'}</b></div>
          <QuantityPad
            label={`Counted ${current.sku}`}
            hideLabel
            value={value}
            onChange={setValue}
            min={0}
            decrementLabel="Less"
            incrementLabel="More"
            clearLabel="Clear"
            backLabel="Back"
            emptyLabel="Type the number counted"
            rangeLabel={() => '0 or more'}
            onConfirm={(v) => { if (parseCounted(String(v)) != null) { p.onRecord(current, String(v)); setValue(null) } }}
            confirmLabel="Save"
            confirmHeldReason={p.held}
          />
          <p className={s.phoneMeta}>The next scan saves this number. Expected is hidden while you count.</p>
        </section>
      ) : (
        <section className={s.phoneCard} aria-label="Open lines">
          <p className={s.phoneMeta}>{open.length ? `Scan a product, or pick one of the ${open.length} open ${open.length === 1 ? 'line' : 'lines'}:` : 'Every line is counted. Press Finish to see what Apply books.'}</p>
          <ul className={s.phoneList}>
            {open.slice(0, 30).map((r) => (
              <li key={r.id}>
                <PressableRow label={<span className={s.phoneRowMain}><b>{r.title}</b><span className={s.sub}>{r.sku}</span></span>} onClick={() => pick(r)}>
                  <span className={s.sub}>{r.draft ?? (r.counted == null ? 'open' : `✓ ${r.counted}`)}</span>
                </PressableRow>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
