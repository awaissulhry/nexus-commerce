/**
 * Outbound › Shipments — server markup of the sheet's cells (Node, no DOM): the order link and its tags, the carrier
 * line, the Label to buy action in each of its states (rate read, reading, refused, buying, unsure, manual carrier,
 * no permission), the later tabs' actions, and Exceptions (the problem's button, ⋯ and its items) and Trash (Restore).
 * A held button says why (aria-disabled + its reason), never a silent disabled.
 */
import { createElement, type RefObject } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))

const { SHIP_CELLS, shipColumns } = await import('./shipmentColumns')
const { excMenuItems } = await import('./ExcTrashActions')
type Ctx = import('./shipmentColumns').ShipGridContext
type Row = import('./shipmentsModel').ShipRow

const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

const ROW: Row = {
  id: 's1',
  orderId: 'o1',
  status: 'PACKED',
  carrierCode: 'SENDCLOUD',
  createdAt: new Date(2026, 11, 9, 9, 2).toISOString(),
  warehouse: { code: 'IT-MAIN', name: 'Riccione' },
  items: [{ sku: 'XAVIA-GLV-RED-S', quantity: 1, title: 'Racing gloves' }],
  order: { id: 'o1', channel: 'AMAZON', marketplace: 'IT', channelOrderId: '402-1234567-1234567', customerName: 'Marco Rossi', isPrime: true, fulfilment: 'FBM' },
}
const RATE = { id: 's1', priceEur: 6.2, carrier: 'GLS', serviceName: 'GLS Business Parcel 0-2 kg', source: 'SENDCLOUD' }

function ctx(over: Partial<Ctx> = {}): { ref: RefObject<Ctx> } {
  const c: Ctx = {
    tab: 'label_to_buy', now: new Date(2026, 11, 9, 12, 0), rates: { s1: { state: 'read', rate: RATE } }, blocked: {},
    tracked: new Set(), heldReason: null, running: false, orderLink: (id) => `/fulfillment/outbound/shipments?order=${id}`, buy: () => {}, track: () => {},
    ship: () => {}, ownCourier: () => {}, reprint: () => {}, deliver: () => {}, voidOne: () => {}, labelSettled: () => {}, labelRight: () => {}, openOrder: () => {},
    retry: () => {}, release: () => {}, contact: () => {}, openTracking: () => {}, restore: () => {},
    ...over,
  }
  return { ref: { current: c } }
}

function cell(name: keyof typeof SHIP_CELLS, over: Partial<Ctx> = {}, data: Row = ROW): string {
  return renderToStaticMarkup(createElement(SHIP_CELLS[name] as never, { data, context: ctx(over) } as never))
}

describe('Order cell', () => {
  it('the order number opens the order popup; tags without the channel; channel · buyer under it', () => {
    const out = cell('OrderCell')
    expect(out).toContain('href="/fulfillment/outbound/shipments?order=o1"')
    expect(text(out)).toBe('402-1234567-1234567 FBM Prime Amazon IT · Marco Rossi')
  })
  it('🔴 says why a person must look at the order first, beside the channel and the buyer', () => {
    const why = 'The buyer wants size 43, not 42'
    expect(text(cell('OrderCell', {}, { ...ROW, askFirst: why }))).toBe(`402-1234567-1234567 FBM Prime Amazon IT · Marco Rossi ${why}`)
  })
})

