# Web fonts (self-hosted)

Loaded by `../layout.tsx` with `next/font/local`, so `next build` fetches no font from the network.

| File | Family | Axis | Licence |
|---|---|---|---|
| `inter-latin-ext.woff2` | Inter 4.001 (optical size fixed at 14, as Google serves it) | wght 100-900 | `Inter-OFL.txt` |
| `space-grotesk-latin-ext.woff2` | Space Grotesk 2.000 | wght 300-700 | `SpaceGrotesk-OFL.txt` |
| `jetbrains-mono-latin-ext.woff2` | JetBrains Mono 2.211 | wght 100-800 | `JetBrainsMono-OFL.txt` |

All three: SIL Open Font License 1.1, no Reserved Font Name. Each OFL.txt is the exact upstream text.

Source: github.com/google/fonts at commit `1179807583d55291a13604e30b6affd988d08bb4` —
`ofl/inter/Inter[opsz,wght].ttf`, `ofl/spacegrotesk/SpaceGrotesk[wght].ttf`, `ofl/jetbrainsmono/JetBrainsMono[wght].ttf`
(the same files the Google Fonts API served before). Coverage: Google's own `latin` + `latin-ext` unicode ranges.

Build (fontTools 4.69.1 + brotli, in a venv outside the repo):

```sh
LATIN="U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD"
EXT="U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF"
fonttools varLib.instancer 'Inter[opsz,wght].ttf' opsz=14 -o inter-wght.ttf
fonttools subset inter-wght.ttf            --unicodes="$LATIN,$EXT" --layout-features='*' --flavor=woff2 --output-file=inter-latin-ext.woff2
fonttools subset 'SpaceGrotesk[wght].ttf'  --unicodes="$LATIN,$EXT" --layout-features='*' --flavor=woff2 --output-file=space-grotesk-latin-ext.woff2
fonttools subset 'JetBrainsMono[wght].ttf' --unicodes="$LATIN,$EXT" --layout-features='*' --flavor=woff2 --output-file=jetbrains-mono-latin-ext.woff2
```

The instancer stamps the build time into Inter's `head` table, so a rebuild of Inter differs in a few bytes only.
