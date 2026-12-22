---
name: subline-ui-preview
description: >-
  Use this skill when visually inspecting, previewing, or QA-testing the
  SubLine indoor soccer UI across mobile sideline viewports, Demo Mode, Admin
  Portal, Team Unlock, and live match substitution flows.
---

# SubLine Mobile Sideline UI & Preview QA

SubLine is designed for one-handed phone use on fast-paced indoor soccer sidelines. Always verify UI changes at a mobile phone viewport (**390×844**) in addition to desktop width.

## Key Routes to Verify

1. **Welcome / Entry (`/`):**
   - **Try Interactive Demo** CTA works with zero password.
   - Team Code + Team Password unlock form renders cleanly and shows clear errors on invalid input.
   - Admin Portal link navigates to Admin View.
2. **Interactive Demo Mode (`/?demo=1` or `/?demo=reset`):**
   - Loads the pre-populated 12-player squad sandboxed in `localStorage`, with 1-tap `Reset` in the Demo header and Welcome screen.
   - **Setup tab:** Collapsed Match Rules disclosure (`6v6 · 20m · 4m alert · GK separate`), attendance/starters tabs, and sticky `Start Match` bar above the fold.
   - **Live tab:** Split **On Field** vs **Bench** layout, top `← Tabs` nav, `PAUSED` badge + pre-kickoff cue, live headcount guardrail (`6/6 ON`), tabular timers, free-form tap-to-mark (`OFF` / `IN`) + sticky `Clear` & `Make Subs` dock, GK swap, 2:00 Blue Card timer, `US +` / `THEM +` scoreboard, in-dock Undo, and Halftime confirmation/handoff.
   - **Roster & History tabs:** Roster editing, fairness totals, and share summary render without horizontal overflow.
3. **Admin Portal (`/admin` or `/?admin=1`):**
   - Shows appropriate sign-in prompt or admin team dashboard when authenticated.
   - Exiting Admin returns cleanly to `/`.
4. **Team Invite Deep Link (`/?team=TEST-U13`):**
   - Pre-fills the team code on the Welcome unlock screen (or enters directly if a valid token is already stored).

## Visual & Technical Checks

- No horizontal scroll at 390px width.
- Primary sideline tap targets (player cards, `SUB NOW`, clock controls) remain large and thumb-friendly.
- Zero console errors, uncaught exceptions, or CSP violations (`public/_headers` blocks inline scripts and external origins outside Google Fonts).
- Manifest (`/manifest.webmanifest`) and service worker (`/sw.js`) resolve with HTTP 200.
