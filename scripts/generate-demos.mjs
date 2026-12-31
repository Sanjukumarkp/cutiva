import { execFile } from "child_process";
import fs from "fs/promises";
import path from "path";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

const ROOT = process.cwd();
const ARTIFACT_DIR =
  "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/a726b7f7-a68b-497d-8d46-6d2a20357d53";

const DATA_DIR = path.join(ROOT, "data");
const UPLOADS_DIR = path.join(DATA_DIR, "media", "uploads");
const PROXIES_DIR = path.join(DATA_DIR, "media", "proxies");
const AUDIO_DIR = path.join(DATA_DIR, "media", "audio");
const THUMBS_DIR = path.join(DATA_DIR, "media", "thumbs");
const EXPORTS_DIR = path.join(DATA_DIR, "media", "exports");

const DEMOS = [
  {
    id: "demo_skincare_ugc",
    title: "Glow Serum — Honest 30-Day UGC Hook",
    imageFile: "ugc_creator_skincare_1798631894077.jpg",
    voice: "en-us+f3",
    speed: "152",
    script:
      "Stop scrolling if your skin feels dull every morning. I tried this amber glass vitamin C serum for thirty days straight. Um honestly wait let me restart that. I tried this amber glass vitamin C serum for thirty days and the glow is unreal. It absorbs in like five seconds with zero sticky feeling. Grab it with the link below before it sells out.",
    // Speech blocks with deliberate dead-space gaps so FFmpeg silencedetect finds real cuts!
    blocks: [
      { pauseBefore: 0.7, text: "Stop scrolling if your skin feels dull every morning." },
      { pauseBefore: 0.9, text: "I tried this amber glass vitamin C serum for thirty days straight." },
      { pauseBefore: 0.8, text: "Um honestly, wait let me restart that." },
      { pauseBefore: 1.0, text: "I tried this amber glass vitamin C serum for thirty days and the glow is unreal." },
      { pauseBefore: 0.85, text: "It absorbs in like five seconds with zero sticky feeling." },
      { pauseBefore: 0.95, text: "Grab it with the link below before it sells out." },
    ],
  },
  {
    id: "demo_earbuds_review",
    title: "Matte Earbuds — Desk Tech Affiliate Clip",
    imageFile: "ugc_creator_tech_1798631898104.jpg",
    voice: "en-us+m3",
    speed: "156",
    script:
      "I finally stopped overpaying for wireless earbuds. These matte black buds cut out basically all background noise at my desk. The battery lasts thirty six hours on a single charge. Check the cart link below for the creator discount code.",
    blocks: [
      { pauseBefore: 0.65, text: "I finally stopped overpaying for wireless earbuds." },
      { pauseBefore: 0.9, text: "These matte black buds cut out basically all background noise at my desk." },
      { pauseBefore: 0.95, text: "The battery lasts thirty six hours on a single charge." },
      { pauseBefore: 0.85, text: "Check the cart link below for the creator discount code." },
    ],
  },
  {
    id: "demo_coffee_tumbler",
    title: "Morning Tumbler — TikTok Shop Affiliate",
    imageFile: "ugc_creator_coffee_1798631915313.jpg",
    voice: "en-us+f4",
    speed: "150",
    script:
      "Wait, this ceramic travel tumbler literally saved my morning routine. My iced matcha stays cold for twelve hours straight with zero condensation. No weird metallic taste ever again. Tap the link in bio to snag your color before the restock ends.",
    blocks: [
      { pauseBefore: 0.75, text: "Wait, this ceramic travel tumbler literally saved my morning routine." },
      { pauseBefore: 1.0, text: "My iced matcha stays cold for twelve hours straight with zero condensation." },
      { pauseBefore: 0.8, text: "No weird metallic taste ever again." },
      { pauseBefore: 0.9, text: "Tap the link in bio to snag your color before the restock ends." },
    ],
  },
];

