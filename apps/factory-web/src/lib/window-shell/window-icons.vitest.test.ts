import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ArrowLeftRight, Calendar, FileText, Image, Info, Landmark, Package, Printer, Trash2, Truck, Users } from 'lucide-react'
import { windowIconOf } from './window-icons'

/** owr-b-63 (FINISH row 5; P ui.js:282-285 round 36): every office / portal window has an icon tile; the title's words give it. */
describe('owr-b-63: the tile a window\'s title gives (the design\'s table M_ICON, in its order)', () => {
  it('the design\'s English words', () => {
    expect(windowIconOf('Record a payment')).toEqual({ icon: Landmark, tone: 'emerald' }) // P rec.js:693, the money windows' bank tile
    expect(windowIconOf('Print the basket cards')).toEqual({ icon: Printer, tone: 'violet' }) // "print" comes before "basket"
    expect(windowIconOf('Ship the order')).toEqual({ icon: Truck, tone: 'emerald' })
    expect(windowIconOf('Delete this draft')).toEqual({ icon: Trash2, tone: 'red' })
    expect(windowIconOf('Baskets of SO-1')).toEqual({ icon: Package, tone: 'cyan' })
    expect(windowIconOf('People on SO-2026-0088')).toEqual({ icon: Users, tone: 'blue' })
    expect(windowIconOf('A new promise date')).toEqual({ icon: Calendar, tone: 'emerald' })
    expect(windowIconOf('Send the design for approval')).toEqual({ icon: Image, tone: 'pink' })
  })
  it('the Italian words of the same rows', () => {
    expect(windowIconOf('Registra un pagamento')).toEqual({ icon: Landmark, tone: 'emerald' })
    expect(windowIconOf('Stampa le schede')).toEqual({ icon: Printer, tone: 'violet' })
    expect(windowIconOf('Elimina la bozza')).toEqual({ icon: Trash2, tone: 'red' })
    expect(windowIconOf('Allegati dell\'ordine')).toEqual({ icon: FileText, tone: 'blue' })
  })
  it('a piece of another word draws nothing wrong', () => {
    const icons = (titles: readonly string[]) => titles.map((title) => windowIconOf(title).icon)
    // Thrown away, never printed; in Italian "scartare", and "scarta" of a leather's waste is none.
    expect(icons(['Discard your changes?', 'Discard this draft?', 'Scartare questa bozza?'])).toEqual([Trash2, Trash2, Trash2])
    expect(icons(['New task on SO-1', 'My profile', 'What to update', 'Generate 3 SKUs', 'Registrate oggi', 'Scostamento alla chiusura', 'Personalizza colonne', 'Regolare'])).toEqual(Array(8).fill(Info))
    expect(icons(['Print the card', 'Ask the office', 'The file of the order', 'A new date', 'The rates of the bank', 'Ristampa l’etichetta', 'La persona e il reparto'])).toEqual([Printer, ArrowLeftRight, FileText, Calendar, Landmark, Printer, Users])
  })
  it('a pickup is a van, a thing taken away is a bin', () => {
    for (const title of ['Prenota un ritiro', 'Prenota un ritiro · A1', 'Book a pickup', 'Chi l’ha ritirata?', 'Ritira il cliente']) expect(windowIconOf(title), title).toEqual({ icon: Truck, tone: 'emerald' })
    for (const title of ['Ritirare la richiesta?', 'Questa offerta è stata ritirata', 'Richiami e ritiri', 'Annulla il ritiro', 'Cancel the pickup']) expect(windowIconOf(title), title).toEqual({ icon: Trash2, tone: 'red' })
  })
  it('no rule: the design\'s info tile in slate', () => {
    expect(windowIconOf('Hello')).toEqual({ icon: Info, tone: 'slate' })
  })
})

