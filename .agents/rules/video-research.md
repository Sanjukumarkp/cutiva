---
trigger: model_decision
description: Competitive research on CutAI (tech stack, mistakes to avoid, and product differentiators) to consult when designing video cutting, hosting, or pricing features.
---

# CutAI Competitive Breakdown (for Cutiva)

## Tech Stack Lessons
- STT: Deepgram (word-level timestamps).
- Hosting/DB to avoid: Fly.io and Supabase (cost creep at scale). Prefer Cloudflare Workers + R2 for storage/egress.
- Compute: Modal for serverless jobs only where local FFmpeg/WebCodecs isn't feasible.
- Billing: Stripe (web) / RevenueCat (mobile). Analytics: PostHog.

## Product Differentiators (How Cutiva Beats CutAI)
1. Audio + Visual scene awareness (keeps silent B-roll).
2. Preview diff + Conservative / Balanced / Tight slider before rendering.
3. Exportable timelines (`.otio` / XML / CapCut draft JSON) so creators aren't locked in.
4. Automated regression suite on messy test clips so updates never ship over-aggressive cuts.