describe('Carrier cell', () => {
  it('the rate read names the carrier and service on Label to buy', () => {
    expect(text(cell('CarrierCell'))).toBe('Sendcloud IT-MAIN GLS Business Parcel 0-2 kg')
    // The warehouse is a small Pill beside the carrier (P1 §3.5).
    expect(cell('CarrierCell')).toContain('<span class="nds-pill neutral" title="Ships from warehouse IT-MAIN">IT-MAIN</span>')
  })

  it('the tracking number stands first (the last part to give way); no service → no empty span before it (audit NIT: stray gap)', () => {
    const manual: Row = { ...ROW, status: 'DELIVERED', carrierCode: 'MANUAL', serviceName: null, trackingNumber: '3SNXPL0091884' }
    const out = cell('CarrierCell', { tab: 'delivered', rates: {} }, manual)
    // The sub-line holds only the number, whole , no empty service span.
    expect(text(out)).toBe('Manual carrier IT-MAIN 3SNXPL0091884')
    expect(out).toMatch(/<span class="[^"]*subLine[^"]*"[^>]*><span class="nds-cell-sku [^"]*sku[^"]*" title="3SNXPL0091884">3SNXPL0091884<\/span><\/span>/)
    const withService: Row = { ...ROW, status: 'IN_TRANSIT', serviceName: 'BRT Express', trackingNumber: '00009921447301' }
    expect(text(cell('CarrierCell', { tab: 'in_transit', rates: {} }, withService))).toBe('Sendcloud IT-MAIN 00009921447301 · BRT Express')
  })

  it('End of day (O34): "carrier · service" over the tracking number', () => {
    const row: Row = { ...ROW, status: 'LABEL_PRINTED', carrierCode: 'AMAZON_BUY_SHIPPING', serviceName: 'BRT Express', trackingNumber: '0000447122318801' }
    expect(text(cell('CarrierServiceCell', { tab: 'label_printed', rates: {} }, row))).toBe('Buy Shipping · BRT Express 0000447122318801')
  })
})

describe('Items cell', () => {
  it('the title with "+n more" over the SKU and how many (always whole); the variant stands last and gives way', () => {
    const two: Row = { ...ROW, items: [{ sku: 'XAVIA-GLV-RED-S', quantity: 1, title: 'XAVIA Summer Gloves', variant: 'Red · S' }, { sku: 'GALE-JKT-BLK-M', quantity: 1, title: 'GALE Touring Jacket' }] }
    const out = cell('ItemsCell', {}, two)
    expect(text(out)).toMatch(/^XAVIA Summer Gloves \+1 more .*XAVIA-GLV-RED-S × 1 · Red · S$/)
    expect(out).toMatch(/class="nds-cell-sku [^"]*sku[^"]*" title="XAVIA-GLV-RED-S"/)
    expect(out).toMatch(/class="[^"]*giveWay[^"]*" title="Red · S"/)
    expect(out).toMatch(/class="[^"]*keep[^"]*">× 1</)
  })
})

describe('To channel cell', () => {
  it('no upload: a plain dash, never an empty pill', () => {
    const out = cell('UploadCell', { tab: 'delivered', rates: {} }, { ...ROW, status: 'DELIVERED' })
    expect(out).not.toContain('nds-tag')
    expect(out).not.toContain('nds-pill')
    expect(text(out)).toBe('—')
  })
  it('left with a tracking number and no upload: "Not sent", as the Missing tab says it (audit V)', () => {
    const out = cell('UploadCell', { tab: 'in_transit', rates: {} }, { ...ROW, status: 'IN_TRANSIT', trackingNumber: 'TEST-TRACK-1' })
    expect(out).toContain('nds-pill warning has-dot')
    expect(text(out)).toBe('Not sent')
  })
  it('an upload: a dot Pill, the word in its name (P1 §3.5)', () => {
    const sent = cell('UploadCell', { tab: 'in_transit', rates: {} }, { ...ROW, status: 'IN_TRANSIT', trackingUpload: { id: 'u1', status: 'SUCCESS' } })
    expect(sent).toMatch(/class="nds-pill info has-dot"[^>]*aria-label="Tracking to Amazon IT: Sent"/)
    const pending = cell('UploadCell', { tab: 'in_transit', rates: {} }, { ...ROW, status: 'IN_TRANSIT', trackingUpload: { id: 'u1', status: 'PENDING' } })
    expect(pending).toContain('nds-pill warning has-dot')
    expect(text(pending)).toBe('Waiting')
  })
})

