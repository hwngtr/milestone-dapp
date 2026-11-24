# Readability Redesign

> Supersedes the Riso-heavy interface in `docs/07-riso-interface.md`. The current design keeps Riso only as a small brand accent.
>
> `docs/09-balanced-color-accent.md` extends this redesign. It restores the warm colorway and adds selective accents.

## Goal

Rebuild the Milestone interface around comfortable reading and predictable action. Keep the Foldkit and Effect architecture unchanged.

## Design philosophy

1. Clarity before decoration.
2. Content surfaces stay solid and quiet.
3. Riso identifies the product. It does not cover information.
4. Motion confirms actions. It does not perform.
5. Every control has a clear label, focus state, and touch target.

## Considered shapes

### Shape A. Remove texture from the current Riso layout

Keep the current panels, stamps, shadows, and hierarchy. Remove backgrounds and reduce effects.

Advantages:
- Small diff.
- Fast to deliver.

Disadvantages:
- The layout depends on many boxes and oversized display type. The content remains visually busy.
- It does not address the user's request to redesign from the ground up.

### Shape B. Rebuild the visual hierarchy

Use a compact masthead and a short editorial introduction. Use an open campaign ledger, a clean create panel, and a simple campaign header. Use open milestone rows and a quiet action panel.

Advantages:
- Important information has the strongest contrast.
- Forms and chain data stay readable for long periods.
- Riso becomes a brand accent instead of a surface treatment.
- The layout works better on desktop and mobile.

Disadvantages:
- Larger CSS and view cleanup.
- Existing decorative markup must be removed.

## Decision

Use Shape B. Replace the stylesheet and remove decorative nodes that interfere with content. Keep the existing Model, Message, update, commands, subscriptions, adapter, and tests.

## Visual system

| Token | Value | Use |
|---|---|---|
| Paper | `#f6f3eb` | Page ground |
| Surface | `#fffdf8` | Forms and feedback |
| Ink | `#1b1d18` | Primary text |
| Muted | `#5f6358` | Secondary text |
| Line | `#d6d0c0` | Borders and rules |
| Orange | `#b93a1a` | Primary action and brand accent |
| Moss | `#3f5d4a` | Confirmation and release |
| Blue | `#245b73` | Small Riso plate only |
| Coral | `#d94f70` | Small Riso plate only |
| Danger | `#9e3427` | Errors |

Content surfaces use solid colors. They do not use halftone tiles, blend modes, offset shadows, or texture images.

Riso appears only in:
- The masthead wordmark plate offset.
- A small halftone brand mark.
- The footer rule.
- A brief confirmation dot on transaction feedback.

## Layout

- Maximum content width: 1200 pixels.
- Masthead: compact horizontal bar.
- Introduction: short two-column block with a smaller display heading.
- Campaign ledger: open rows, not cards.
- Create campaign: clean surface with normal border and generous field spacing.
- Campaign detail: open header, status badge, funding summary, metrics row.
- Milestones: open rows with clear amount, status, facts, and actions.
- Campaign controls: quiet surface beside the milestone list on desktop.
- Mobile: one column, no sticky action panel, full-width controls.

## Controls

- Buttons use solid fills and 1 pixel borders.
- No hard offset shadows on buttons.
- Primary button uses orange with near-white text.
- Secondary button uses surface with ink text.
- Press feedback uses `scale(0.98)`.
- Inputs use solid surface, 1 pixel border, and a clear orange focus ring.
- Disabled controls keep readable contrast.

## Motion

| Element | Purpose | Tool | Properties | Duration |
|---|---|---|---|---|
| Transaction feedback | State indication | CSS transition | `opacity`, `transform` | 180 ms |
| Button press | Feedback | CSS transition | `transform` | 120 ms |
| Row hover | Feedback | CSS transition | `background-color` | 120 ms |
| Focus ring | Feedback | CSS transition | `outline-color`, `outline-offset` | 120 ms |
| Confirmation accent | Delight | CSS transition | `opacity` | 180 ms |

No continuous background motion. No page-load clip animation. No stagger. No animated texture. Reduced motion keeps opacity and color feedback and removes transform movement.

## Verification

- Run typecheck, lint, all 56 web tests, and production build.
- Inspect desktop and 390 by 844 mobile renders.
- Exercise normal and reduced motion.
- Measure Lighthouse accessibility and best practices.
- Test all campaign actions still work.

## Final renders

![Readable campaign ledger on desktop](readability/ledger-desktop.jpg)

![Readable campaign detail on desktop](readability/detail-desktop.jpg)

![Readable campaign ledger on mobile](readability/ledger-mobile.png)

![Readable campaign detail on mobile](readability/detail-mobile.png)
