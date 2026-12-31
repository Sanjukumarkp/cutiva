import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cutiva-cut-test-"));

function makeTimeline({ duration, words, silences = [], autoCut = {} }) {
  return {
    duration,
    width: 1080,
    height: 1920,
    fps: 30,
    segments: [
      {
        id: "seg_full",
        sourceStart: 0,
        sourceEnd: duration,
        enabled: true,
        reason: "speech",
      },
    ],
    words: words.map((w, i) => ({
      id: w.id ?? `w_${i}`,
      text: w.text,
      start: w.start,
      end: w.end,
      deleted: w.deleted ?? false,
      confidence: 0.95,
      isFiller: w.isFiller ?? false,
      isRetake: w.isRetake ?? false,
    })),
    silences,
    highlights: [],
    captionStyle: {
      presetId: "ugc_bold_amber",
      enabled: true,
      wordsPerLine: 3,
      fontSize: 44,
      positionY: 0.72,
      uppercase: true,
      textColor: "#FFFFFF",
      highlightColor: "#F59E0B",
      outlineColor: "#0A0A0C",
      boxBackground: false,
      boxColor: "rgba(10,10,12,0.78)",
      fontWeight: 800,
    },
    audio: { normalizeLufs: -14, crossfadeMs: 25, volume: 1, denoise: false },
    autoCut: {
      silenceThresholdSec: 0.35,
      silencePaddingMs: 110,
      noiseDb: -32,
      removeFillers: true,
      removeRetakes: true,
      ...autoCut,
    },
    exportConfig: {
      aspectRatio: "9:16",
      resolution: "1080p",
      watermark: false,
      burnCaptions: true,
    },
    waveformPeaks: [],
  };
}

function assertNonOverlappingAndClamped(segments, duration, label) {
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    assert.ok(
      s.sourceStart >= 0 && s.sourceEnd <= duration + 1e-6 && s.sourceEnd > s.sourceStart,
      `${label}: segment ${i} out of bounds [${s.sourceStart}, ${s.sourceEnd}] for duration ${duration}`
    );
    if (i > 0) {
      assert.ok(
        s.sourceStart >= segments[i - 1].sourceEnd - 1e-6,
        `${label}: segment ${i} overlaps previous (${segments[i - 1].sourceEnd} > ${s.sourceStart})`
      );
    }
  }
}

