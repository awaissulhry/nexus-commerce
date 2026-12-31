/**
 * The page and its head (`fw-page-part`: the shell's row for the head of a record, and `main`), unseen and not pressable while a part draws one of these in
 * a `<style>`; gone with the part. The animation, and why it is one: stand-still.css.
 */
const waits = (most: string) => `.fw-page-part > * { animation: fw-stand-still-comes ${most} step-end !important; }`

/** Until a part that changes the head of the page, or moves all of it, is read. */
export const PAGE_WAITS = waits('var(--fw-still, 1.2s)')

/**
 * The server does not know how wide the screen is: it draws a list as a desk's table, with the desk's buttons over it, and a phone turned that into cards
 * the moment the page awoke. So on a phone a page the server made with a table in it comes when it is drawn for the phone.
 */
export const PHONE_WAITS = `@media (max-width: 719px) { ${waits('3s')} }`
