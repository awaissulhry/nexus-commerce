import { PIECE_CALLS } from '@nexus/factory-domain/production/calls/rules'
import type { DepartmentTone } from '../../../lib/department/model'

/**
 * "What is wrong?": the one door for trouble, behind the red Help of every page. A frightened or tired person does not choose between
 * pages: "Someone is hurt" stands first, then six pictures. A picture sends one of the site's own help calls (HELP_CALL codes, Floor rules
 * & codes); a call the site switched off has no picture, and a call no picture stands for has its row under "More", so nothing the office
 * keeps is lost. Pure.
 */
export const PICTURES = ['machine', 'material', 'piece', 'design', 'leader', 'other'] as const
export type Picture = (typeof PICTURES)[number]

/** The call each picture sends, the first the site has. On a basket "Design not clear" asks its designer; without one the leader comes. */
const CODES: Readonly<Record<Picture, { readonly alone: readonly string[]; readonly basket: readonly string[] }>> = Object.freeze({
  machine: { alone: ['MACHINE', 'MAINTENANCE'], basket: ['MACHINE', 'MAINTENANCE'] },
  material: { alone: ['MATERIAL'], basket: ['MATERIAL'] },
  piece: { alone: PIECE_CALLS, basket: PIECE_CALLS },
  design: { alone: ['UNCLEAR'], basket: ['ASK_UNCLEAR', 'UNCLEAR'] },
  leader: { alone: ['TEAM_LEADER'], basket: ['TEAM_LEADER'] },
  other: { alone: ['ASK_OTHER'], basket: ['ASK_OTHER'] },
})

/** Whether a call says "a piece is bad". */
export const isPieceCall = (code: string): boolean => CODES.piece.basket.includes(code)

/**
 * Calls that need no row under "More": those a picture stands for, the red page's own, the locked basket's ask (its lock sends it), and the
 * asks about one basket's logo or patch where there is no basket.
 */
const STOOD_FOR = new Set(['SAFETY', 'ASK_ACCESS', ...Object.values(CODES).flatMap((codes) => [...codes.alone, ...codes.basket])])
/** A picture that says nothing without its basket: which piece, which design. */
const NEEDS_A_BASKET: ReadonlySet<Picture> = new Set(['piece', 'design'])
const ABOUT_A_BASKET = new Set(['ASK_LOGO', 'ASK_PATCH', 'ASK_TO_PATCH', 'PAPER'])

/** Each picture's colour (never alone: it has its icon and its words). */
export const PICTURE_TONE: Readonly<Record<Picture, DepartmentTone>> = Object.freeze({ machine: 'orange', material: 'yellow', piece: 'pink', design: 'violet', leader: 'blue', other: 'purple' })

export interface CallOffer {
  readonly id: string
  readonly code: string
}
export interface PictureTile<Type extends CallOffer> {
  readonly picture: Picture
  /** The call it sends; null: only the machines' own report stands behind it. */
  readonly type: Type | null
}

export interface HelpOffer<Type extends CallOffer> {
  readonly six: readonly PictureTile<Type>[]
  /** The site's other calls, each with its own name. */
  readonly more: readonly Type[]
  /** No basket in hand: the pictures that ask about one stand behind one tile, which scans it first. */
  readonly aboutBasket: boolean
}

/**
 * What the window shows at this site. `machines`: this person can say which machine it is, so its picture stands without a call too. `baskets`:
 * this device scans baskets, so what is about one waits for it.
 */
export function helpOffer<Type extends CallOffer>(types: readonly Type[], input: { readonly onBasket: boolean; readonly machines?: boolean; readonly baskets?: boolean }): HelpOffer<Type> {
  const find = (codes: readonly string[]): Type | null => {
    for (const code of codes) {
      const type = types.find((entry) => entry.code === code)
      if (type) return type
    }
    return null
  }
  const behind = !input.onBasket && input.baskets === true
  const pictures = PICTURES.flatMap((picture) => {
    const type = find(CODES[picture][input.onBasket ? 'basket' : 'alone'])
    return type || (picture === 'machine' && input.machines) ? [{ picture, type }] : []
  })
  const six = behind ? pictures.filter((tile) => !NEEDS_A_BASKET.has(tile.picture)) : pictures
  return { six, aboutBasket: six.length < pictures.length, more: types.filter((type) => !STOOD_FOR.has(type.code) && (input.onBasket || !ABOUT_A_BASKET.has(type.code))) }
}

/** "Other: say it": the call goes first, then the voice note is asked. */
export const asksVoice = (picture: Picture | null): boolean => picture === 'other'
