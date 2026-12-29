import { expect, it } from 'vitest'
import type { AdsProductWord } from '@nexus/shared/ads-products'
import { wordTiles, wordTip } from './words'

const w = (o: Partial<AdsProductWord>): AdsProductWord => ({ word: 'lamp', volume: 100, seenPct: null, clickedPct: null, boughtPct: null, orders: 0, clicks: 0, spendCents: 0, salesCents: 0, hasKeyword: true, ...o })
it('what a word tells: the loudest thing first', () => expect([w({ clicks: 12, spendCents: 300 }), w({ orders: 3, seenPct: 2 }), w({ orders: 2, hasKeyword: false }), w({ seenPct: 20, clickedPct: 5 }), w({ seenPct: 20, clickedPct: 20, boughtPct: 5 }), w({ hasKeyword: false }), w({ orders: 1 }), w({ clicks: 3 })].map((x) => wordTip(x).split(':')[0])).toEqual(['12 clicks and no sale', 'It sells, but few people see it', 'It sells without a keyword of its own', 'Many see it, few click', 'Many click, few buy', 'No ads of ours for it', 'It works', 'Too early to say']))
it('the tiles; without orders no part of them, without the right no money', () => { expect(wordTiles([w({ clicks: 12, spendCents: 300 }), w({ clicks: 5, orders: 3 }), w({ clicks: 5, orders: 1, seenPct: 1 }), w({ clicks: 1, orders: 1 })])).toEqual({ clicked: 4, best: 80, little: 0, empty: 1, emptyCents: 300 }); expect(wordTiles([w({ clicks: 12, spendCents: null })])).toMatchObject({ best: null, emptyCents: null }) })