describe('Label cost cell', () => {
  it('"€9.85" and an "est." Pill when estimated; from the carrier: no Pill; none: "—" with its title', () => {
    const est = cell('MoneyCell', { tab: 'in_transit', rates: {} }, { ...ROW, costCents: 985, currencyCode: 'EUR', costSource: 'SENDCLOUD_ESTIMATE' })
    expect(est).toContain('<span class="nds-pill neutral" title="Estimated: the carrier has not sent the real cost yet">est.</span>')
    expect(text(est)).toBe('est. €9.85')
    const real = cell('MoneyCell', { tab: 'in_transit', rates: {} }, { ...ROW, costCents: 592, currencyCode: 'EUR', costSource: 'CARRIER' })
    expect(real).not.toContain('nds-pill')
    expect(real).toContain('title="From the carrier"')
    const none = cell('MoneyCell', { tab: 'in_transit', rates: {} }, { ...ROW, costCents: null })
    expect(none).toContain('title="No cost stored"')
    expect(text(none)).toBe('—')
  })
})

describe('Where it is cell (stage line)', () => {
  it('Label to buy, packed 3 h ago: two done dots, "Packed, no label" for "3 h", no step count', () => {
    const packed = { ...ROW, status: 'PACKED', packedAt: new Date(2026, 11, 9, 9, 0).toISOString() }
    const out = cell('StageCell', { tab: 'label_to_buy', rates: {} }, packed)
    expect(out).toContain('data-layout="compact"')
    expect(out).toContain('<span class="nds-milestones-now-label">Packed, no label</span>')
    expect(out).toContain('3 h')
    expect(out).not.toContain('nds-milestones-now-of')
    expect(out).toContain('aria-label="Where it is"')
  })
  it('Label printed past 48 h: the Shipped step is late with its age; on Exceptions the Problem says it instead', () => {
    const stalled = { ...ROW, status: 'LABEL_PRINTED', labelPrintedAt: new Date(2026, 11, 6, 12, 0).toISOString() }
    const out = cell('StageCell', { tab: 'label_printed', rates: {} }, stalled)
    expect(out).toContain('Late 3 d')
    expect(out).toContain('data-late')
    const exc = cell('StageCell', { tab: 'exceptions', rates: {} }, { ...stalled, exceptionReason: 'NO_PICKUP_48H' })
    expect(exc).not.toContain('Late:')
  })
})

describe('Problem cell (Exceptions)', () => {
  it('No pickup: a warning dot Pill and the age bar in R-V2 words (limit in the tip)', () => {
    const r = { ...ROW, status: 'LABEL_PRINTED', labelPrintedAt: new Date(2026, 11, 7, 9, 0).toISOString(), exceptionReason: 'NO_PICKUP_48H' as const }
    const out = cell('StatusCell', { tab: 'exceptions', rates: {} }, r)
    expect(out).toContain('nds-pill warning has-dot')
    expect(text(out)).toBe('No pickup Late 2 d')
    expect(out).toContain('title="No pickup for 2 d (limit 48 h)"')
    expect(out).toContain('nds-duecell-bar')
  })
  it('Upload failed: a danger Pill with the error in its tip and the Tracking detail link', () => {
    const r = { ...ROW, status: 'IN_TRANSIT', exceptionReason: 'UPLOAD_FAILED' as const, trackingUpload: { id: 'u7', status: 'FAILED', lastError: 'eBay refused the carrier name' } }
    const out = cell('StatusCell', { tab: 'exceptions', rates: {} }, r)
    expect(out).toContain('nds-pill danger has-dot')
    expect(out).toContain('title="Tracking upload failed · eBay refused the carrier name"')
    expect(out).toMatch(/href="\/fulfillment\/outbound\/tracking\?tab=failed&amp;upload=u7"/)
    expect(text(out)).toBe('Upload failed Tracking detail')
  })
  it('Trash keeps the Status tag and its "Was …" line', () => {
    expect(text(cell('StatusCell', { tab: 'trash', rates: {} }, { ...ROW, deletedAt: ROW.createdAt }))).toBe('Packed Was packed')
  })
})

