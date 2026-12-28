/**
 * What a percent box may show while a person types. The page holds the last number it was told, and a press on "Send" sends that
 * one, so the box may never show anything else. The shared box keeps an empty text and says nothing: all digits of "300"
 * taken away left an empty box over a 3, and the 3 was sent.
 */
/** `stay`: it reads as the number that the page was told. `minus`: the first letter of a number below zero, the page holds 0 meanwhile. `back`: the page's own number has to stand there again. */
export function whileTyping(text: string, { step = 1, min }: { step?: number; min?: number }): 'stay' | 'minus' | 'back' {
  const t = text.trim().replace(',', '.')
  if ((Number.isInteger(step) ? /^-?\d+\.?$/ : /^-?\d+(\.\d*)?$/).test(t)) return 'stay'
  return t === '-' && min != null && min < 0 ? 'minus' : 'back'
}
/** When a person leaves the box: "12," is still the 12, a lone "-" is not the 0. */
export const boxSays = (text: string, value: number | ''): boolean => {
  const t = text.trim().replace(',', '.')
  return t === '' ? value === '' : value !== '' && Number(t) === value
}
