/** The bars of an EAN-13 (shops scan it). Pure. */
const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'], P = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']
const flip = (x: string) => [...x].map((b) => (b === '1' ? '0' : '1')).join('')
const check = (d12: string) => String((10 - ([...d12].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0) % 10)) % 10)
/** 13 digits with a right last one; a 12-digit UPC is the same code with a 0 before it. Else null: such a code has no bars. */
export function eanOf(code: string | null): string | null {
  const d = (code ?? '').replace(/\s/g, ''), full = /^\d{12}$/.test(d) ? `0${d}` : /^\d{14}$/.test(d) && d[0] === '0' ? d.slice(1) : d
  return /^\d{13}$/.test(full) && check(full.slice(0, 12)) === full[12] ? full : null
}
/** 95 modules, "1" = a dark one. */
export function eanBits(ean: string): string {
  const d = [...ean].map(Number), par = P[d[0]]
  let bits = '101'
  for (let i = 1; i <= 6; i++) bits += par[i - 1] === 'L' ? L[d[i]] : [...flip(L[d[i]])].reverse().join('')
  bits += '01010'
  for (let i = 7; i <= 12; i++) bits += flip(L[d[i]])
  return `${bits}101`
}
