# Product

<!-- impeccable:product-schema 1 -->

Source: the WoozApp master build specification supplied by the project owner. No separate interview was
held; every fact below comes from that brief. Items marked *(assumption)* are inferences.

## Platform

web

## Stack

React + TypeScript + Vite + Tailwind CSS + Lucide (frontend, Vercel); FastAPI + python-socketio (backend, Render);
Supabase PostgreSQL. Fixed by the brief.

## Users

- **People messaging each other**: register with a mobile number and password, find other registered users, and
  chat one-to-one in real time from a desktop or phone browser.
- **Recipients of application notifications**: the same users, receiving messages from connected applications
  (e.g. "Examination Portal") inside their WoozApp account.
- **Administrators / developers**: create integrations, issue and revoke API keys, read API and delivery logs, and
  copy integration examples into their own application.
- **Jury evaluating a live demo** *(assumption: the immediate audience)*: two browser sessions side by side plus a
  terminal script; must understand the product without reading source code.

## Product Purpose

An independent real-time messaging platform that doubles as a notification delivery API. Success: a user logs in
with a phone number and password and talks to another user instantly; an external application sends an
authenticated request with a phone number and a message, and the recipient sees it under that application's name —
with no Meta, WhatsApp, Twilio or Firebase dependency.

## Positioning

Phone-number messaging that any application can write into through a simple, keyed API, with delivery and read
receipts flowing back. Notifications arrive in the same inbox as personal chats, clearly marked as coming from an
application.

## Operating Context

- Desktop browsers (WhatsApp-Web-like two-pane layout) and mobile browsers (list → chat navigation).
- A live demonstration: two sessions logged in as different users, a terminal sending API requests.
- Free-tier hosting may cold-start; the UI must show reconnecting state honestly.

## Capabilities and Constraints

- Text-only one-to-one messaging; delivery and read receipts; presence, last seen, typing.
- Application notification channels are one-way (no reply path back to the application).
- Phone numbers are identifiers, not verified: the UI must never claim a number is verified.
- API keys are shown exactly once; no secret ever appears in the UI afterwards.
- Out of scope: groups, calls, media, stories, end-to-end encryption.

## Brand Commitments

- Name: **WoozApp**. Its own logo and identity; must not use WhatsApp logos or assets.
- Familiar to WhatsApp Web users, but not a copy.
- Visual direction pinned by the brief: clean white background, light neutral grey surfaces, dark charcoal text,
  a familiar green accent, rounded message bubbles, refined borders and shadows, Lucide icons, subtle transitions.
- Avoid: heavy gradients, neon, huge type, generic dashboard aesthetics, decorative placeholders.

## Evidence on Hand

No real users, testimonials or metrics. Dashboard numbers must come from the database; nothing is invented.

## Product Principles

1. The conversation is the product: every screen gets out of its way.
2. Honest state: sent, delivered, read and online mean exactly what they say.
3. An application's voice is visibly different from a person's.
4. Developer surfaces are copy-paste ready and never leak secrets.

## Accessibility & Inclusion

WCAG 2.1 AA contrast for text, keyboard-operable controls with visible focus, touch targets ≥ 40px on mobile
*(assumption: no stricter standard was specified)*.
