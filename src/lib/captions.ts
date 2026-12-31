import { CaptionStyleConfig, Segment, WordToken } from "./types";

export interface OutputWord extends WordToken {
  outputStart: number;
  outputEnd: number;
}

export interface CaptionChunk {
  id: string;
  start: number;
  end: number;
  words: OutputWord[];
}

export function mapWordsToOutputTimeline(
  words: WordToken[],
  segments: Segment[]
): OutputWord[] {
  const active = segments
    .filter((s) => s.enabled && s.sourceEnd > s.sourceStart)
    .sort((a, b) => a.sourceStart - b.sourceStart);

  const mapped: OutputWord[] = [];
  let cursor = 0;

  for (const seg of active) {
    const segLen = seg.sourceEnd - seg.sourceStart;
    for (const w of words) {
      if (w.deleted) continue;
      const mid = (w.start + w.end) / 2;
      if (mid >= seg.sourceStart && mid < seg.sourceEnd) {
        const clampedStart = Math.max(w.start, seg.sourceStart);
        const clampedEnd = Math.min(w.end, seg.sourceEnd);
        if (clampedEnd <= clampedStart) continue;
        mapped.push({
          ...w,
          outputStart: cursor + (clampedStart - seg.sourceStart),
          outputEnd: cursor + (clampedEnd - seg.sourceStart),
        });
      }
    }
    cursor += segLen;
  }

  return mapped.sort((a, b) => a.outputStart - b.outputStart);
}

export function groupWordsIntoChunks(
  words: OutputWord[],
  wordsPerLine: number
): CaptionChunk[] {
  const safePerLine = Math.max(1, Math.min(6, Math.round(wordsPerLine)));
  const chunks: CaptionChunk[] = [];
  let current: OutputWord[] = [];

  const flush = () => {
    if (current.length === 0) return;
    chunks.push({
      id: `chunk_${chunks.length}`,
      start: current[0].outputStart,
      end: current[current.length - 1].outputEnd,
      words: current,
    });
    current = [];
  };

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const prev = current[current.length - 1];
    if (prev && word.outputStart - prev.outputEnd > 0.65) {
      flush();
    }
    current.push(word);
    const endsSentence = /[.!?]$/.test(word.text.trim());
    if (current.length >= safePerLine || endsSentence) {
      flush();
    }
  }
  flush();
  return chunks;
}

function hexToAssColor(hex: string, alpha = 0): string {
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) {
    return `&H${alpha.toString(16).padStart(2, "0").toUpperCase()}FFFFFF`;
  }
  const r = clean.slice(0, 2).toUpperCase();
  const g = clean.slice(2, 4).toUpperCase();
  const b = clean.slice(4, 6).toUpperCase();
  const a = Math.max(0, Math.min(255, alpha))
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
  return `&H${a}${b}${g}${r}`;
}

function formatAssTime(sec: number): string {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const whole = Math.floor(rem);
  const cs = Math.floor((rem - whole) * 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function formatSrtTime(sec: number): string {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const whole = Math.floor(rem);
  const ms = Math.floor((rem - whole) * 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(whole).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

function escapeAssText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}");
}

export function generateAssSubtitles(
  words: WordToken[],
  segments: Segment[],
  style: CaptionStyleConfig,
  playResX: number,
  playResY: number
): string {
  const mapped = mapWordsToOutputTimeline(words, segments);
  const chunks = groupWordsIntoChunks(mapped, style.wordsPerLine);

  const scaleFactor = playResY / 1280;
  const scaledFontSize = Math.round(style.fontSize * scaleFactor * 1.15);
  const primaryColor = hexToAssColor(style.textColor, 0);
  const highlightAss = hexToAssColor(style.highlightColor, 0);
  const outlineAss = hexToAssColor(style.outlineColor, 0);
  const backAss = style.boxBackground
    ? hexToAssColor("#0C0D10", 52)
    : hexToAssColor("#000000", 140);

  const borderStyle = style.boxBackground ? 3 : 1;
  const outlineWidth = style.boxBackground
    ? Math.max(10, Math.round(14 * scaleFactor))
    : Math.max(3, Math.round(4.5 * scaleFactor));
  const shadow = style.boxBackground ? 0 : Math.max(2, Math.round(3 * scaleFactor));

  const posX = Math.round(playResX / 2);
  const posY = Math.round(playResY * style.positionY);
  const marginX = Math.round(playResX * 0.08);
  const bold = style.fontWeight >= 600 ? -1 : 0;

  const header = `[Script Info]
Title: Cutiva AI Captions
ScriptType: v4.00+
PlayResX: ${playResX}
PlayResY: ${playResY}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Inter,${scaledFontSize},${primaryColor},${highlightAss},${outlineAss},${backAss},${bold},0,0,0,100,100,0.5,0,${borderStyle},${outlineWidth},${shadow},5,${marginX},${marginX},0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const lines: string[] = [];
  for (const chunk of chunks) {
    for (let activeIdx = 0; activeIdx < chunk.words.length; activeIdx++) {
      const activeWord = chunk.words[activeIdx];
      const nextWord = chunk.words[activeIdx + 1];
      const start = activeWord.outputStart;
      const end = nextWord
        ? Math.max(activeWord.outputEnd, nextWord.outputStart)
        : chunk.end + 0.08;
      if (end <= start) continue;

      const rendered = chunk.words
        .map((w, idx) => {
          const display = escapeAssText(
            style.uppercase ? w.text.toUpperCase() : w.text
          );
          if (idx === activeIdx) {
            return `{\\1c${highlightAss}\\fscx108\\fscy108}${display}{\\1c${primaryColor}\\fscx100\\fscy100}`;
          }
          return display;
        })
        .join(" ");

      lines.push(
        `Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},Default,,0,0,0,,{\\an5\\pos(${posX},${posY})}${rendered}`
      );
    }
  }

  return `${header}${lines.join("\n")}\n`;
}

export function generateSrtSubtitles(
  words: WordToken[],
  segments: Segment[],
  wordsPerLine = 4
): string {
  const mapped = mapWordsToOutputTimeline(words, segments);
  const chunks = groupWordsIntoChunks(mapped, wordsPerLine);
  return chunks
    .map((chunk, i) => {
      const text = chunk.words.map((w) => w.text).join(" ");
      return `${i + 1}\n${formatSrtTime(chunk.start)} --> ${formatSrtTime(chunk.end)}\n${text}\n`;
    })
    .join("\n");
}
