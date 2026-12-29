import { expect, it } from 'vitest'
import { typeName } from './type-name'

it('🔴 a product type never stands there in capitals, a typed name stays', () => {
  expect(['PROTECTIVE_GEAR', 'OUTERWEAR', 'Giacca moto', 'jacket', ''].map(typeName)).toEqual(['Protective gear', 'Outerwear', 'Giacca moto', 'jacket', ''])
})
