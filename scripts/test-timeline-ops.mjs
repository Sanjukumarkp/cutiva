import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cutiva-timeline-test-"));

const seg = (id, a, b, enabled = true) => ({
  id,
  sourceStart: a,
  sourceEnd: b,
  enabled,
  reason: enabled ? "speech" : "silence",
});
const word = (id, start, end, deleted = false) => ({ id, text: id, start, end, deleted });

function assertCovers(segments, from, to, label) {
  assert.equal(segments[0].sourceStart, from, `${label}: starts at ${from}`);
  assert.equal(segments.at(-1).sourceEnd, to, `${label}: ends at ${to}`);
  for (let i = 1; i < segments.length; i++) {
    assert.ok(
      Math.abs(segments[i].sourceStart - segments[i - 1].sourceEnd) < 1e-6,
      `${label}: no gap or overlap before segment ${i}`
    );
  }
}

try {
  execFileSync(
    path.join(process.cwd(), "node_modules/.bin/tsc"),
    [
      "src/lib/timelineOps.ts",
      "--module", "commonjs",
      "--moduleResolution", "node",
      "--target", "es2022",
      "--skipLibCheck",
      "--outDir", tmpDir,
    ],
    { stdio: "inherit" }
  );
  const { trimSegment, trimBounds, toggleSegmentAt, nextKeptTime } = require(
    path.join(tmpDir, "timelineOps.js")
  );

  const segs = [seg("a", 0, 4), seg("gap", 4, 5, false), seg("b", 5, 8), seg("c", 8, 10)];
  const words = [word("w1", 3, 3.4), word("w2", 3.6, 3.9), word("w3", 4.2, 4.6, true), word("w4", 8.2, 8.5)];

  let r = trimSegment(segs, words, "a", "end", 3.5);
  assertCovers(r.segments, 0, 10, "trim into cut");
  assert.equal(r.segments.length, 4, "the cut next door grows instead of adding another");
  assert.deepEqual(r.words.map((w) => w.deleted), [false, true, true, false]);
  console.log("PASS 1: Trimming a clip grows the cut beside it and drops its words");

  r = trimSegment(segs, words, "a", "end", 4.8);
  assertCovers(r.segments, 0, 10, "grow into cut");
  assert.equal(r.words[2].deleted, false);
  r = trimSegment(segs, words, "a", "end", 9);
  assert.equal(r.segments[0].sourceEnd, 5, "growing stops at the next kept clip");
  assert.equal(r.segments.length, 3, "a fully reclaimed cut disappears");
  assertCovers(r.segments, 0, 10, "swallow cut");
  console.log("PASS 2: Growing a clip restores words and never overwrites a kept clip");

  r = trimSegment(segs, words, "c", "start", 9);
  assertCovers(r.segments, 0, 10, "trim between kept clips");
  assert.equal(r.segments[2].sourceEnd, 8, "the kept neighbour is untouched");
  assert.equal(r.segments[3].enabled, false);
  assert.equal(r.words[3].deleted, true);
  assert.equal(trimBounds(segs, "c", "start").min, 8);
  r = trimSegment(segs, words, "c", "end", 0);
  assert.ok(r.segments.find((s) => s.id === "c").sourceEnd >= 8.1 - 1e-6);
  console.log("PASS 3: Trimming next to a kept clip makes a restorable cut, with a minimum length");

  r = toggleSegmentAt(segs, words, "gap");
  assert.equal(r.segments[1].enabled, true);
  assert.equal(r.words[2].deleted, false);
  console.log("PASS 4: Restoring a cut restores its words");

  assert.equal(nextKeptTime(segs, 2), null);
  assert.equal(nextKeptTime(segs, 4.1), 5);
  assert.equal(nextKeptTime(segs, 8), null);
  assert.equal(nextKeptTime([seg("a", 0, 4), seg("g", 4, 6, false)], 4.5), "end");
  assert.equal(nextKeptTime([seg("a", 0, 4), seg("b", 4.01, 6)], 4.001), null);
  console.log("PASS 5: Playback jumps over cuts and stops after the last kept clip");
  console.log("ALL TIMELINE TESTS PASSED!");
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
