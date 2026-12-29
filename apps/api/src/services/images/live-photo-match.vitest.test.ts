import sharp from 'sharp'
import { beforeAll, describe, expect, it } from 'vitest'
import { matchSlot, printDistance, printOf, type LivePhoto, type MyPhoto } from './live-photo-match.js'

/** The proof of "the same photo", with real pictures made smaller and saved again, as a channel does it. */
const mine: Record<string, MyPhoto> = {}
const live: Record<string, LivePhoto> = {}
const prints: Record<string, string> = {}
const svg = (body: string) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1600"><rect width="1600" height="1600" fill="#f4f4f4"/>${body}</svg>`)).jpeg({ quality: 92 }).toBuffer()
const jacket = (colour: string, turn = 0) => svg(`<g transform="rotate(${turn} 800 800)"><path d="M500 300 L1100 300 L1400 700 L1250 850 L1150 700 L1150 1400 L450 1400 L450 700 L350 850 L200 700 Z" fill="${colour}"/><rect x="450" y="800" width="700" height="60" fill="#c33"/></g>`)
const chart = (words: string[]) => svg(words.map((w, i) => `<text x="100" y="${260 + i * 260}" font-size="150" font-family="sans-serif">${w}</text>`).join(''))

beforeAll(async () => {
  const photos: Record<string, Buffer> = { black: await jacket('#222222'), brown: await jacket('#4a2f22'), side: await jacket('#222222', 25),
    chartIt: await chart(['TABELLA TAGLIE', 'Petto', 'Altezza']), chartDe: await chart(['GRÖSSEN', 'Brustumfang', 'Körperhöhe']) }
  for (const [name, buffer] of Object.entries(photos)) {
    const small = await sharp(buffer).resize(500).jpeg({ quality: 60 }).toBuffer()
    mine[name] = { id: name, url: `https://cdn.example/${name}.jpg`, label: name, width: 1600, height: 1600, ...(name.startsWith('chart') ? { versionGroupId: 'chart', languageTag: name.slice(5).toLowerCase() } : {}) }
    live[name] = { slot: 'MAIN', url: `https://images.channel.example/${name}-copy.jpg`, width: 500, height: 500 }
    prints[mine[name].url] = await printOf(buffer); prints[live[name].url] = await printOf(small)
  }
})
const all = () => Object.values(mine)

describe('is the photo on sale mine?', () => {
  it('a smaller, saved again copy of my photo is the same', () => {
    for (const name of Object.keys(mine)) expect(matchSlot(mine[name], live[name], all(), prints), name).toEqual({ state: 'SAME', reason: 'Same' })
  })
  it('another colour or angle of the same product is never "the same"', () => {
    expect(printDistance(prints[mine.black.url], prints[live.brown.url])!.worst).toBeGreaterThan(13)
    expect(matchSlot(mine.black, live.brown, [mine.black], prints)).toEqual({ state: 'DIFFERENT', reason: 'Other photo' })
    expect(matchSlot(mine.black, live.side, [mine.black], prints)!.state).toBe('DIFFERENT')
  })
  it('says which photo it is when it proves one: the text of another language, or an older photo', () => {
    expect(matchSlot(mine.chartDe, live.chartIt, all(), prints)).toEqual({ state: 'DIFFERENT', reason: 'Italian text' })
    expect(matchSlot(mine.black, live.brown, all(), prints)).toEqual({ state: 'DIFFERENT', reason: 'Old photo: brown' })
  })
  it('the channel names my address: the same, without looking at the picture', () => {
    expect(matchSlot(mine.black, { slot: 'MAIN', url: 'https://i.channel.example/x.jpg', source: 'https://cdn.example/black.jpg?v=2', width: null, height: null }, [], {})!.state).toBe('SAME')
  })
  it('without a proof it is not known: a picture that could not be read, or another shape', () => {
    expect(matchSlot(mine.black, live.black, [], {})).toEqual({ state: 'NOT_KNOWN', reason: 'Not known' })
    expect(matchSlot(mine.black, { ...live.black, width: 500, height: 700 }, [], prints)!.state).toBe('NOT_KNOWN')
  })
  it('an empty slot on one side says so', () => {
    expect(matchSlot(mine.black, null, [], prints)).toEqual({ state: 'DIFFERENT', reason: 'Not on sale yet' })
    expect(matchSlot(null, live.black, [], prints)).toEqual({ state: 'DIFFERENT', reason: 'Only on sale' })
    expect(matchSlot(null, null, [], prints)).toBeNull()
  })
})
