/**
 * owb-ss-lm2a/b — two made-up printed pages for the design index only (the index reads no file): a design page across (front and back)
 * and a measurement page upright, as small drawings. Made-up words, the customer CODE only.
 */
const svg = (body: string, w: number, h: number) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}'><rect width='${w}' height='${h}' fill='white'/>${body}</svg>`)}`
const suit = (x: number) => `<path d='M${x} 60 l18 -14 h24 l18 14 l10 70 h-16 l-6 -44 v84 h-18 l-3 -60 l-3 60 h-18 v-84 l-6 44 h-16 z' fill='#2b2f36'/><path d='M${x + 18} 46 h24 l-12 40 z' fill='#d0d4da'/>`
export const DEMO_DESIGN_PAGE = svg(`<text x='10' y='16' font-size='8' font-family='sans-serif' font-weight='700'>C-ALPHA</text><text x='50' y='16' font-size='6' font-family='sans-serif'>Race suits 2027 · Race suit 1</text><line x1='8' y1='22' x2='289' y2='22' stroke='#2b2f36'/>${suit(60)}${suit(180)}<text x='85' y='200' font-size='6' font-family='sans-serif'>FRONT</text><text x='207' y='200' font-size='6' font-family='sans-serif'>BACK</text>`, 297, 210)
export const DEMO_SIZES_PAGE = svg(`<text x='10' y='16' font-size='8' font-family='sans-serif' font-weight='700'>C-ALPHA</text><text x='60' y='16' font-size='6' font-family='sans-serif'>Measurements · Race suit 1</text><line x1='8' y1='22' x2='202' y2='22' stroke='#2b2f36'/>${['Chest 104', 'Waist 88', 'Hips 100', 'Inside leg 82', 'Arm 64', 'Height 178'].map((row, index) => `<text x='14' y='${40 + index * 12}' font-size='6' font-family='sans-serif'>${row} cm</text><line x1='12' y1='${43 + index * 12}' x2='198' y2='${43 + index * 12}' stroke='#d0d4da'/>`).join('')}`, 210, 297)
/** owr-s3-25 (26A): a made-up garment picture (one suit, its front) for a piece and the sample basket card in the design index. */
export const DEMO_GARMENT = svg(`<rect width='120' height='200' fill='#eef1f5'/>${suit(30)}`, 120, 200)
/** owb-ss-lm2d: a made-up square that looks like a scan code (it opens nothing), for the print sheet in the design index. */
export const DEMO_CODE = svg(
  `${[[0, 0], [14, 0], [0, 14]].map(([x, y]) => `<rect x='${x! + 1}' y='${y! + 1}' width='5' height='5' fill='none' stroke='black' stroke-width='1.4'/><rect x='${x! + 2.5}' y='${y! + 2.5}' width='2' height='2'/>`).join('')}${[[9, 2], [10, 5], [8, 9], [12, 10], [15, 9], [17, 12], [9, 14], [11, 17], [14, 15], [17, 17], [10, 11], [13, 13]].map(([x, y]) => `<rect x='${x}' y='${y}' width='2' height='2'/>`).join('')}`,
  20,
  20,
)
