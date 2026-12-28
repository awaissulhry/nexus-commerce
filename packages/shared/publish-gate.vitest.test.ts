import { expect, it } from 'vitest'
import { gateNote } from './publish-gate.js'

it('only live earns silence; every unknown and contained mode explains its reach', () => {
  expect(gateNote('live', 'Amazon')).toBeNull()
  expect(gateNote('gated', 'Amazon')).toContain('Sending to Amazon is switched off')
  expect(gateNote('dry-run', 'Amazon')).toContain('the real listing does not change')
  expect(gateNote('sandbox', 'Amazon')).toContain('never to the real listing')
  expect(gateNote(null, 'Amazon')).toContain('does not know if sending to Amazon is switched on')
  expect(gateNote('new-mode', 'Amazon')).toContain('a mode that this page does not know (new-mode)')
})
