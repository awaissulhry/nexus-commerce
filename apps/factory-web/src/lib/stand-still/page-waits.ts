/**
 * The page and its head (`fw-page-part`: the shell's row for the head of a record, and `main`) while a part draws one of these in a `<style>`; gone with
 * the part. What stands in them is unseen and not pressable, and grey rows stand in its place, as in the place of a table that comes: never an empty page.
 * The animations, and why they are some: stand-still.css.
 */
const waits = (most: string) =>
  `.fw-page-part > * { animation: fw-stand-still-comes ${most} step-end !important; } main.fw-page-part { animation: fw-page-comes ${most} step-end !important; } div.fw-page-part { animation: fw-page-head-comes ${most} step-end !important; }`

/** Until a part that changes the head of the page, or moves all of it, is read: the answers of a page that opens are there by then. */
export const PAGE_WAITS = waits('0.9s')

/**
 * The server does not know how wide the screen is: it draws a list as a desk's table, with the desk's buttons over it, and a phone turned that into cards
 * the moment the page awoke. So on a phone a page the server made with a list in it comes when it is drawn for the phone.
 */
export const PHONE_WAITS = `@media (max-width: 719px) { ${waits('3s')} }`
