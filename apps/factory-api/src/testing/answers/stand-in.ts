/**
 * A value that stands in for anything a function may be given: it reads as text ('x'), it has every property and every method, it can be
 * walked (nothing in it), and it is never a promise. The routes and the web's reading functions are called with it only to see WHAT they
 * declare; nothing of it is ever sent.
 */
export type Anything = any

const text = () => 'x'
const none = () => []

export const anything: Anything = new Proxy(function standIn() {}, {
  get: (_target, key) => {
    if (key === 'then') return undefined
    if (key === 'length') return 1
    if (key === Symbol.iterator) return function* nothing() {}
    if (key === Symbol.toPrimitive || ['toString', 'join', 'trim', 'toISOString'].includes(String(key))) return text
    if (['map', 'flatMap', 'filter', 'slice'].includes(String(key))) return none
    return anything
  },
  apply: () => anything,
  has: () => true,
  ownKeys: () => ['prototype'],
})
