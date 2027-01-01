<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Cutiva — AI Video Editor Agent Rules

### Product Positioning
- Target niche: Daily talking-head, UGC, and tutorial creators ("messy raw take -> clean first cut").
- Hybrid workflow: AI delivers the first cut; user refines the last 5% on an editable timeline.
- Batch processing: Support asynchronous queueing (up to 10 videos) with status notifications.

### Hard Architectural Constraints (Lessons from CutAI)
1. **Non-destructive editing only:** Never overwrite raw source media in `data/uploads/`. Store all cuts, trims, and captions as JSON (`edit_plan.json` or OpenTimelineIO `.otio`).
2. **Prevent clipped speech:** Always apply safety padding around speech boundaries (`start_ms - 120ms`, `end_ms + 200ms`) and warn before removing more than 75% of spoken words.
3. **Preserve B-roll:** Never delete silent clips purely because there is no speech transcript. Combine audio/transcript detection (VAD + STT) with scene-change/motion checks.
4. **Cut aggressiveness modes:** Expose `Conservative` (long pauses only), `Balanced` (pauses + fillers), and `Tight` (pauses + fillers + retakes) before rendering.
5. **Avoid cost creep:** Prefer Cloudflare Workers + R2 (zero video egress fees) and client-side/local FFmpeg processing over expensive always-on hosting (like Fly.io or unmanaged cloud GPU tiers). Note that `render.yaml` / `Dockerfile` currently exist—flag any bandwidth or transcoding cost risks.
6. **Testing before shipping:** Never modify the cut-planner prompt or trimming logic without running tests against sample messy videos (retakes, background noise, silent B-roll).
7. **UI/UX Quality Agent:** All UI/component edits must pass `.agents/rules/ui-ux-agent.md` visual verification at `390×844` (mobile) and `1280×720` (desktop) before finishing.
