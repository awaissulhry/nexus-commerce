/**
 * Pictures for tests, as small as they can be, that an upload takes (platform/files/opens.ts): each with its own made-up words in it, so that no
 * two are the same file.
 *
 *   madeUpJpeg   a JPEG with a head and no points: it is a picture by its first bytes, and no small copy can be made of it
 *   madeUpPng    four points that open to their end, the words behind them
 */
export function madeUpJpeg(text: string): Buffer {
  const words = Buffer.from(text)
  const long = words.length + 2
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xfe, long >> 8, long & 0xff]), words, Buffer.from([0xff, 0xc0, 0, 11, 8, 0, 2, 0, 2, 1, 1, 0x11, 0, 0xff, 0xd9])])
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVR4nGNY1WH8H4QZYAwAVM4JkdYQx4gAAAAASUVORK5CYII=', 'base64')

export const madeUpPng = (text: string): Buffer => Buffer.concat([PNG, Buffer.from(text)])