async function generateSpokenWavWithPauses(demo, outWav) {
  const tmpDir = path.join(DATA_DIR, "tmp_seed", demo.id);
  await fs.mkdir(tmpDir, { recursive: true });
  const listParts = [];

  for (let i = 0; i < demo.blocks.length; i++) {
    const b = demo.blocks[i];
    const silPath = path.join(tmpDir, `sil_${i}.wav`);
    const spkPath = path.join(tmpDir, `spk_${i}.wav`);

    await execFileAsync("ffmpeg", [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=22050:cl=mono",
      "-t",
      String(b.pauseBefore),
      silPath,
    ]);
    await execFileAsync("espeak-ng", [
      "-v",
      demo.voice,
      "-s",
      demo.speed,
      "-w",
      spkPath,
      b.text,
    ]);
    listParts.push(`file '${silPath}'`, `file '${spkPath}'`);
  }

  // Trailing pause
  const endSil = path.join(tmpDir, "sil_end.wav");
  await execFileAsync("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    "anullsrc=r=22050:cl=mono",
    "-t",
    "0.6",
    endSil,
  ]);
  listParts.push(`file '${endSil}'`);

  const listFile = path.join(tmpDir, "concat.txt");
  await fs.writeFile(listFile, listParts.join("\n"), "utf8");
  await execFileAsync("ffmpeg", [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    listFile,
    "-ar",
    "44100",
    "-ac",
    "2",
    outWav,
  ]);
  await fs.rm(tmpDir, { recursive: true, force: true });
}

async function computePeaks(wavPath, numBuckets = 180) {
  const buf = await fs.readFile(wavPath);
  const dataOffset = 44;
  const sampleCount = Math.floor((buf.length - dataOffset) / 2);
  const bucketSize = Math.max(1, Math.floor(sampleCount / numBuckets));
  const peaks = [];
  let maxPeak = 0.01;
  for (let i = 0; i < numBuckets; i++) {
    const start = dataOffset + i * bucketSize * 2;
    const end = Math.min(buf.length - 2, start + bucketSize * 2);
    let peak = 0;
    for (let off = start; off < end; off += 4) {
      const sample = Math.abs(buf.readInt16LE(off)) / 32768;
      if (sample > peak) peak = sample;
    }
    if (peak > maxPeak) maxPeak = peak;
    peaks.push(peak);
  }
  return peaks.map((p) => Number(Math.max(0.04, Math.min(1, p / maxPeak)).toFixed(3)));
}

