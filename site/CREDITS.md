# Credits

Everything is served from this folder. No CDN, no third-party request at runtime, no analytics.

| What | Version | Licence | Where / note |
| --- | --- | --- | --- |
| emojitap (the picker and its keyword decider) | 0.1.0 | MIT, (c) 2026 emojitap contributors | `vendor/emojitap/`: the library's own built `dist/core.js` and `dist/deciders/keywords.js`, copied by `scripts/build-site.mjs` on every `npm run build`. No logic was changed. |
| emojitap data tables | 0.1.0 | MIT, built from Emojibase (MIT, (c) 2017-2019 Miles Johnson, emojibase-data 17.0.0) | `data/emojitap-data.json`: Slack, GitHub and terminal status tables, the `accepts` list, vocab, glyph map, look-alike and blocklist exclusions, keyword map, re-packed from the library's `data/` folder by `scripts/build-site.mjs` on every `npm run build`; `npm run check-dist` fails when the committed copy is stale. The GitHub emoji glyph map is a small hand-written table of GitHub's 8 reaction names. |
| GSAP | 3.15.0 | GreenSock "Standard No Charge" licence (https://gsap.com/standard-license) | `vendor/gsap-3.15.0.min.js`. Free to use, including commercially; not open source. |
| Lenis | 1.3.17 (published 2025-12-28) | MIT | `vendor/lenis-1.3.17.min.js`. |
| Bricolage Grotesque (variable: wght 200-800, wdth 75-100) | @fontsource-variable/bricolage-grotesque 5.3.0 | SIL OFL 1.1 | `fonts/bricolage-grotesque-latin-wdth-normal.woff2`, licence text `fonts/LICENSE-bricolage.txt`. Display and body. |
| Instrument Serif (regular) | @fontsource/instrument-serif 5.3.0 | SIL OFL 1.1 | `fonts/instrument-serif-latin-400-normal.woff2`, licence `fonts/LICENSE-instrument-serif.txt`. Lead-in sentences, never italic. |
| JetBrains Mono (400, 700) | @fontsource/jetbrains-mono 5.3.0 | SIL OFL 1.1 | `fonts/jetbrains-mono-latin-*.woff2`, licence `fonts/LICENSE-jetbrains-mono.txt`. Code and labels. |
| Shaders, layout, copy | n/a | written for this page | `js/process.js`, `js/brand.js`, `site.js`, `style.css`, `index.html`. Colour names such as riso ink are descriptive only. |
| Brand mark: Slack, OpenAI | Simple Icons 14.15.0 (pinned; both were removed from later releases at the owners' request, so the older pinned release is vendored) | CC0 1.0 | `vendor/simple-icons/{slack,openai}.svg`. Nominative use only; the marks belong to Slack Technologies and OpenAI. Remove them if either owner objects. |
| Drawn marks: Grok Build, Amp, Jev (wordmark), Keywords (keyboard and magnifier), Terminal (prompt glyph) | n/a | drawn for this page | `vendor/marks/*.svg`. The icon set has no mark for these and the brands' sites gave no downloadable SVG; the Grok and Amp marks are simple stand-ins (a slashed circle, a bolt), not the official artwork, and the Jev wordmark is plain type. Replace with official marks when supplied. |
| emojitap logo (the mark: a geometric e with a tap point) | n/a | drawn for this page, MIT with the project | `js/brand.js` (`MARK`), the same drawing in the favicon in `index.html` and `setIdentity()`. |
| Emoji | n/a | n/a | The visitor's own platform emoji font, drawn as text. Nothing is shipped or redrawn; no Twemoji or OpenMoji files are included. |
| Brand mark: Claude, GitHub Copilot, Cursor, OpenCode, iMessage, Telegram | Simple Icons 16.36.0 (pinned) | CC0 1.0 | `vendor/simple-icons/{claude,githubcopilot,cursor,opencode,imessage,telegram}.svg`, licence `vendor/simple-icons/LICENSE.md`. Monochrome ink, nominative use; marks belong to their owners. |