describe('Label to buy action', () => {
  it('Buy label · €price when the rate is read', () => {
    const out = cell('ActionCell')
    expect(text(out)).toBe('Buy label · €6.20')
    expect(out).not.toContain('aria-disabled')
  })

  it('held with its reason while reading, refused, buying, unsure, or without permission', () => {
    const reason = (over: Partial<Ctx>) => {
      const out = cell('ActionCell', over)
      expect(out).toContain('aria-disabled="true"')
      return /aria-description="([^"]*)"/.exec(out)?.[1] ?? ''
    }
    expect(reason({ rates: { s1: { state: 'reading' } } })).toBe('Reading the rate…')
    expect(text(cell('ActionCell', { rates: { s1: { state: 'reading' } } }))).toBe('Buy label')
    expect(reason({ rates: { s1: { state: 'none', reason: 'No weight on the parcel' } } })).toBe('No weight on the parcel')
    expect(reason({ blocked: { s1: 'Buying…' } })).toBe('Buying…')
    expect(reason({ blocked: { s1: 'Reload to check first: the last buy did not answer' } })).toBe('Reload to check first: the last buy did not answer')
    expect(reason({ blocked: { s1: 'A label was bought but not recorded on this parcel: open the order and check it first' } })).toContain('not recorded')
    expect(reason({ heldReason: 'You need Manage outbound to buy labels' })).toBe('You need Manage outbound to buy labels')
  })

  it('a manual carrier: Enter tracking, then Mark shipped, with Change for a wrong number', () => {
    const manual = { ...ROW, carrierCode: 'MANUAL' }
    expect(text(cell('ActionCell', {}, manual))).toBe('Enter tracking')
    // The board's truck icon, not Buy label's tag.
    expect(cell('ActionCell', {}, manual)).toContain('lucide-truck')
    for (const html of [cell('ActionCell', { tracked: new Set(['s1']) }, manual), cell('ActionCell', {}, { ...manual, trackingNumber: 'TEST123' })]) {
      expect(text(html).replace(/\s+/g, ' ').trim()).toMatch(/^Mark shipped ?Change$/)
    }
  })

  it('every tab has the pinned action column (Exceptions and Trash included)', () => {
    for (const tab of ['label_to_buy', 'label_printed', 'in_transit', 'delivered', 'exceptions', 'trash'] as const) {
      const action = shipColumns(tab).find((c) => c.colId === 'action')
      expect(action).toMatchObject({ pinned: 'right' })
      expect(action?.hide).toBeFalsy()
    }
  })
})

