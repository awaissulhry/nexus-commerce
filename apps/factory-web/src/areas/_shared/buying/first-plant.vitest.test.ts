import { describe, expect, it } from 'vitest'
import { firstPlant } from './api'

const site = (id: string, places = 0) => ({ id, locations: Array.from({ length: places }, (_, n) => ({ id: `${id}-${n}`, code: 'X', name: 'X', kind: 'BIN', status: 'ACTIVE' })) })

describe('the plant a window begins with', () => {
  it('is the chosen one; else the first that has a place, so a new and empty one takes nothing over; else the first there is', () => {
    const sites = [site('a-new'), site('b', 3), site('c', 1)]
    expect([firstPlant(sites, 'c'), firstPlant(sites, null), firstPlant(sites, 'gone'), firstPlant([site('a-new')], null), firstPlant([], null)].map((plant) => plant?.id ?? null)).toEqual(['c', 'b', 'b', 'a-new', null])
  })
})
