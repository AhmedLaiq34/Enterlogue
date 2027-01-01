# Enterlogue colour scheme

The colours used by the web app ([apps/web/app/styles.css](../apps/web/app/styles.css)) and the landing page ([apps/web/public/landing.html](../apps/web/public/landing.html)). The look is a shop ledger: warm off-white paper, deep forest green ink, and a little brass gold for accents.

The app has one theme, a light one. There is no dark mode.

Contrast ratios are WCAG 2.1 values for the text colour on its own background. AA needs **4.5:1** for normal text and **3:1** for large text and UI outlines.

---

## 1. Core tokens

These six are CSS custom properties on `:root`. Use them before reaching for a hex value.

| Token | Hex | Swatch | Role |
|---|---|---|---|
| `--forest` | `#254d39` | ![](https://placehold.co/16x16/254d39/254d39.png) | Brand colour. Primary buttons, headings, strong accents |
| `--green` | `#356548` | ![](https://placehold.co/16x16/356548/356548.png) | Secondary green. Links, icons, lighter accents |
| `--ink` | `#233328` | ![](https://placehold.co/16x16/233328/233328.png) | Body text |
| `--muted` | `#58685d` | ![](https://placehold.co/16x16/58685d/58685d.png) | Secondary text, labels, captions |
| `--paper` | `#f8f7f2` | ![](https://placehold.co/16x16/f8f7f2/f8f7f2.png) | Page background |
| `--line` | `#dcded3` | ![](https://placehold.co/16x16/dcded3/dcded3.png) | Borders and dividers |

The landing page defines the same six tokens with the same values, and adds two of its own:

| Token | Hex | Role |
|---|---|---|
| `--surface` | `#fdfdfa` | Raised surfaces |
| `--mint` | `#ebf1e8` | Soft green fill |

---

## 2. Surfaces

| Use | Hex | Where |
|---|---|---|
| Page | `#f8f7f2` (`--paper`) | `:root` |
| Card | `#fffefa` | `.card`, `.secondary` button |
| Text input | `#ffffff` | `.token-input` |
| Sidebar | `#f1f3eb` | `.sidebar` |
| Sidebar shop panel | `#fafbf6` | `.side-shop` |
| Table header | `#f1f3ed` | `thead th` |
| Quoted source text | `#f3f3eb` | `.source-text` |
| Example question chips | `#f2f4eb` | `.question-examples .quiet` |
| Dialog backdrop | `#12241688` (forest-black, ~53% opacity) | `.receipt-dialog::backdrop` |

---

## 3. Text

| Use | Hex | On | Contrast |
|---|---|---|---|
| Body text (`--ink`) | `#233328` | paper | 12.4:1 ✅ |
| Muted text (`--muted`) | `#58685d` | paper / card | 5.5:1 / 5.9:1 ✅ |
| Table header text | `#566759` | `#f1f3ed` | 5.4:1 ✅ |
| Input placeholder/text | `#627266` | white | 5.1:1 ✅ |
| Sign-out link | `#526354` | sidebar | ✅ |
| Currency label (`.top-currency b`) | `#9d9e88` | paper | **2.5:1 ❌** see section 9 |

---

## 4. Buttons and navigation

| Element | Background | Text / border | Hover |
|---|---|---|---|
| `.primary` | `#254d39` (`--forest`) | `#fffef7`, 9.4:1 ✅ | `#173725` |
| `.secondary` | `#fffefa` | border `#cbd2c5` | – |
| `.quiet` | transparent | – | `#edf2e7` |
| `.nav-link.active` | `#dce7d4` | `#294d36`, 7.4:1 ✅ | – |
| `.sign-out` | transparent | `#526354` | `#e6ebdf` |
| Banner button | `#f3ecca` | `#254b35` | `#fff5d7` |

Form controls: `.field select` border `#c9d0c1`, `.token-input` border `#c3caba`.

---

## 5. Focus

| Element | Colour | Contrast on paper |
|---|---|---|
| `:focus-visible` (global) | `#a77c30` brass, 3px solid | 3.5:1 ✅ (UI, 3:1 needed) |
| `.token-input:focus-within` | `#608664` green, 2px solid | – |

---

## 6. Status messages

| State | Background | Border | Text | Contrast |
|---|---|---|---|---|
| Notice / success (`.notice`) | `#edf4e7` | – | `#33523b` | 7.8:1 ✅ |
| Error (`.error`) | `#fff0e8` | `#e5c5b9` | `#8c3025` | 7.4:1 ✅ |
| Capture issues (`.capture-issues`) | `#fff6de` | – | `#665024` | 7.1:1 ✅ |
| Badge (`.badge`) | `#e8eedf` | – | inherits | – |

Error uses brick red, not pure red, so it sits in the same warm family as the rest.

---

## 7. Category tints

Three tint pairs used to tell kinds of item apart (for example in tables and chips). Each pair is a dark text colour on a pale fill of the same hue.

| Class | Background | Text | Contrast |
|---|---|---|---|
| `.mint` | `#e3eedc` | `#386446` | 5.7:1 ✅ |
| `.gold` | `#f3ead0` | `#786220` | 4.9:1 ✅ |
| `.peach` | `#f8e5d5` | `#915a35` | 4.6:1 ✅ (just above AA) |

---

## 8. Brand and decorative

| Use | Hex | Where |
|---|---|---|
| Brand mark text | `#f8edcb` cream | `.brand-mark` |
| Short rule under headings | `#b18c50` brass | `.short-rule` |
| Shop status dot | `#558451` | `.side-shop i` |
| Shop symbol tile | `#e1e9d7` | `.shop-symbol` |
| Shop plate (shop sign card) | `#f3e5c7` fill, `#c8c8ac` border | `.shop-plate` |
| Shop plate label | `#faf6e7ed` | `.plate-label` |
| Shop plate caption | `#f4ebd6` fill, `#5e563f` text, `#d2c29d` top rule | `.shop-plate figcaption` |

### Entry banner

The dark green banner on the entry screen inverts the scheme.

| Part | Hex | Contrast on `#254b35` |
|---|---|---|
| Background | `#254b35` | – |
| Heading text | `#fff9e8` | 9.3:1 ✅ |
| Body text | `#dce5d7` | 7.6:1 ✅ |
| Eyebrow | `#cbd6a9` | ✅ |

### Landing page orb

A radial gradient from light to deep green:

```css
radial-gradient(circle at 32% 28%, #86ad91 0%, #407556 30%, #254d39 60%, #17311f 100%)
```

---

## 9. Known issues

- **`.top-currency b` is `#9d9e88` on paper: 2.5:1, below AA.** If the text carries meaning, darken it to `--muted` (`#58685d`, 5.5:1).
- **Most colours are hard-coded hex values**, not tokens. Only the six in section 1 are shared. There are about 60 one-off hex values in `styles.css`, several of them near-duplicates (for example `#254b35` vs `--forest` `#254d39`, and `#f1f3eb` vs `#f1f3ed`). Moving them into named tokens would make theme changes safe.

---

## 10. Rules for new UI

1. Use a section 1 token when one fits. Add a new token in `:root` rather than another one-off hex.
2. Keep to the warm family: greens, cream, brass, and brick red. No pure black, pure grey, or saturated blue.
3. Body text is `--ink`; secondary text is `--muted`. Do not go lighter than `--muted` for text people need to read.
4. Check every new text/background pair reaches 4.5:1 (3:1 for large text and outlines).
5. Do not rely on colour alone for status. Pair tints with a label or icon.
6. If you change a token, change it in both `apps/web/app/styles.css` and `apps/web/public/landing.html`, which keep their own copies.