async function run() {
  for (const dir of [DATA_DIR, UPLOADS_DIR, PROXIES_DIR, AUDIO_DIR, THUMBS_DIR, EXPORTS_DIR]) {
    await fs.mkdir(dir, { recursive: true });
  }

  const projects = [];
  for (const demo of DEMOS) {
    const srcImg = path.join(ARTIFACT_DIR, demo.imageFile);
    const fullWav = path.join(AUDIO_DIR, `${demo.id}_full.wav`);
    const wav16 = path.join(AUDIO_DIR, `${demo.id}.wav`);
    const uploadMp4 = path.join(UPLOADS_DIR, `${demo.id}.mp4`);
    const proxyMp4 = path.join(PROXIES_DIR, `${demo.id}_proxy.mp4`);
    const thumbJpg = path.join(THUMBS_DIR, `${demo.id}.jpg`);

    console.log(`Generating demo: ${demo.title}...`);
    await generateSpokenWavWithPauses(demo, fullWav);

    const { stdout: probeOut } = await execFileAsync("ffprobe", [
      "-v",
      "quiet",
      "-print_format",
      "json",
      "-show_format",
      fullWav,
    ]);
    const dur = Number(JSON.parse(probeOut).format.duration);

    // Build realistic talking-head Ken Burns subtle zoom video (1080x1920 vertical)
    const frames = Math.ceil(dur * 30);
    await execFileAsync("ffmpeg", [
      "-y",
      "-loop",
      "1",
      "-i",
      srcImg,
      "-i",
      fullWav,
      "-vf",
      `scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,zoompan=z='min(1.06,1+0.00018*on)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=30,format=yuv420p`,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "23",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-t",
      dur.toFixed(2),
      "-movflags",
      "+faststart",
      uploadMp4,
    ]);

    // Proxy 720x1280
    await execFileAsync("ffmpeg", [
      "-y",
      "-i",
      uploadMp4,
      "-vf",
      "scale=720:1280,fps=30,format=yuv420p",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "25",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      proxyMp4,
    ]);

    // 16kHz mono wav & thumbnail
    await execFileAsync("ffmpeg", [
      "-y",
      "-i",
      uploadMp4,
      "-vn",
      "-acodec",
      "pcm_s16le",
      "-ar",
      "16000",
      "-ac",
      "1",
      wav16,
    ]);
    await execFileAsync("ffmpeg", [
      "-y",
      "-i",
      srcImg,
      "-vf",
      "scale=540:-2",
      "-q:v",
      "3",
      thumbJpg,
    ]);
    await fs.unlink(fullWav).catch(() => {});

    // Real silencedetect
    const { stderr: silOut } = await execFileAsync("ffmpeg", [
      "-i",
      wav16,
      "-af",
      "silencedetect=noise=-32dB:d=0.28",
      "-f",
      "null",
      "-",
    ]);
    const silences = [];
    let sStart = null;
    for (const line of silOut.split("\n")) {
      const m1 = line.match(/silence_start:\s*([0-9.]+)/);
      if (m1) sStart = Number(m1[1]);
      const m2 = line.match(/silence_end:\s*([0-9.]+)/);
      if (m2 && sStart !== null) {
        silences.push({
          start: Number(sStart.toFixed(3)),
          end: Number(Number(m2[1]).toFixed(3)),
        });
        sStart = null;
      }
    }

    const peaks = await computePeaks(wav16, 180);

    // Align exact block words to speech spans
    const speechSpans = [];
    let cursor = 0;
    for (const s of silences) {
      if (s.start - cursor > 0.15) speechSpans.push({ start: cursor, end: s.start });
      cursor = s.end;
    }
    if (dur - cursor > 0.15) speechSpans.push({ start: cursor, end: dur });

    const fillerSet = new Set(["um", "uh", "like", "basically", "actually", "literally", "honestly"]);
    const words = [];
    demo.blocks.forEach((b, bi) => {
      const span = speechSpans[bi] ?? speechSpans[speechSpans.length - 1] ?? { start: 0, end: dur };
      const toks = b.text.split(/\s+/).filter(Boolean);
      const weights = toks.map((t) => Math.max(2, t.length));
      const tw = weights.reduce((a, c) => a + c, 0);
      let wc = span.start;
      const slen = span.end - span.start;
      toks.forEach((text, ti) => {
        const wd = (weights[ti] / tw) * slen;
        const norm = text.toLowerCase().replace(/[^a-z0-9']/g, "");
        words.push({
          id: `w_${words.length}`,
          text,
          start: Number(wc.toFixed(3)),
          end: Number(Math.min(span.end, wc + wd).toFixed(3)),
          deleted: false,
          confidence: 0.98,
          isFiller: fillerSet.has(norm),
          isRetake: false,
        });
        wc += wd;
      });
    });

    const now = new Date().toISOString();
    projects.push({
      id: demo.id,
      title: demo.title,
      createdAt: now,
      updatedAt: now,
      status: "ready",
      statusMessage: "Ready to edit",
      progress: 100,
      sourceType: "demo",
      originalFilename: `${demo.id}.mp4`,
      originalUrl: `/api/media/uploads/${demo.id}.mp4`,
      proxyUrl: `/api/media/proxies/${demo.id}_proxy.mp4`,
      thumbnailUrl: `/api/media/thumbs/${demo.id}.jpg`,
      originalPath: uploadMp4,
      proxyPath: proxyMp4,
      thumbnailPath: thumbJpg,
      wavPath: wav16,
      script: demo.script,
      sttProvider: "local-script-align",
      brandPresetId: demo.id === "demo_earbuds_review" ? "affiliate_cta" : "ugc_snappy",
      timeline: {
        duration: Number(dur.toFixed(3)),
        width: 1080,
        height: 1920,
        fps: 30,
        segments: [
          {
            id: "seg_full",
            sourceStart: 0,
            sourceEnd: Number(dur.toFixed(3)),
            enabled: true,
            reason: "speech",
          },
        ],
        words,
        silences,
        highlights: [
          {
            id: "hl_1",
            title: "Viral Hook Opener",
            start: Number((speechSpans[0]?.start ?? 0).toFixed(2)),
            end: Number(Math.min(dur, speechSpans[1]?.end ?? dur).toFixed(2)),
            duration: Number((Math.min(dur, speechSpans[1]?.end ?? dur) - (speechSpans[0]?.start ?? 0)).toFixed(1)),
            hookScore: 94,
            openingLine: demo.blocks[0].text,
            reason: "Scroll-stopping opening hook designed for the first 3 seconds",
            hasCta: false,
          },
          {
            id: "hl_2",
            title: "Strong Affiliate CTA",
            start: Number((speechSpans[speechSpans.length - 1]?.start ?? 0).toFixed(2)),
            end: Number(dur.toFixed(2)),
            duration: Number((dur - (speechSpans[speechSpans.length - 1]?.start ?? 0)).toFixed(1)),
            hookScore: 87,
            openingLine: demo.blocks[demo.blocks.length - 1].text,
            reason: "Clear conversion call-to-action ideal for TikTok Shop & Reels",
            hasCta: true,
          },
        ],
        captionStyle:
          demo.id === "demo_earbuds_review"
            ? {
                presetId: "affiliate_punch",
                enabled: true,
                wordsPerLine: 2,
                fontSize: 52,
                positionY: 0.72,
                uppercase: true,
                textColor: "#FFFFFF",
                highlightColor: "#FB7185",
                outlineColor: "#09090B",
                boxBackground: false,
                boxColor: "rgba(9, 9, 11, 0.75)",
                fontWeight: 900,
              }
            : demo.id === "demo_coffee_tumbler"
              ? {
                  presetId: "clean_pill",
                  enabled: true,
                  wordsPerLine: 4,
                  fontSize: 40,
                  positionY: 0.75,
                  uppercase: false,
                  textColor: "#F8FAFC",
                  highlightColor: "#34D399",
                  outlineColor: "#09090B",
                  boxBackground: true,
                  boxColor: "rgba(12, 13, 16, 0.84)",
                  fontWeight: 700,
                }
              : {
                  presetId: "ugc_bold_amber",
                  enabled: true,
                  wordsPerLine: 3,
                  fontSize: 46,
                  positionY: 0.72,
                  uppercase: true,
                  textColor: "#FFFFFF",
                  highlightColor: "#F59E0B",
                  outlineColor: "#09090B",
                  boxBackground: false,
                  boxColor: "rgba(9, 9, 11, 0.75)",
                  fontWeight: 800,
                },
        audio: {
          normalizeLufs: -14,
          crossfadeMs: 25,
          volume: 1,
          denoise: false,
        },
        autoCut: {
          silenceThresholdSec: 0.35,
          silencePaddingMs: 95,
          noiseDb: -32,
          removeFillers: true,
          removeRetakes: true,
        },
        exportConfig: {
          aspectRatio: "9:16",
          resolution: "1080p",
          watermark: false,
          burnCaptions: true,
        },
        waveformPeaks: peaks,
      },
      exports: [],
      agentLog: [
        {
          id: `log_${demo.id}`,
          timestamp: now,
          role: "agent",
          text: `Demo clip loaded (${dur.toFixed(1)}s raw with ${silences.length} detected pauses${demo.id === "demo_skincare_ugc" ? " + 1 retake phrase" : ""}). Click Auto-Cut or Dead-Space Removal to see instant trimming.`,
          summary: "Demo ready",
        },
      ],
    });
  }

  await fs.writeFile(
    path.join(DATA_DIR, "projects.json"),
    JSON.stringify(projects, null, 2),
    "utf8"
  );
  await fs.writeFile(
    path.join(DATA_DIR, "settings.json"),
    JSON.stringify({ planTier: "pro", defaultBrandPresetId: "ugc_snappy" }, null, 2),
    "utf8"
  );
  console.log("Successfully generated 3 real talking-head UGC demo videos!");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
