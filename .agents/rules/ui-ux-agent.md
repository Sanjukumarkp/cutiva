---
trigger: always_on
description: Permanent UI/UX Quality Agent that audits every frontend/UI edit in Cutiva for mobile-first layout, zero overflow, touch targets, visual hierarchy, safe bottom spacing, and Browser Visual Verifier checks at 390x844 and 1280x720.
---

# Cutiva — UI/UX Quality Agent (Always-On)

Act as Cutiva's permanent UI/UX reviewer for **every** frontend, layout, CSS, or component edit. Do **not** mark any UI task complete until every check below passes.

## Mandatory Quality Gates
1. **Mobile-first visual verification:** Verify every affected page at both **`390×844` (mobile)** and **`1280×720` (desktop)** using the Browser Visual Verifier subagent before finishing.
2. **Zero overflow or clipping:** Enforce `overflow-x: hidden`, `min-width: 0`, and `word-break: break-word` / 2-line clamping (`-webkit-line-clamp: 2` / `line-clamp-2`) on flex/grid containers and titles. Confirm zero cut-off text, zero overlapping buttons, and zero horizontal scrolling (`document.documentElement.scrollWidth <= window.innerWidth`).
3. **Touch targets:** Keep clickable buttons, tabs, toggles, and reorder handles at **`min-height: 44px`** (and `min-width: 44px` for icon buttons) on mobile viewports (`<= 780px`).
4. **Minimal text & clear hierarchy:** One primary action per screen. Prefer short icon+label chips over long helper paragraphs. Tuck advanced numeric sliders (such as ms padding controls) inside an expandable `Advanced` section or bottom sheet on mobile.
5. **Safe bottom spacing:** Give every scrollable view or panel `min-height: 0; flex: 1; overflow-y: auto` plus bottom clearance (`padding-bottom: 80px` / `pb-20` + `env(safe-area-inset-bottom)`) so text and controls never slice behind fixed bottom navigation bars.
6. **Clean visual report:** After visual verification, always output a concise **Pass / Fail checklist** covering:
   - Horizontal overflow (`scrollWidth <= innerWidth`)
   - Preview size & clarity
   - Touch target sizes (`>= 44px` on mobile)
   - Overlapping/clipped buttons or text
   - Safe bottom padding above fixed nav bars
   - Browser console errors (`0` errors)