try {
  execFileSync(
    path.join(process.cwd(), "node_modules/.bin/tsc"),
    [
      "src/lib/types.ts",
      "src/lib/presets.ts",
      "src/lib/otio.ts",
      "src/lib/adapters/llm.ts",
      "--module",
      "commonjs",
      "--moduleResolution",
      "node",
      "--target",
      "es2022",
      "--esModuleInterop",
      "--skipLibCheck",
      "--outDir",
      tmpDir,
    ],
    { stdio: "inherit" }
  );

  const { getCutModeSettings, DEFAULT_START_PADDING_MS, DEFAULT_END_PADDING_MS } =
    require(path.join(tmpDir, "presets.js"));
  const { buildOtioTimeline } = require(path.join(tmpDir, "otio.js"));
  const { applyAutoCut, applyDeadSpaceRemoval, runAgentCommand } = require(
    path.join(tmpDir, "adapters/llm.js")
  );

  assert.equal(DEFAULT_START_PADDING_MS, 120, "Default start padding should be 120ms");
  assert.equal(DEFAULT_END_PADDING_MS, 200, "Default end padding should be 200ms");

  // 1. Trailing word near silence boundary gets >= 200ms tail padding and >= 120ms lead-in
  const padTimeline = makeTimeline({
    duration: 6.0,
    words: [
      { text: "Stop", start: 0.8, end: 1.2 },
      { text: "scrolling", start: 1.25, end: 1.7 },
      { text: "morning.", start: 1.72, end: 2.0 },
      { text: "Here", start: 3.2, end: 3.6 },
      { text: "it", start: 3.62, end: 3.8 },
      { text: "is.", start: 3.82, end: 4.2 },
    ],
    silences: [
      { start: 0.0, end: 0.8 },
      { start: 2.0, end: 3.2 },
      { start: 4.2, end: 6.0 },
    ],
  });

  const padRes = applyAutoCut(padTimeline, { removeFillers: true, removeRetakes: true });
  assertNonOverlappingAndClamped(padRes.timeline.segments, padTimeline.duration, "padding test");

  const keptPad = padRes.timeline.segments.filter((s) => s.enabled);
  const firstKept = keptPad[0];
  const secondKept = keptPad[1];

  assert.ok(firstKept, "Expected first kept segment");
  assert.ok(
    0.8 - firstKept.sourceStart >= 0.12 - 1e-6,
    `Expected >= 120ms start padding before 0.8s, got ${firstKept.sourceStart}`
  );
  assert.ok(
    firstKept.sourceEnd - 2.0 >= 0.2 - 1e-6,
    `Expected >= 200ms tail padding after 2.0s, got ${firstKept.sourceEnd}`
  );
  assert.ok(secondKept, "Expected second kept segment");
  assert.ok(
    3.2 - secondKept.sourceStart >= 0.12 - 1e-6,
    `Expected >= 120ms lead-in before 3.2s, got ${secondKept.sourceStart}`
  );
  assert.ok(
    secondKept.sourceEnd - 4.2 >= 0.2 - 1e-6,
    `Expected >= 200ms tail padding after 4.2s, got ${secondKept.sourceEnd}`
  );
  console.log("PASS 1: Asymmetric padding (-120ms start / +200ms end) & non-overlapping clamping");

  // 2. Repeated retake: earlier take removed, last clean take kept
  const retakeTimeline = makeTimeline({
    duration: 8.0,
    words: [
      { text: "I", start: 0.5, end: 0.7 },
      { text: "tried", start: 0.72, end: 1.0 },
      { text: "this", start: 1.02, end: 1.3 },
      { text: "serum", start: 1.32, end: 1.8 },
      { text: "wait", start: 1.9, end: 2.2 },
      { text: "I", start: 2.8, end: 3.0 },
      { text: "tried", start: 3.02, end: 3.3 },
      { text: "this", start: 3.32, end: 3.6 },
      { text: "serum", start: 3.62, end: 4.1 },
      { text: "for", start: 4.12, end: 4.35 },
      { text: "thirty", start: 4.38, end: 4.8 },
      { text: "days.", start: 4.82, end: 5.3 },
    ],
    silences: [{ start: 2.2, end: 2.8 }],
  });

  const retakeRes = applyAutoCut(retakeTimeline, { cutMode: "tight" });
  assertNonOverlappingAndClamped(retakeRes.timeline.segments, retakeTimeline.duration, "retake test");
  assert.ok(retakeRes.retakesCut >= 1, "Expected at least 1 retake cut");
  const firstTakeWords = retakeRes.timeline.words.slice(0, 5);
  const lastTakeWords = retakeRes.timeline.words.slice(5);
  assert.ok(
    firstTakeWords.every((w) => w.isRetake && w.deleted),
    "Expected all words in first take to be flagged as retake and deleted"
  );
  assert.ok(
    lastTakeWords.every((w) => !w.deleted),
    "Expected last clean take words to be preserved"
  );
  console.log("PASS 2: Repeated retake removed and last clean take preserved");

  // 3. Overly aggressive removal (> 75% of spoken words) triggers warning
  const aggressiveTimeline = makeTimeline({
    duration: 10.0,
    words: [
      { text: "um", start: 0.2, end: 0.6 },
      { text: "uh", start: 0.7, end: 1.1 },
      { text: "like", start: 1.2, end: 1.6 },
      { text: "basically", start: 1.7, end: 2.2 },
      { text: "actually", start: 2.3, end: 2.8 },
      { text: "literally", start: 2.9, end: 3.4 },
      { text: "umm", start: 3.5, end: 3.9 },
      { text: "hmm", start: 4.0, end: 4.4 },
      { text: "Great", start: 5.0, end: 5.4 },
      { text: "product.", start: 5.45, end: 6.0 },
    ],
  });

  const aggressiveRes = applyAutoCut(aggressiveTimeline, { cutMode: "tight" });
  assert.equal(aggressiveRes.removedWordPercent, 80, "Expected 80% words removed");
  assert.ok(
    aggressiveRes.warning && aggressiveRes.warning.includes("80%"),
    `Expected >75% removal warning, got: ${aggressiveRes.warning}`
  );

  // Also test via runAgentCommand prompt with an overly aggressive edit
  const agentRes = await runAgentCommand(aggressiveTimeline, {
    type: "prompt",
    prompt: "tight ultra cut all fillers and retakes",
  });
  assert.ok(
    agentRes.warning && agentRes.removedWordPercent > 75,
    `Expected runAgentCommand to surface >75% warning, got warning=${agentRes.warning}, pct=${agentRes.removedWordPercent}`
  );
  assert.ok(
    agentRes.replyText.includes("Warning:"),
    "Expected replyText to include safety warning"
  );
  console.log("PASS 3: >75% spoken word removal safety guard triggered (applyAutoCut & runAgentCommand)");

  // 4. CutMode aggressiveness modes: conservative / balanced / tight
  assert.deepEqual(
    {
      s: getCutModeSettings("conservative").silenceThresholdSec,
      f: getCutModeSettings("conservative").removeFillers,
      r: getCutModeSettings("conservative").removeRetakes,
    },
    { s: 0.8, f: false, r: false }
  );
  assert.deepEqual(
    {
      s: getCutModeSettings("balanced").silenceThresholdSec,
      f: getCutModeSettings("balanced").removeFillers,
      r: getCutModeSettings("balanced").removeRetakes,
    },
    { s: 0.45, f: true, r: false }
  );
  assert.deepEqual(
    {
      s: getCutModeSettings("tight").silenceThresholdSec,
      f: getCutModeSettings("tight").removeFillers,
      r: getCutModeSettings("tight").removeRetakes,
    },
    { s: 0.3, f: true, r: true }
  );

  const messyTimeline = makeTimeline({
    duration: 12.0,
    words: [
      { text: "Hello", start: 0.2, end: 0.6 },
      { text: "um", start: 0.65, end: 0.95 },
      { text: "there", start: 1.55, end: 1.95 },
      { text: "check", start: 2.95, end: 3.3 },
      { text: "this", start: 3.35, end: 3.65 },
      { text: "out", start: 3.7, end: 4.0 },
      { text: "check", start: 4.5, end: 4.85 },
      { text: "this", start: 4.9, end: 5.2 },
      { text: "out", start: 5.25, end: 5.55 },
      { text: "today", start: 5.6, end: 6.1 },
    ],
    silences: [
      { start: 0.95, end: 1.55 }, // 0.6s pause (ignored by conservative, cut by balanced & tight)
      { start: 1.95, end: 2.95 }, // 1.0s pause (cut by all 3 modes)
    ],
  });

  const consDs = applyDeadSpaceRemoval(messyTimeline, getCutModeSettings("conservative"));
  const consAc = applyAutoCut(consDs.timeline, getCutModeSettings("conservative"));
  assert.equal(consDs.cutCount, 1, "Conservative should only cut the 1.0s pause");
  assert.equal(consAc.fillersCut, 0, "Conservative should keep fillers");
  assert.equal(consAc.retakesCut, 0, "Conservative should keep retakes");

  const balDs = applyDeadSpaceRemoval(messyTimeline, getCutModeSettings("balanced"));
  const balAc = applyAutoCut(balDs.timeline, getCutModeSettings("balanced"));
  assert.equal(balDs.cutCount, 2, "Balanced should cut both 0.6s and 1.0s pauses");
  assert.equal(balAc.fillersCut, 1, "Balanced should cut filler 'um'");
  assert.equal(balAc.retakesCut, 0, "Balanced should keep retakes");

  const tightDs = applyDeadSpaceRemoval(messyTimeline, getCutModeSettings("tight"));
  const tightAc = applyAutoCut(tightDs.timeline, getCutModeSettings("tight"));
  assert.equal(tightDs.cutCount, 2, "Tight should cut both pauses");
  assert.equal(tightAc.fillersCut, 1, "Tight should cut filler 'um'");
  assert.equal(tightAc.retakesCut, 1, "Tight should cut retake phrase");
  assertNonOverlappingAndClamped(tightAc.timeline.segments, messyTimeline.duration, "tight mode");

  console.log("PASS 4: CutMode presets (conservative / balanced / tight) behave as specified");

  // 5. Silent B-roll protection (preserveBRoll: true vs false)
  const bRollTimeline = {
    ...makeTimeline({
      duration: 9.0,
      words: [
        { text: "Watch", start: 0.4, end: 0.9 },
        { text: "this", start: 0.95, end: 1.3 },
        { text: "pour.", start: 1.35, end: 2.0 },
        { text: "So", start: 4.5, end: 4.9 },
        { text: "smooth!", start: 4.95, end: 5.6 },
      ],
      silences: [
        { start: 2.0, end: 4.5 }, // 2.5s silent B-roll shot
      ],
      autoCut: {
        silenceThresholdSec: 0.35,
        silencePaddingMs: 110,
        preserveBRoll: true,
        noiseDb: -32,
        removeFillers: true,
        removeRetakes: true,
      },
    }),
    bRollRanges: [{ start: 2.2, end: 4.3, reason: "scene_change" }],
  };

  const bRollKept = applyDeadSpaceRemoval(bRollTimeline, { preserveBRoll: true });
  assertNonOverlappingAndClamped(bRollKept.timeline.segments, bRollTimeline.duration, "broll keep");
  assert.equal(bRollKept.cutCount, 0, "Silent B-roll gap should NOT be cut when preserveBRoll=true");
  assert.equal(bRollKept.keptBRollCount, 1, "Expected keptBRollCount=1 when preserveBRoll=true");
  assert.ok(
    bRollKept.timeline.segments.some(
      (s) => s.enabled && s.label === "B-roll preserved" && s.sourceStart <= 2.0 && s.sourceEnd >= 4.5
    ),
    "Expected preserved B-roll segment covering [2.0, 4.5]"
  );

  const bRollAutoKeep = applyAutoCut(bRollTimeline, { preserveBRoll: true });
  assert.equal(bRollAutoKeep.keptBRollCount, 1, "applyAutoCut should forward keptBRollCount=1");
  assert.ok(
    bRollAutoKeep.timeline.segments.every((s) => s.enabled),
    "All segments including silent B-roll should remain enabled when preserveBRoll=true"
  );

  const bRollAgentKeep = await runAgentCommand(bRollTimeline, {
    type: "dead_space",
    autoCutSettings: { preserveBRoll: true },
  });
  assert.ok(
    bRollAgentKeep.replyText.includes("Kept 1 silent B-roll segment"),
    `Expected agent reply to mention kept B-roll, got: ${bRollAgentKeep.replyText}`
  );

  const bRollCut = applyDeadSpaceRemoval(bRollTimeline, { preserveBRoll: false });
  assertNonOverlappingAndClamped(bRollCut.timeline.segments, bRollTimeline.duration, "broll cut");
  assert.equal(bRollCut.cutCount, 1, "Silent gap should be cut normally when preserveBRoll=false");
  assert.equal(bRollCut.keptBRollCount, 0, "Expected keptBRollCount=0 when preserveBRoll=false");
  const cutSeg = bRollCut.timeline.segments.find((s) => !s.enabled && s.reason === "silence");
  assert.ok(cutSeg, "Expected a disabled silence segment when preserveBRoll=false");
  assert.ok(
    cutSeg.sourceStart - 2.0 >= 0.2 - 1e-6 && 4.5 - cutSeg.sourceEnd >= 0.12 - 1e-6,
    `Expected asymmetric padding on trimmed gap [${cutSeg.sourceStart}, ${cutSeg.sourceEnd}]`
  );

  console.log("PASS 5: Silent B-roll gap preserved when preserveBRoll=true and trimmed when false");

  // 6. OpenTimelineIO (.otio) export verification
  const otioMockProject = {
    id: "proj_otio_test",
    title: "Product Pour Demo",
    originalFilename: "product-pour.mp4",
    originalUrl: "/api/media/uploads/product-pour.mp4",
    originalPath: "/app/data/media/uploads/product-pour.mp4",
    timeline: {
      ...bRollKept.timeline,
      fps: 30,
      segments: [
        { id: "s1", sourceStart: 0.0, sourceEnd: 2.0, enabled: true, reason: "speech" },
        { id: "s2", sourceStart: 2.0, sourceEnd: 4.5, enabled: true, reason: "speech", label: "B-roll preserved" },
        { id: "s3", sourceStart: 4.5, sourceEnd: 6.0, enabled: false, reason: "silence", label: "Silence 1.5s" },
        { id: "s4", sourceStart: 6.0, sourceEnd: 8.5, enabled: true, reason: "speech" },
      ],
    },
  };

  const otio = buildOtioTimeline(otioMockProject);
  assert.equal(otio.OTIO_SCHEMA, "Timeline.1", "Expected Timeline.1 schema");
  assert.equal(otio.tracks.OTIO_SCHEMA, "Stack.1", "Expected Stack.1 tracks container");
  assert.equal(otio.tracks.children.length, 1, "Expected 1 primary Video track");

  const videoTrack = otio.tracks.children[0];
  assert.equal(videoTrack.OTIO_SCHEMA, "Track.1", "Expected Track.1 schema");
  assert.equal(videoTrack.kind, "Video", "Expected primary track kind=Video");
  assert.equal(videoTrack.children.length, 3, "Expected only the 3 enabled segments as OTIO clips");

  for (const clip of videoTrack.children) {
    assert.equal(clip.OTIO_SCHEMA, "Clip.2", "Expected Clip.2 schema");
    assert.equal(clip.source_range.OTIO_SCHEMA, "TimeRange.1", "Expected TimeRange.1 source_range");
    assert.equal(clip.source_range.start_time.OTIO_SCHEMA, "RationalTime.1");
    assert.equal(clip.source_range.duration.OTIO_SCHEMA, "RationalTime.1");
    assert.equal(clip.source_range.start_time.rate, 30);
    assert.equal(clip.source_range.duration.rate, 30);
    assert.ok(clip.source_range.duration.value > 0, "Expected strictly positive RationalTime duration");
    assert.equal(
      clip.media_references.DEFAULT_MEDIA.OTIO_SCHEMA,
      "ExternalReference.1",
      "Expected ExternalReference.1 media reference"
    );
    assert.equal(
      clip.media_references.DEFAULT_MEDIA.target_url,
      "/api/media/uploads/product-pour.mp4"
    );
  }

  assert.ok(
    videoTrack.children.some((c) => c.name === "B-roll preserved" && c.source_range.duration.value === 75),
    "Expected 'B-roll preserved' clip (2.5s @ 30fps = 75 frames) to be retained on video track"
  );
  assert.equal(
    otio.metadata.cutiva.excludedSegmentsCount,
    1,
    "Expected 1 disabled segment excluded from video track"
  );

  console.log("PASS 6: OpenTimelineIO Timeline.1 export valid, excludes disabled cuts, keeps B-roll");

  // 7. 100% silent B-roll clip (no hard scene cuts, no transcript) must NEVER be wiped out
  const fullySilentClip = makeTimeline({
    duration: 4.459,
    words: [],
    silences: [{ start: 0, end: 4.481 }],
    autoCut: {
      silenceThresholdSec: 0.35,
      silencePaddingMs: 95,
      preserveBRoll: true,
      noiseDb: -32,
      removeFillers: true,
      removeRetakes: true,
    },
  });
  const silentRes = applyDeadSpaceRemoval(fullySilentClip);
  const silentEnabled = silentRes.timeline.segments.filter((s) => s.enabled);
  assert.ok(silentEnabled.length === 1, "Expected 100% silent clip to keep 1 enabled segment");
  assert.equal(silentEnabled[0].sourceStart, 0);
  assert.equal(silentEnabled[0].sourceEnd, 4.459);
  assert.equal(silentEnabled[0].label, "B-roll preserved");
  assert.equal(silentRes.cutCount, 0, "Expected 0 cuts on a fully silent B-roll clip");
  assert.equal(silentRes.keptBRollCount, 1, "Expected keptBRollCount=1 on fully silent clip");

  console.log("PASS 7: 100% silent B-roll clip preserved intact (never returns 0 enabled segments)");
  console.log("ALL CUT PLANNER TESTS PASSED!");
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
