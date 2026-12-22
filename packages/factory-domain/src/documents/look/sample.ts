import type { BusinessDate } from '../../core/time'
import type { CompanyLegal, DocumentInput, DocumentLanguage } from '../model'
import { sampleDocument } from '../sample'
import { documentTypeOf, type Paper } from './papers'

/**
 * A made-up paper to show a look with, for each of the nine: a customer, lines and prices nobody has, on the company's own legal
 * data. The bill knows everything its columns can show (sizes, colours, customs codes, two orders, two delivery notes). What a
 * person without the price right sees in the designer, and what a new company sees before its first bill. `sample` prints the
 * "not a valid document" banner: always on a PDF, not on the screen's small pictures.
 */
export function lookSample(paper: Paper, language: DocumentLanguage, company: CompanyLegal, date: BusinessDate, sample = true): DocumentInput {
  const base = { ...sampleDocument(documentTypeOf(paper), language, company, date), sample }
  if (paper !== 'INVOICE' && paper !== 'CREDIT_NOTE') return base
  const it = language === 'it'
  const line = (code: string, description: string, size: string | null, colour: string, quantity: string, unitPrice: string, amountMinor: number, ddtNumber: string, orderNumber: string) => ({ code, description, quantity, uom: 'PCS', unitPrice, amountMinor, vatRate: '22', size, colour, hsCode: '420310', ddtNumber, orderNumber })
  return {
    ...base,
    number: paper === 'CREDIT_NOTE' ? 'CN-0004' : 'INV-0046',
    party: { name: 'Example Racing S.r.l.', address: { line1: 'Via Esempio 7', postalCode: '40121', city: 'Bologna', province: 'BO', country: 'IT' }, vatNumber: 'IT00000000000' },
    deliverTo: { name: it ? 'Example Racing, negozio' : 'Example Racing, race shop', line1: 'Via Prova 3', postalCode: '40026', city: 'Imola', province: 'BO', country: 'IT' },
    references: [
      { kind: 'CUSTOMER_ORDER', number: 'ER-1207' },
      { kind: 'SALES_ORDER', number: 'ORD-0104' },
      { kind: 'DDT', number: 'DDT-0019' },
      ...(paper === 'CREDIT_NOTE' ? [{ kind: 'INVOICE' as const, number: 'INV-0041' }] : []),
    ],
    lines: [
      line('RS1-52', it ? 'Tuta racing 1, canguro' : 'Race suit 1, kangaroo', '52', it ? 'Nero' : 'Black', '1', '900.00', 90000, 'DDT-0019', 'ER-1207'),
      line('RS1-50', it ? 'Tuta racing 1, canguro' : 'Race suit 1, kangaroo', '50', it ? 'Arancione' : 'Orange', '1', '900.00', 90000, 'DDT-0019', 'ER-1207'),
      line('KS', it ? 'Saponette, paio di scorta' : 'Knee sliders, spare pair', null, it ? 'Rosso' : 'Red', '3', '20.00', 6000, 'DDT-0020', 'ER-1208'),
      line('GL1-10', it ? 'Guanti racing 1, canguro' : 'Race gloves 1, kangaroo', '10', it ? 'Nero' : 'Black', '2', '90.00', 18000, 'DDT-0020', 'ER-1208'),
    ],
    totals: { netMinor: 204000, vat: [{ rate: '22', taxableMinor: 204000, vatMinor: 44880 }], grossMinor: 248880 },
    sent: { day: date, courier: 'Example Express', tracking: 'EX-0000' },
    ...(paper === 'CREDIT_NOTE'
      ? { invoice: { kind: 'TD04' } }
      : { invoice: { kind: 'TD01', dueDate: date }, paymentTerms: it ? 'Bonifico bancario' : 'Bank transfer', payment: { method: 'MP05', bank: { iban: 'IT00X0000000000000000000000', bankName: 'Banca Finta', accountHolder: company.legalName }, instalments: [{ dueDate: date, amountMinor: 248880 }] } }),
  }
}
