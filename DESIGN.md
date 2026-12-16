# WoozApp design system

Mode: **Operate** (chat, settings, developer console); the in-app API docs tab is **Read**.
World: pinned by the brief: WhatsApp-Web familiarity with WoozApp's own mark and greens. Earned familiarity
beats novelty; the brand lives in details (the mark, the mint outgoing bubble, the notification header, focus and
selection colours).

Tokens live in `frontend/src/styles/index.css` (`@theme`). Use the tokens, never raw hex, in components.

## Colour (restrained)

| Token | Hex | Use |
|---|---|---|
| `ink` | #1B2421 | Primary text (15.9:1 on white) |
| `ink-2` | #5A6662 | Secondary text, timestamps (≥ 4.9:1 on every surface) |
| `ink-3` | #667370 | Placeholders only (4.9:1 on white) |
| `line` | #E3E7E5 | Hairlines and borders |
| `panel` | #F6F7F6 | Sidebar headers, toolbars, second neutral layer |
| `canvas` | #EFEDE7 | Chat background (warm, so bubbles lift off it) |
| `brand-500` | #16A060 | Mark, online dot, non-text indicators |
| `brand-600` | #0B7A49 | Primary buttons, links, unread badge (white text 5.4:1) |
| `brand-700` | #0A6B40 | Hover/active of primary |
| `brand-50/100` | #EAF6EF / #D3EEDF | Selected row, focus halo, selection |
| `bubble-out` | #DCF4E6 | Outgoing bubble |
| `tick-read` | #1E74C4 | Read receipts (blue, the convention users already know) |
| `danger` | #C2362B | Errors, failed sends, revoke |

Accent is only for primary actions, the current selection and state, never decoration.

## Type

System UI stack (Segoe UI / SF / Roboto), the same family WhatsApp Web users read daily. Fixed rem scale, ratio
≈1.15: 12 · 13 · 14 (body) · 15 · 17 · 20 · 24. Weights 400/500/600. Timestamps, counts and log columns use
`tabular-nums`; monospace only for code, keys and request examples.

## Shape and depth

Controls 8px radius; bubbles 10px with the tail-side corner squared to 3px on the first message of a group.
Bubble shadow `0 1px 0.5px rgb(11 20 26 / 0.13)`. Popovers `0 8px 24px -6px rgb(16 24 22 / 0.18)`. No coloured
side borders, no glass, no gradients.

## Components and states

Every control: default, hover, focus-visible (2px `brand-500` ring, 2px offset), active, disabled, loading, error.
Skeletons for list loading. Empty states teach the next action. Panels slide in (180 ms ease-out) instead of modals;
a dialog is used only for the one-time API-key / webhook-secret reveal, which needs protected focus.

Message status glyphs: clock (pending) → check (sent) → double check (delivered) → blue double check (read);
alert (failed, with retry).

Notification channel bubbles: white, a header row with the integration initial and name plus a "Notification"
label, and a read-only footer in place of the composer ("Replies are not delivered to <name>").

## Motion

150–200 ms, ease-out. Motion only for state: panel slide, new-message fade-up (120 ms), typing dots.
`prefers-reduced-motion` turns all of it off.

## Responsive

≥ 1024px: two panes (sidebar 380px). < 1024px: the list is the first screen; a chat is its own screen with a back
button; composer pinned to the bottom with `dvh` units. Touch targets ≥ 40px.
