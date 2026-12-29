/**
 * An answer without its moments. A test that hunts a hidden amount in a whole answer finds "7.5" in "…:17.512Z" too, a few times in a
 * hundred runs, and is red by pure chance. Only a whole moment goes; every other number stays, so a leak is still found.
 */
export const withoutTimes = (text: string): string => text.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})/g, '(time)')
