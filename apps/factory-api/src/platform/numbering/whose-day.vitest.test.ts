import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

/**
 * The year of a number is the year at its company: `allocateNumber` finds that day itself. A paper hands its own day only when it is not the
 * company's today, so two doors to the same paper never count two different years in one night.
 */
const SRC = fileURLToPath(new URL('../..', import.meta.url))

it('no paper hands Italy’s day to the numbering', () => {
  const doors = ['modules', 'platform']
    .flatMap((part) => readdirSync(`${SRC}/${part}`, { recursive: true, encoding: 'utf8' }).map((name) => `${part}/${name.replaceAll('\\', '/')}`))
    .filter((file) => file.endsWith('.ts') && !file.includes('vitest'))
    .filter((file) => {
      const source = readFileSync(`${SRC}/${file}`, 'utf8')
      const days = new Set([...source.matchAll(/const (\w+)(?:: BusinessDate)? = businessDate\([^,\n]*\)\n/g)].map((found) => found[1]!))
      return [...source.matchAll(/allocateNumber\([^\n]*date: (businessDate\([^,)]*\)+|\w+)/g)].some((call) => call[1]!.startsWith('businessDate(') || days.has(call[1]!))
    })
  expect(doors).toEqual([])
})