describe('Label printed, In transit, Delivered actions (O19, O19c, O19d)', () => {
  const printed = { ...ROW, status: 'LABEL_PRINTED', trackingNumber: 'GLS1', labelUrl: 'https://label.test/1.pdf' }

  it('Label printed: Mark shipped, Reprint (named for the order), no row menu (board O19)', () => {
    const out = cell('ActionCell', { tab: 'label_printed' }, printed)
    expect(text(out)).toBe('Mark shipped')
    expect(out).toContain('aria-label="Reprint the label for 402-1234567-1234567"')
    expect(out).not.toContain('More actions for')
    expect(out).not.toContain('aria-disabled')
  })

  it('Label printed: held while a step runs, until the next read, or without permission; Reprint without a label', () => {
    const out = cell('ActionCell', { tab: 'label_printed', blocked: { s1: 'Working…' } }, printed)
    expect(out.match(/aria-disabled="true"/g)).toHaveLength(2)
    expect(out).toContain('aria-description="Working…"')
    expect(cell('ActionCell', { tab: 'label_printed', heldReason: 'No permission' }, printed)).toContain('aria-description="No permission"')
    expect(cell('ActionCell', { tab: 'label_printed' }, { ...printed, labelUrl: null })).toContain('aria-description="This parcel has no label to open."')
  })

  it('Label printed: while another step runs on the page, every row’s steps are held with the reason (no dead buttons)', () => {
    const out = cell('ActionCell', { tab: 'label_printed', running: true }, printed)
    expect(out.match(/aria-description="A step is running on the ticked parcels: wait for it to finish"/g)?.length).toBe(2)
    expect(out).toContain('aria-disabled="true"')
  })
  it('Label printed: a void with no known outcome holds Mark shipped and Reprint in its own words', () => {
    const words = 'Nexus is not sure the label was voided at the carrier. Check it at the carrier, then confirm what you found.'
    const out = cell('ActionCell', { tab: 'label_printed', blocked: { s1: words } }, printed)
    expect(out.match(new RegExp(`aria-description="${words}"`, 'g'))?.length).toBe(2)
  })
  it('In transit: Mark delivered; held without the right and while a step runs', () => {
    const row = { ...printed, status: 'IN_TRANSIT' }
    const out = cell('ActionCell', { tab: 'in_transit' }, row)
    expect(text(out)).toBe('Mark delivered')
    expect(out).not.toContain('aria-disabled')
    expect(cell('ActionCell', { tab: 'in_transit', heldReason: 'No right' }, row)).toContain('aria-description="No right"')
    expect(cell('ActionCell', { tab: 'in_transit', running: true }, row)).toContain('aria-description="A step is running on the ticked parcels: wait for it to finish"')
  })

  it('Delivered: Open, to the order popup', () => {
    const out = cell('ActionCell', { tab: 'delivered' }, { ...printed, status: 'DELIVERED' })
    expect(text(out)).toBe('Open')
    expect(out).toContain('href="/fulfillment/outbound/shipments?order=o1"')
  })
})

