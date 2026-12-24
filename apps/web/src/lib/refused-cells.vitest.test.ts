import { expect, it } from 'vitest'
import { refusedCells } from './refused-cells'

it('says a refused cell once, and a whole paste in one line', async () => {
  const said: string[] = []
  const refused = refusedCells((words) => said.push(words))
  refused('1.200 is not clear.')
  await new Promise((done) => setTimeout(done, 5))
  for (const reason of ['1.200 is not clear.', 'abc is no number.', 'x']) refused(reason)
  await new Promise((done) => setTimeout(done, 5))
  expect(said).toEqual(['1.200 is not clear.', '1.200 is not clear. 3 cells kept their value.'])
})
