import { describe, expect, it } from 'vitest'
import type { RowValues } from '../../imports/importer'
import { locationsImporter } from './importer'

/** W2b (B-W2b-25; the B-W2a-25 gap): the Workshop column of the locations import. Made-up codes only. */

const record = (values: Record<string, string | null>) => ({ id: '00000000-0000-7000-8000-000000000001', values: { site: 'A1', code: 'A1-TERZ', name: 'At the workshop', kind: 'SUBCONTRACTOR', parent: null, workshop: 'TERZ-01', ...values } })
const plan = (values: RowValues, existing: ReturnType<typeof record> | null = null) => locationsImporter.plan(values, existing)

describe('the Workshop column of the locations import (B-W2b-25)', () => {
  it('comes after the W1 columns', () => {
    expect(Object.keys(locationsImporter.columns)).toEqual(['site', 'code', 'name', 'kind', 'parent', 'workshop'])
  })

  it("makes a workshop's stock location with its workshop, and refuses one without", () => {
    const row = { site: 'A1', code: 'A1-TERZ', name: 'At the workshop', kind: 'SUBCONTRACTOR', workshop: 'TERZ-01' }
    expect(plan(row)).toEqual({ action: 'CREATE', after: row })
    expect(plan({ site: 'A1', code: 'A1-TERZ', name: 'x', kind: 'SUBCONTRACTOR' })).toEqual({ action: 'ERROR', errors: [{ column: 'workshop', message: expect.stringContaining('name it'), words: { en: "A Subcontractor location is our stock at one workshop: name it (the subcontractor's party code).", it: 'Un’ubicazione di tipo Subcontractor è la nostra merce da un terzista: scrivi quale (il codice del terzista).' } }] })
  })

  it('refuses a workshop on another kind, a new workshop, and a kind change to or from a workshop location', () => {
    expect(plan({ site: 'A1', code: 'A1-B1', name: 'Bin', kind: 'BIN', workshop: 'TERZ-01' })).toEqual({ action: 'ERROR', errors: [{ column: 'workshop', message: expect.stringContaining('Only a Subcontractor location'), words: { en: 'Only a Subcontractor location names a workshop (and a Customer location its customer): leave the cell blank.', it: 'Solo un’ubicazione di tipo Subcontractor ha un terzista (e una di tipo Customer il suo cliente): lascia vuota la cella.' } }] })
    expect(plan({ site: 'A1', code: 'A1-TERZ', workshop: 'TERZ-02' }, record({}))).toEqual({ action: 'ERROR', errors: [{ column: 'workshop', message: expect.stringContaining('its workshop never changes'), words: { en: "This workshop location stays TERZ-01's (its workshop never changes): make a new location for another workshop.", it: 'Questa ubicazione resta di TERZ-01 (il suo terzista non cambia): per un altro terzista fanne una nuova.' } }] })
    expect(plan({ site: 'A1', code: 'A1-TERZ', kind: 'BIN' }, record({}))).toEqual({ action: 'ERROR', errors: [{ column: 'kind', message: expect.stringContaining('stays one'), words: { en: 'A workshop location stays one (its workshop never changes); make a new location instead.', it: 'L’ubicazione di un terzista resta sua: fanne una nuova.' } }] })
    expect(plan({ site: 'A1', code: 'A1-B1', kind: 'SUBCONTRACTOR', workshop: 'TERZ-01' }, record({ code: 'A1-B1', kind: 'BIN', workshop: null }))).toMatchObject({ action: 'ERROR', errors: [{ column: 'kind' }] })
  })

  it('keeps a CUSTOMER location with its party unchanged, refuses another party (B-W2b-277); makes one with its party (B-W2b-289)', () => {
    const customer = record({ code: 'A1-CUST', name: 'At the customer', kind: 'CUSTOMER', workshop: 'CUST-01' })
    expect(plan({ site: 'A1', code: 'A1-CUST', name: 'At the customer', kind: 'CUSTOMER', workshop: 'CUST-01' }, customer)).toEqual({ action: 'UNCHANGED' })
    expect(plan({ site: 'A1', code: 'A1-CUST', workshop: 'CUST-02' }, customer)).toEqual({ action: 'ERROR', errors: [{ column: 'workshop', message: expect.stringContaining('its party never changes'), words: { en: "This customer location stays CUST-01's (its party never changes): make a new location for another customer.", it: 'Questa ubicazione resta di CUST-01 (il suo cliente non cambia): per un altro cliente fanne una nuova.' } }] })
    // B-W2b-289: a new one names its customer (the adapter checks the party), sits at the top, and stays a customer's place.
    const row = { site: 'A1', code: 'A1-CUST', name: 'x', kind: 'CUSTOMER', workshop: 'CUST-01' }
    expect(plan(row)).toEqual({ action: 'CREATE', after: row })
    expect(plan({ site: 'A1', code: 'A1-CUST', name: 'x', kind: 'CUSTOMER' })).toEqual({ action: 'ERROR', errors: [{ column: 'workshop', message: expect.stringContaining('name it'), words: { en: "A Customer location is our stock at one customer or brand: name it (the customer's party code).", it: 'Un’ubicazione di tipo Customer è la nostra merce da un cliente o un marchio: scrivi quale (il codice del cliente).' } }] })
    expect(plan({ ...row, parent: 'A1-STORE' })).toEqual({ action: 'ERROR', errors: [{ column: 'parent', message: expect.stringContaining('top of the site'), words: { en: 'A Customer or Transit location sits at the top of the site: leave the parent blank.', it: 'Un’ubicazione di tipo Customer o Transit sta in cima alla sede: lascia vuota quella che la contiene.' } }] })
    expect(plan({ site: 'A1', code: 'A1-CUST', kind: 'BIN' }, customer)).toMatchObject({ action: 'ERROR', errors: [{ column: 'kind', message: expect.stringContaining('stays one') }] })
    expect(plan({ site: 'A1', code: 'A1-B1', kind: 'TRANSIT' }, record({ code: 'A1-B1', kind: 'BIN', workshop: null }))).toMatchObject({ action: 'ERROR', errors: [{ column: 'kind', message: expect.stringContaining('stays one') }] })
  })

  it('keeps the same workshop unchanged and renames the location', () => {
    expect(plan({ site: 'A1', code: 'A1-TERZ', workshop: 'TERZ-01', name: 'Renamed' }, record({}))).toEqual({ action: 'UPDATE', before: { name: 'At the workshop' }, after: { name: 'Renamed' } })
    expect(plan({ site: 'A1', code: 'A1-TERZ', workshop: 'TERZ-01' }, record({}))).toEqual({ action: 'UNCHANGED' })
  })
})
