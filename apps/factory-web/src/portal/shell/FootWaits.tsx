import '../../lib/stand-still/stand-still.css'

/** As long as a page may take to be read; afterwards the foot is there all the same. */
export const FOOT_WAITS = 'footer.fw-pfoot { animation: fw-stand-still-comes 3s step-end !important; }'

/**
 * Stands beside the grey rows of a page that is read: the foot of the portal comes with the page. Grey rows are shorter than what they stand for, so the
 * foot stood in sight under them, and its two links went away from under the finger when the page came. Nothing waits for it, and its place is kept.
 */
export const FootWaits = () => <style>{FOOT_WAITS}</style>
