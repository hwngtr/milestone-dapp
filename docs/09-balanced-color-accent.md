# Balanced Color Accent

## Goal

Keep the readable layout from `docs/08-readability-redesign.md`. Restore the user's warm colorway and add selective Riso-inspired accents without placing texture over content.

## Color system

| Token | Value | Use |
|---|---|---|
| Paper | `#f2ead8` | Page ground |
| Surface | `#fbf7ec` | Forms and feedback |
| Ink | `#1b1d18` | Primary text |
| Muted | `#5f6358` | Secondary text |
| Line | `#d6d0c0` | Borders and rules |
| Orange | `#ef5b2a` | Graphic accents, rules, progress, logo, underline |
| Orange strong | `#b93a1a` | Colored text, focus ring, primary button |
| Moss | `#526649` | Confirmation and release |
| Danger | `#9e3427` | Errors |

Remove Riso blue and coral from the interface. The product uses the warm paper, orange, and moss colorway.

## Logo

Replace the current wordmark treatment with a clean geometric mark.

- Create `apps/web/public/riso/milestone-mark.svg`.
- The mark shows three ascending milestone bars inside an orange square.
- Use moss for one bar to suggest progress.
- The wordmark uses solid ink text.
- Remove text shadows and the halftone square beside the wordmark.
- No texture touches the letters.

## Accent placement

Add color only where it supports hierarchy:

- Masthead bottom rule uses bright orange.
- Hero heading keeps `Fund work.` in ink and sets `Release proof.` in orange strong.
- A thin bright orange underline draws beneath the orange phrase on first load.
- Section eyebrows use orange strong.
- Campaign row numbers use orange strong.
- Campaign row hover shows a subtle orange left rule.
- Create panel has a 3 pixel orange top border.
- Primary button uses orange strong with near-white text.
- Funding progress uses bright orange.
- Milestone numbers use orange strong.
- Footer rule uses bright orange.

Do not add color or texture to input backgrounds, body text, fact labels, evidence hashes, or long-form content.

## Riso detail

Use one small halftone tile as a decorative bullet beside the `Public registry` eyebrow. Keep it away from text and above 12 pixels in size. Do not use full-page halftone, blend modes, or patterned panel backgrounds.

## Motion

| Element | Purpose | Tool | Properties | Duration |
|---|---|---|---|---|
| Hero underline | First-load delight | CSS transition | `transform` | 320 ms |
| Row hover rule | Feedback | CSS transition | `transform` | 120 ms |
| Button press | Feedback | CSS transition | `transform` | 120 ms |
| Transaction feedback | State indication | CSS transition | `opacity`, `transform` | 180 ms |

No continuous motion. No clip-path. No stagger. Reduced motion keeps color feedback and removes transform movement.

## Verification

- Run typecheck, lint, all 56 web tests, and production build.
- Inspect desktop and 390 by 844 mobile renders.
- Check Lighthouse accessibility and best practices.
- Check reduced motion.
- Check the logo, headline, form, rows, and detail remain readable.

## Final renders

![Balanced color ledger on desktop](balanced-color/ledger-desktop.jpg)

![Balanced color detail on desktop](balanced-color/detail-desktop.jpg)

![Balanced color ledger on mobile](balanced-color/ledger-mobile.png)

![Balanced color detail on mobile](balanced-color/detail-mobile.png)
