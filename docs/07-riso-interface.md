# Riso Interface Direction

> Superseded by `docs/08-readability-redesign.md`. The final interface removes texture and print effects from content surfaces.

## Goal

Add a distinctive print-inspired layer to the Milestone web client without changing domain behavior, chain reads, wallet flows, or transaction states.

## Visual system

| Token         | Value     | Use                                    |
| ------------- | --------- | -------------------------------------- |
| Paper         | `#f2ead8` | Page ground                            |
| Paper light   | `#fbf7ec` | Form fields and panels                 |
| Ink           | `#1b1d18` | Type, rules, hard shadows              |
| Safety orange | `#ef5b2a` | Primary action and registration accent |
| Moss          | `#526649` | Confirmation and secondary action      |
| Riso blue     | `#245b73` | Cool overprint plate                   |
| Riso coral    | `#d94f70` | Small warning and proof accent         |

The medium uses square corners, hard offset shadows, thin rules, halftone dots, paper fibers, and small fixed plate offsets. It does not use soft gradients, glass panels, or purple hues.

## Structure

Keep the existing root Model, Message union, update function, ChainService, commands, and subscriptions unchanged.

Add:

- Static SVG dither and paper-fiber tiles under `apps/web/public/riso/`.
- Riso tokens and motion tokens in `styles.css`.
- Print registration marks, proof stamps, plate offsets, halftone fills, and stamp-like transaction feedback.
- Small view markup additions for decorative stamps and marks. Decorative nodes use `aria-hidden`.

## Motion

| Element                   | Purpose                   | Tool           | Properties                          | Duration                  |
| ------------------------- | ------------------------- | -------------- | ----------------------------------- | ------------------------- |
| First-load sections       | Delight and reading order | CSS keyframes  | `opacity`, `transform`, `clip-path` | 420 ms with 60 ms stagger |
| Transaction feedback      | State indication          | CSS keyframes  | `opacity`, `transform`              | 260 ms                    |
| Funding progress          | State indication          | CSS transition | `transform`                         | 600 ms                    |
| Ledger row hover          | Feedback                  | CSS transition | `transform`, `background-color`     | 160 ms                    |
| Button press              | Feedback                  | CSS transition | `transform`                         | 120 ms                    |
| Background halftone drift | Delight                   | CSS keyframes  | `transform`                         | 18 s linear               |

Use `cubic-bezier(0.23, 1, 0.32, 1)` for entrances. Use `cubic-bezier(0.77, 0, 0.175, 1)` for on-screen movement. Gate hover motion behind `(hover: hover) and (pointer: fine)`. Reduced motion keeps opacity changes and removes movement.

## Performance

No JavaScript animation loop. No per-frame Model updates. No animated layout properties. The browser caches static texture tiles. Only `transform`, `opacity`, `clip-path`, and `background-color` animate.

## Verification

- Run typecheck, lint, all 56 web tests, and production build.
- Inspect the real page on desktop and at 390 by 844.
- Check reduced motion.
- Check browser console errors.
- Check campaign actions and transaction feedback still work.

## Final renders

![Riso campaign ledger on desktop](riso/ledger-desktop.jpg)

![Riso campaign ledger on mobile](riso/ledger-mobile.png)

![Riso campaign detail on mobile](riso/detail-mobile.png)
