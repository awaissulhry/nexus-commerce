import { expect, it } from 'vitest'
import { evaluateRules } from './feed-transform.service.js'

const product = { name: 'Giacca Storm', brand: 'Rivano', description: 'Calda' }
const by = async (action: object, field = 'title') => (await evaluateRules({ feedTransformRule: { findMany: async () => [{ id: 'r', name: 'r', field, priority: 1, marketplace: null, condition: null, action }] } } as never, product, 'AMAZON', null)).resolved[field]

it('🔴 "add behind the title" keeps the title: the file calls our product name "title"', async () => {
  expect(await by({ type: 'append', value: ' - Gear' })).toBe('Giacca Storm - Gear')
  expect(await by({ type: 'prepend', value: 'New: ' })).toBe('New: Giacca Storm')
  expect(await by({ type: 'set', value: 'x' })).toBe('x')
  expect(await by({ type: 'template', template: '{name} {brand}' })).toBe('Giacca Storm Rivano')
  expect(await by({ type: 'append', value: '!' }, 'description')).toBe('Calda!')
})