describe('Exceptions actions (O20)', () => {
  const at = (over: Partial<Row>): Row => ({ ...ROW, status: 'SHIPPED', trackingNumber: 'GLS1', ...over })
  const ctxOf = (over: Partial<Ctx> = {}) => ctx({ tab: 'exceptions', ...over }).ref.current
  const reasonOf = (out: string) => /aria-description="([^"]*)"/.exec(out)?.[1] ?? ''

  it('the problem’s button per kind, then ⋯ named for the order; a returned parcel: Open order (to the popup)', () => {
    const nopickup = cell('ActionCell', { tab: 'exceptions' }, at({ status: 'LABEL_PRINTED', exceptionReason: 'NO_PICKUP_48H' }))
    expect(text(nopickup)).toBe('Mark shipped')
    expect(nopickup).toContain('aria-label="More actions for 402-1234567-1234567"')
    expect(nopickup).toContain('aria-haspopup="menu"')
    const upload = cell('ActionCell', { tab: 'exceptions' }, at({ exceptionReason: 'UPLOAD_FAILED', trackingUpload: { id: 'u1', status: 'FAILED' } }))
    expect(text(upload)).toBe('Retry tracking')
    expect(upload).not.toContain('aria-disabled')
    const track = cell('ActionCell', { tab: 'exceptions' }, at({ exceptionReason: 'NO_SCAN_72H', trackingUrl: 'https://track.test/1' }))
    expect(text(track)).toBe('Track')
    expect(track).not.toContain('aria-disabled')
    const returned = cell('ActionCell', { tab: 'exceptions' }, at({ status: 'RETURNED', exceptionReason: 'RETURNED' }))
    expect(text(returned)).toBe('Open order')
    expect(returned).toContain('href="/fulfillment/outbound/shipments?order=o1"')
  })

  it('held with a reason: no stored tracking page, no failed upload to send, a step running, no permission', () => {
    expect(reasonOf(cell('ActionCell', { tab: 'exceptions' }, at({ exceptionReason: 'DELIVERY_ATTEMPTED' })))).toBe('No tracking page is stored for this parcel')
    expect(reasonOf(cell('ActionCell', { tab: 'exceptions' }, at({ exceptionReason: 'UPLOAD_FAILED', trackingUpload: null })))).toBe('This parcel has no failed tracking upload to send again')
    expect(reasonOf(cell('ActionCell', { tab: 'exceptions', running: true }, at({ status: 'LABEL_PRINTED', exceptionReason: 'NO_PICKUP_48H' })))).toBe('A step is running on the ticked parcels: wait for it to finish')
    expect(reasonOf(cell('ActionCell', { tab: 'exceptions', heldReason: 'No permission' }, at({ exceptionReason: 'UPLOAD_FAILED', trackingUpload: { id: 'u1', status: 'FAILED' } })))).toBe('No permission')
  })

  it('⋯ in the board’s order: Void label… · Retry tracking · Release (held) · Contact customer… · Open the order · — · Open the return', () => {
    const all = at({ status: 'LABEL_PRINTED', exceptionReason: 'RETURNED_TO_SENDER', trackingUpload: { id: 'u1', status: 'DEAD_LETTER' } })
    const items = excMenuItems(all, ctxOf())
    expect(items.map((i) => (i.separator ? '—' : i.label))).toEqual(['Void label…', 'Retry tracking', 'Release', 'Contact customer…', 'Open the order', '—', 'Open the return (opens Returns in Nexus)'])
    expect(items.find((i) => i.id === 'void')?.tone).toBe('danger')
    expect(items.find((i) => i.id === 'release')).toMatchObject({ disabled: true, description: 'Only for held parcels (Ship queue, On hold tab)' })
    expect(items.find((i) => i.id === 'order')?.href).toBe('/fulfillment/outbound/shipments?order=o1')
    expect(items.find((i) => i.id === 'return')?.href).toBe('/fulfillment/returns')
  })

  it('⋯ leaves out Void and Retry where they do nothing; Release runs for a parcel on hold; writes held without permission', () => {
    const plain = excMenuItems(at({ exceptionReason: 'NO_SCAN_72H' }), ctxOf())
    expect(plain.map((i) => i.label)).toEqual(['Release', 'Contact customer…', 'Open the order'])
    const onHold = excMenuItems(at({ status: 'ON_HOLD' }), ctxOf())
    expect(onHold.find((i) => i.id === 'release')?.disabled).toBeUndefined()
    expect(typeof onHold.find((i) => i.id === 'release')?.onSelect).toBe('function')
    const readOnly = excMenuItems(at({ status: 'LABEL_PRINTED', trackingUpload: { id: 'u1', status: 'FAILED' } }), ctxOf({ heldReason: 'No permission' }))
    expect(readOnly.find((i) => i.id === 'void')).toMatchObject({ disabled: true, description: 'No permission' })
    expect(readOnly.find((i) => i.id === 'retry')).toMatchObject({ disabled: true, description: 'No permission' })
    expect(typeof readOnly.find((i) => i.id === 'contact')?.onSelect).toBe('function')
  })
})

describe('Trash action (O21)', () => {
  it('Restore; held while a step runs or without permission', () => {
    const trashed = { ...ROW, status: 'PACKED', deletedAt: new Date(2026, 11, 8).toISOString() }
    const out = cell('ActionCell', { tab: 'trash' }, trashed)
    expect(text(out)).toBe('Restore')
    expect(out).not.toContain('aria-disabled')
    expect(cell('ActionCell', { tab: 'trash', blocked: { s1: 'Working…' } }, trashed)).toContain('aria-description="Working…"')
    expect(cell('ActionCell', { tab: 'trash', heldReason: 'No permission' }, trashed)).toContain('aria-description="No permission"')
  })
})
