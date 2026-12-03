import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Calendar, FileText, Image, Info, Landmark, Package, Printer, Trash2, Truck, Users } from 'lucide-react'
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
