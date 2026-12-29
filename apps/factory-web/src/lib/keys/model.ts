/**
 * THE KEYS OF THIS MACHINE. Our words and buttons name the keys of a Mac ("⌘ ↵", "⌘S"). On every other machine the same key is Ctrl; where there is no
 * keyboard, a button names none (./keys.css).
 */

/** Any sign our words have for the keys, on this machine: "⌘S" is "Ctrl+S", "⌘⇧Z" is "Ctrl+Shift+Z", "⌘-click" is "Ctrl-click", "⌘ ↵" is "Ctrl ↵". */
export function keyWords(text: string, mac: boolean): string {
  if (mac || !/[⌘⌥]/.test(text)) return text
  return text
    .replace(/⇧⌘(?=[A-Z↵])|⌘⇧(?=[A-Z↵])/g, 'Ctrl+Shift+')
    .replace(/⌘(?=[\p{L}↵])/gu, 'Ctrl+')
    .replace(/⌘/g, 'Ctrl')
    .replace(/⌥(?=\p{L})/gu, 'Alt+')
    .replace(/⌥/g, 'Alt')
}

export const isMacOf = (platform: string): boolean => /Mac|iPhone|iPad|iPod/.test(platform)
