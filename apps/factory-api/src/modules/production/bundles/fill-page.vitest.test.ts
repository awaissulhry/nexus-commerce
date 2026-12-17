import { describe, expect, it } from 'vitest'
import { fillPage } from './fill-page'

/** N33: a page of the bundles whose place (or stuck, or held) is worked out in code. Ids count down, as the list does. */

const ids = (count: number) => Array.from({ length: count }, (_, at) => String(count - at).padStart(6, '0'))

function list(count: number, keep: (id: number) => boolean, over: { limit?: number; maxRead?: number } = {}) {
  const all = ids(count)
  let reads = 0
  const page = (after?: string) =>
    fillPage<string, string>({
      limit: over.limit ?? 50,
      maxRead: over.maxRead ?? 5000,
      after,
      read: async (from, take) => {
        reads += 1
        return all.filter((id) => from === undefined || id < from).slice(0, take)
      },
      track: async (batch) => batch,
      keep: (id) => keep(Number(id)),
      idOf: (id) => id,
      keyOf: (id) => id,
    })
  const everyPage = async () => {
    const pages: string[][] = []
    let next: string | null | undefined
    do {
      const answer = await page(next ?? undefined)
      pages.push(answer.rows)
      next = answer.next
    } while (next)
    return pages
  }
  return { page, everyPage, reads: () => reads, matching: all.filter((id) => keep(Number(id))) }
}

describe('fillPage', () => {
  it('a page that fills on the last row of a full batch still leads to the older matches', async () => {
    // 400 rows; the 50th match is row 200, the last of the first batch, and 50 more lie behind it.
    const bundles = list(400, (id) => (400 - id + 1) % 4 === 0)
    const first = await bundles.page()
    expect(first.rows).toHaveLength(50)
    expect(first.next).toBe(first.rows.at(-1))
    expect((await bundles.everyPage()).flat()).toEqual(bundles.matching)
  })

  it('every match once, in order, whatever the page and however the matches lie', async () => {
    for (const limit of [1, 7, 50, 200]) {
      for (const every of [1, 3, 90, 450]) {
        const bundles = list(2600, (id) => id % every === 0, { limit, maxRead: 1200 })
        expect((await bundles.everyPage()).flat(), `${limit}/${every}`).toEqual(bundles.matching)
      }
    }
  })

  it('"Show more" never leads to nothing: the last page says it is the last', async () => {
    const bundles = list(900, (id) => id > 850, { limit: 50 })
    expect(await bundles.page()).toEqual({ rows: bundles.matching, next: null })
  })

  it('one match far back is found in the first answer; past the most rows it reads, an empty page says where to go on', async () => {
    expect(await list(4000, (id) => id === 3).page()).toEqual({ rows: ['000003'], next: null })
    const bundles = list(4000, (id) => id === 3, { maxRead: 1000 })
    const first = await bundles.page()
    expect(first.rows).toEqual([])
    expect(first.next).not.toBeNull()
    expect((await bundles.everyPage()).flat()).toEqual(['000003'])
    expect(await list(0, () => true).page()).toEqual({ rows: [], next: null })
  })
})
