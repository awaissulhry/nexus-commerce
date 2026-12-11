'use client'

/**
 * Outbound v2 (U3, ov2/order-customs-activity) — the order popup's Customs tab, board O09Customs.
 *
 *   per parcel (not cancelled)   banner: "No customs form needed" (inside the EU) · "n lines have no HS code" + Opens
 *                                Product in Nexus · none
 *                                Customs lines: Print customs form (the CN22 / CN23 page in a new tab; held with its
 *                                reason inside the EU or while an HS code is missing), Product · Qty · Unit value · Total
 *                                value · HS code · Origin, Declared value
 *                                Weight check: From product weights · Weighed at pack · Difference
 *   no parcel                    "No parcel yet: customs are read per parcel. Create a shipment in Parcels."
 * Reads GET /fulfillment/shipments/:id/customs-preflight per parcel (again when the parcel's weight or status changes).
 * Words: customsModel.ts.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Printer, RotateCw } from 'lucide-react'
import Link from '@/lib/workspaces/Link'
import { getBackendUrl } from '@/lib/backend-url'
import { Banner, Card, KeyValue, Thumbnail } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { GridDensityProvider } from '@/design-system/lib/density'
import { liveParcels } from './orderModalModel'
import { customsView, type CustomsItem, type CustomsPreflight } from './customsModel'
import type { ParcelOrder } from './ParcelsTab'
import styles from './orderModal.module.css'

type Read = { state: 'reading' } | { state: 'read'; pre: CustomsPreflight } | { state: 'failed'; why: string }

const api = (path: string) => `${getBackendUrl()}/api${path}`
const ship = (id: string) => `/fulfillment/shipments/${encodeURIComponent(id)}`

export interface CustomsTabProps {
  order: ParcelOrder & { items: readonly CustomsItem[] }
}

export function CustomsTab({ order }: CustomsTabProps) {
  const parcels = liveParcels(order) as ParcelOrder['shipments'][number][]
  const [reads, setReads] = useState<Record<string, Read>>({})

  // Only the latest read of a parcel may land: an older answer (a weighing came in meanwhile, or Try again) is dropped
  // and its request aborted, so the tab never shows the lines of a parcel state that is gone (lead follow-up).
  const latest = useRef<Map<string, AbortController>>(new Map())
  useEffect(() => () => { for (const c of latest.current.values()) c.abort() }, [])
  const read = useCallback(async (id: string) => {
    latest.current.get(id)?.abort()
    const mine = new AbortController()
    latest.current.set(id, mine)
    const land = (value: Read) => { if (latest.current.get(id) === mine && !mine.signal.aborted) setReads((r) => ({ ...r, [id]: value })) }
    setReads((r) => ({ ...r, [id]: { state: 'reading' } }))
    try {
      const res = await fetch(api(`${ship(id)}/customs-preflight`), { cache: 'no-store', signal: mine.signal })
      const body = await res.json().catch(() => null)
      land(res.ok && body ? { state: 'read', pre: body as CustomsPreflight }
        : { state: 'failed', why: body?.error ?? `The server did not answer (${res.status})` })
    } catch {
      land({ state: 'failed', why: 'The server did not answer' })
    }
  }, [])

  // Read each parcel once per weight and status (a weighing or a split changes what is declared).
  const key = parcels.map((p) => `${p.id}:${p.status}:${p.weightGrams ?? ''}:${p.items?.map((i) => `${i.sku}x${i.quantity}`).join(',') ?? ''}`).join('|')
  useEffect(() => {
    for (const id of key ? key.split('|').map((k) => k.split(':')[0]) : []) void read(id)
  }, [key, read])

  if (!parcels.length) {
    return <Card><p className={styles.note}>No parcel yet: customs are read per parcel. Create a shipment in Parcels.</p></Card>
  }

  return (
    <div className={styles.stack}>
      {parcels.map((p, i) => {
        const r = reads[p.id]
        if (!r || r.state === 'reading') return <p key={p.id} className={styles.note} role="status">Reading the customs lines…</p>
        if (r.state === 'failed') {
          return (
            <Banner key={p.id} tone="danger" title="Could not read the customs lines"
              action={<Button size="sm" onClick={() => void read(p.id)}><RotateCw size={14} aria-hidden /> Try again</Button>}>
              {r.why}
            </Banner>
          )
        }
        const v = customsView(r.pre, { items: order.items, n: i + 1, of: parcels.length })
        const form = api(`${ship(p.id)}/customs-declaration.html`)
        return (
          <div key={p.id} className={styles.stack}>
            {v.banner && (
              <Banner tone={v.banner.tone} title={v.banner.title}
                action={v.banner.productHref ? (
                  <Button size="sm" asChild><Link href={v.banner.productHref} title={`Opens Product in Nexus: ${v.banner.productHref}`}>Opens Product in Nexus</Link></Button>
                ) : undefined}>
                {v.banner.desc}
              </Banner>
            )}

            <Card header="Customs lines" description={v.sub} headingLevel={3} padded={false}
              headerAction={v.printHeld
                ? <Button size="sm" heldReason={v.printHeld}><Printer size={14} aria-hidden /> Print customs form</Button>
                : <Button size="sm" asChild><a href={form} target="_blank" rel="noopener noreferrer" title="Opens the CN22 / CN23 form"><Printer size={14} aria-hidden /> Print customs form</a></Button>}>
              {/* R1: compact rows, 32 px photos (the board's), not the default spacious 56 px. */}
              <GridDensityProvider value="compact">
              <div className={styles.scroll}>
                <div role="table" aria-label={parcels.length > 1 ? `Customs lines of parcel ${i + 1}` : 'Customs lines'} className={styles.cuTable}>
                  <div role="row" className={`${styles.cu} ${styles.cuHead}`}>
                    <span role="columnheader">Product</span>
                    <span role="columnheader" className={styles.right}>Qty</span>
                    <span role="columnheader" className={styles.right}>Unit value</span>
                    <span role="columnheader" className={styles.right}>Total value</span>
                    <span role="columnheader">HS code</span>
                    <span role="columnheader">Origin</span>
                  </div>
                  {v.lines.map((l) => (
                    <div key={l.key} role="row" className={styles.cu}>
                      <span role="cell">
                        <span className="nds-cell-identity">
                          <Thumbnail src={l.image} alt={l.title} />
                          <span className="nds-cell-identity-meta">
                            <span className="nds-cell-title-row">{l.title}</span>
                            <span className="nds-cell-sub"><span className="nds-cell-sku" title={l.sku}>{l.sku}</span>{l.variant && <span>{l.variant}</span>}</span>
                          </span>
                        </span>
                      </span>
                      <span role="cell" className={styles.right} data-label="Qty">{l.qty}</span>
                      <span role="cell" className={styles.right} data-label="Unit value">{l.unit}</span>
                      <span role="cell" className={styles.right} data-label="Total value">{l.total}</span>
                      <span role="cell" data-label="HS code"><Tag tone={l.hs.tone}>{l.hs.word}</Tag></span>
                      <span role="cell" data-label="Origin"><Tag tone={l.origin.tone}>{l.origin.word}</Tag></span>
                    </div>
                  ))}
                  <div role="row" className={`${styles.cu} ${styles.cuTotal}`}>
                    <span role="cell" className="nds-cell-strong">Declared value</span>
                    <span role="cell" /><span role="cell" />
                    <span role="cell" className={`${styles.right} nds-cell-strong`} data-total>{v.value}</span>
                    <span role="cell" /><span role="cell" />
                  </div>
                </div>
              </div>
              </GridDensityProvider>
            </Card>

            <Card header="Weight check" headingLevel={3} headerAction={<Tag tone={v.weight.tag.tone}>{v.weight.tag.word}</Tag>}>
              <KeyValue labelCase="sentence" columns={3} phoneColumns={2} items={[
                { label: 'From product weights', value: v.weight.expected },
                { label: 'Weighed at pack', value: v.weight.declared },
                { label: 'Difference', value: v.weight.diff, hint: 'Up to 10 % is fine' },
              ]} />
            </Card>
          </div>
        )
      })}
    </div>
  )
}
