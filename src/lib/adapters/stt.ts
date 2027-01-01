import fs from "fs/promises";
import { SilenceRange } from "../ffmpeg";
import { FILLER_WORDS } from "../presets";
import { WordToken } from "../types";

export interface TranscribeResult {
  provider: string;
  words: WordToken[];
  transcriptText: string;
}

function normalizeWord(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9']/g, "");
}

function invertSilencesToSpeech(
  duration: number,
  silences: SilenceRange[]
): Array<{ start: number; end: number }> {
  const sorted = [...silences]
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start);
  const speech: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  for (const s of sorted) {
    if (s.start - cursor > 0.12) {
      speech.push({
        start: Number(cursor.toFixed(3)),
        end: Number(s.start.toFixed(3)),
      });
    }
    cursor = Math.max(cursor, s.end);
  }
  if (duration - cursor > 0.12) {
    speech.push({
      start: Number(cursor.toFixed(3)),
      end: Number(duration.toFixed(3)),
    });
  }
  if (speech.length === 0 && duration > 0) {
    speech.push({ start: 0, end: Number(duration.toFixed(3)) });
  }
  return speech;
}

async function transcribeWithDeepgram(
  wavPath: string
): Promise<TranscribeResult | null> {
  const apiKey = process.env.DEEPGRAM_API_KEY;
  if (!apiKey) return null;

  const model = (process.env.DEEPGRAM_MODEL || "nova-3").trim();
  const language = (process.env.DEEPGRAM_LANGUAGE || "multi").trim();
  const params = new URLSearchParams({
    model,
    smart_format: "true",
    filler_words: "true",
    punctuate: "true",
  });
  if (language) {
    params.set("language", language);
  }

  const audio = await fs.readFile(wavPath);
  const res = await fetch(
    `https://api.deepgram.com/v1/listen?${params.toString()}`,
    {
      method: "POST",
      headers: {
        Authorization: `Token ${apiKey}`,
        "Content-Type": "audio/wav",
      },
      body: audio,
      signal: AbortSignal.timeout(45_000),
    }
  );
  if (!res.ok) {
    const snippet = await res.text().catch(() => "");
    throw new Error(`Deepgram API error: ${res.status}${snippet ? ` (${snippet.slice(0, 120)})` : ""}`);
  }
  const data = (await res.json()) as {
    results?: {
      channels?: Array<{
        alternatives?: Array<{
          transcript?: string;
          words?: Array<{
            word: string;
            punctuated_word?: string;
            start: number;
            end: number;
            confidence?: number;
          }>;
        }>;
      }>;
    };
  };
  const alt = data.results?.channels?.[0]?.alternatives?.[0];
  const rawWords = alt?.words ?? [];
  const words: WordToken[] = rawWords.map((w, i) => {
    const text = w.punctuated_word ?? w.word;
    const norm = normalizeWord(w.word);
    return {
      id: `w_${i}`,
      text,
      start: Number(w.start.toFixed(3)),
      end: Number(w.end.toFixed(3)),
      deleted: false,
      confidence: w.confidence ?? 0.95,
      isFiller: FILLER_WORDS.has(norm),
      isRetake: false,
    };
  });
  return {
    provider: `deepgram-${model}`,
    words,
    transcriptText: alt?.transcript ?? words.map((w) => w.text).join(" "),
  };
}

/**
 * Aligns a teleprompter script (or generated creator speech placeholders)
 * evenly across real FFmpeg-detected speech segments when no cloud STT key is set.
 */
function alignLocally(
  duration: number,
  silences: SilenceRange[],
  script: string
): TranscribeResult {
  const speechSpans = invertSilencesToSpeech(duration, silences);
  const cleanScript = script.trim();
  if (!cleanScript) {
    return {
      provider: "local-no-stt",
      words: [],
      transcriptText: "",
    };
  }
  const tokens = cleanScript.split(/\s+/).filter(Boolean);

  const totalSpeech =
    speechSpans.reduce((acc, s) => acc + (s.end - s.start), 0) || duration || 1;
  const words: WordToken[] = [];
  let tokenIdx = 0;

  speechSpans.forEach((span, spanIdx) => {
    const spanLen = span.end - span.start;
    const isLast = spanIdx === speechSpans.length - 1;
    const remainingTokens = tokens.length - tokenIdx;
    if (remainingTokens <= 0) return;

    const share = isLast
      ? remainingTokens
      : Math.max(
          1,
          Math.min(
            remainingTokens,
            Math.round((spanLen / totalSpeech) * tokens.length)
          )
        );
    const slice = tokens.slice(tokenIdx, tokenIdx + share);
    tokenIdx += share;

    const weights = slice.map((t) => Math.max(2, t.length));
    const totalW = weights.reduce((a, b) => a + b, 0);
    let cursor = span.start;
    slice.forEach((text, i) => {
      const wDur = (weights[i] / totalW) * spanLen;
      const start = Number(cursor.toFixed(3));
      const end = Number(Math.min(span.end, cursor + wDur).toFixed(3));
      const norm = normalizeWord(text);
      words.push({
        id: `w_${words.length}`,
        text,
        start,
        end: Math.max(start + 0.06, end),
        deleted: false,
        confidence: cleanScript ? 0.96 : 0.72,
        isFiller: FILLER_WORDS.has(norm),
        isRetake: false,
      });
      cursor += wDur;
    });
  });

  return {
    provider: cleanScript ? "local-script-align" : "local-silence-align",
    words,
    transcriptText: words.map((w) => w.text).join(" "),
  };
}

export async function transcribeMedia(opts: {
  wavPath: string;
  duration: number;
  silences: SilenceRange[];
  script?: string;
}): Promise<TranscribeResult> {
  if (process.env.DEEPGRAM_API_KEY) {
    try {
      const res = await transcribeWithDeepgram(opts.wavPath);
      if (res && res.words.length > 0) return res;
    } catch (err) {
      console.warn("Deepgram fallback triggered:", err);
    }
  }
  return alignLocally(opts.duration, opts.silences, opts.script ?? "");
}
