import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import type { IncidentRecord } from '../api'
import { record } from '../_demo/fixtures'
import type { IncidentRecordModel } from '../view-model'
import { RecordDialogs } from './view/RecordDialogs'

// A window draws in the page's body: here in place, so its words can be read.
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

const free = record({ actions: [], inail: { ...record().inail, deadlines: [] } })
const words = (dialog: 'cancel' | 'close', over: Partial<IncidentRecord>, locale: 'en' | 'it' = 'en') => {
  const incident = { ...free, ...over }
  const state = dialog === 'cancel' ? { kind: 'cancel', reason: '', busy: false, problem: null } : { kind: 'close', busy: false, problem: null }
  return textOf(render(createElement(RecordDialogs, { model: { dialog: state } as unknown as IncidentRecordModel, incident }), locale))
}
const doubt = (of: boolean) => ({ ...free.people, doubt: of })

describe('cancel a report of an accident', () => {
  it('what is written of the person sounds like a real accident: it asks to look first, also while nobody said how serious it is; no word of why', () => {
    for (const severity of ['FIRST_AID', null] as const) {
      expect(words('cancel', { severity, people: doubt(true) })).toContain('A real accident is closed, not cancelled.')
      expect(words('cancel', { severity, people: doubt(true) }, 'it')).toContain('Un infortunio vero si chiude, non si annulla.')
      expect(words('cancel', { severity, people: doubt(true) })).not.toMatch(/hospital/i)
      expect(words('cancel', { severity, people: doubt(false) })).not.toContain('A real accident')
    }
  })

  it('it cannot be cancelled at all: only that is said', () => {
    expect(words('cancel', { severity: 'LOST_DAYS', people: doubt(true) })).not.toContain('A real accident')
  })

  it('closing says it only of a word somebody chose', () => {
    expect(words('close', { severity: 'FIRST_AID', people: doubt(true) })).toContain('Look at it once before you close.')
    expect(words('close', { severity: null, kind: 'NEAR_MISS', people: doubt(true) })).not.toContain('Look at it once')
  })
})