describe('owr-b-63: the shared window takes it (pins)', () => {
  it('a window that names no icon; icon={null} and a floor window keep the plain head', () => {
    const parts = readFileSync(new URL('../i18n/ds-parts.tsx', import.meta.url), 'utf8')
    expect(parts).toContain("const auto = icon === undefined && typeof title === 'string' && !/\\bfw-floor/.test(props.className ?? '') ? windowIconOf(title) : null")
    expect(parts).toContain('<WindowTitle icon={tile} tone={tone ?? auto?.tone}>')
    expect(readFileSync(new URL('../../floor/tasks/instructions/view/ZoomDialog.tsx', import.meta.url), 'utf8')).toContain('icon={null /* owr-b-63')
  })
})

// ---- owr-s4-ns-take (lead 43, 2026-12-06): P's "take" meant "Take out" — a "take … back" that undoes something deletes nothing ----
const said = (locale: 'en' | 'it', file: string, key: string): string => {
  const words = JSON.parse(readFileSync(new URL(`../../../messages/${locale}/${file}.json`, import.meta.url), 'utf8')) as Record<string, unknown>
  const value = key.split('.').reduce<unknown>((at, part) => (at as Record<string, unknown>)[part], words)
  if (typeof value !== 'string') throw new Error(`${locale}/${file}:${key} is no words`)
  return value.replace(/\{[^}]+\}/g, 'SO-2026-0031') // a title as drawn, its values filled
}

describe('owr-s4-ns-take: no red bin on a window that takes something back (the 6 English, the 2 Italian)', () => {
  const REVERSALS: ReadonlyArray<readonly ['en' | 'it', string, string]> = [
    ['en', 'cost-sheets', 'verBack.title'], // Take back version {version}
    ['en', 'piecerates', 'periods.backTitle'], // Take the review back
    ['en', 'purchasing-subcontracting-depth', 'cost.reverse.title'], // Take a charge back
    ['en', 'quality', 'reverse.title'], // Take released garments back
    ['en', 'finance-bank', 'reverse.title'], // Take back this acceptance?
    ['en', 'finance-payments-depth', 'writeOff.takeBackTitle'], // Take the write-off back (never the "off" of "write-off")
    ['it', 'cost-sheets', 'verBack.title'], // Revoca la versione {version} (was "Ritira": the bin of "withdraw")
    ['it', 'piecerates', 'periods.backTitle'], // Riporta la revisione in anteprima (was "Ritira la revisione")
  ]
  it.each(REVERSALS)('%s %s:%s draws no bin', (locale, file, key) => {
    const title = said(locale, file, key)
    expect(windowIconOf(title).icon, title).not.toBe(Trash2)
  })

  it('the removals keep it: take … out / off / down, a request taken back, withdraw, delete, cancel (both languages)', () => {
    for (const title of [
      said('en', 'factory-structure', 'takeOut.title'), // Take {name} out?
      said('en', 'products-projects-people', 'out.removeTitle'), // Take {name} out of {project}?
      said('en', 'people-by-customer', 'ask.title'), // Take out for every customer?
      said('en', 'order-shipments', 'door.title.takeOff'), // Take this order off
      said('en', 'warehouse-shipments-depth', 'shipOrders.takeOffTitle'), // Take {order}'s garments off {number}
      said('en', 'compliance-register-depth', 'public.withdrawTitle'), // Take the public notice down
      said('en', 'purchasing-orders-depth', 'withdraw.overrideTitle'), // Take the request back?
      said('en', 'sales-orders-depth', 'wait.withdrawTitle'), // Take back the request on {number}?
      said('en', 'piecerates', 'publication.withdrawTitle'), // Withdraw this publication
      said('it', 'piecerates', 'publication.withdrawTitle'), // Ritira questa pubblicazione
      said('it', 'purchasing-orders-depth', 'withdraw.overrideTitle'), // Ritirare la richiesta?
      'Delete this draft',
      'Elimina la bozza',
    ])
      expect(windowIconOf(title), title).toEqual({ icon: Trash2, tone: 'red' })
  })

  it('a "take" that removes nothing never drew the bin rightly: intake, takes, take … in', () => {
    for (const title of [said('en', 'sales-returns', 'intake.title'), said('en', 'warehouse-receiving-depth', 'unplanned.noPermission.title'), said('en', 'options-followups', 'takes.title')])
      expect(windowIconOf(title).icon, title).not.toBe(Trash2)
  })
})
