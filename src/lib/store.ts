import fs from "fs/promises";
import path from "path";
import { AppSettings, BatchJob, ProjectRecord } from "./types";

export const DATA_DIR = path.join(process.cwd(), "data");
export const MEDIA_DIR = path.join(DATA_DIR, "media");
export const UPLOADS_DIR = path.join(MEDIA_DIR, "uploads");
export const PROXIES_DIR = path.join(MEDIA_DIR, "proxies");
export const AUDIO_DIR = path.join(MEDIA_DIR, "audio");
export const THUMBS_DIR = path.join(MEDIA_DIR, "thumbs");
export const EXPORTS_DIR = path.join(MEDIA_DIR, "exports");
export const OVERLAYS_DIR = path.join(MEDIA_DIR, "overlays");

const PROJECTS_FILE = path.join(DATA_DIR, "projects.json");
const BATCHES_FILE = path.join(DATA_DIR, "batches.json");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");

let writeChain: Promise<void> = Promise.resolve();

function serializeWrite(fn: () => Promise<void>): Promise<void> {
  const next = writeChain.then(fn, fn);
  writeChain = next.catch(() => {});
  return next;
}

export async function ensureDataDirs(): Promise<void> {
  await Promise.all([
    fs.mkdir(DATA_DIR, { recursive: true }),
    fs.mkdir(UPLOADS_DIR, { recursive: true }),
    fs.mkdir(PROXIES_DIR, { recursive: true }),
    fs.mkdir(AUDIO_DIR, { recursive: true }),
    fs.mkdir(THUMBS_DIR, { recursive: true }),
    fs.mkdir(EXPORTS_DIR, { recursive: true }),
    fs.mkdir(OVERLAYS_DIR, { recursive: true }),
  ]);
}

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  await ensureDataDirs();
  const tmp = `${filePath}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), "utf8");
  await fs.rename(tmp, filePath);
}

export async function listProjects(): Promise<ProjectRecord[]> {
  await ensureDataDirs();
  const items = await readJsonFile<ProjectRecord[]>(PROJECTS_FILE, []);
  return items.sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

export async function getProject(id: string): Promise<ProjectRecord | null> {
  const items = await listProjects();
  return items.find((p) => p.id === id) ?? null;
}

export async function saveProject(project: ProjectRecord): Promise<ProjectRecord> {
  const updated: ProjectRecord = {
    ...project,
    updatedAt: new Date().toISOString(),
  };
  await serializeWrite(async () => {
    const items = await readJsonFile<ProjectRecord[]>(PROJECTS_FILE, []);
    const idx = items.findIndex((p) => p.id === updated.id);
    if (idx >= 0) {
      items[idx] = updated;
    } else {
      items.push(updated);
    }
    await writeJsonAtomic(PROJECTS_FILE, items);
  });
  return updated;
}

export async function updateProject(
  id: string,
  updater: (current: ProjectRecord) => ProjectRecord
): Promise<ProjectRecord | null> {
  let result: ProjectRecord | null = null;
  await serializeWrite(async () => {
    const items = await readJsonFile<ProjectRecord[]>(PROJECTS_FILE, []);
    const idx = items.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const next = {
      ...updater(items[idx]),
      updatedAt: new Date().toISOString(),
    };
    items[idx] = next;
    await writeJsonAtomic(PROJECTS_FILE, items);
    result = next;
  });
  return result;
}

export async function deleteProject(id: string): Promise<boolean> {
  let removed = false;
  let target: ProjectRecord | undefined;
  await serializeWrite(async () => {
    const items = await readJsonFile<ProjectRecord[]>(PROJECTS_FILE, []);
    target = items.find((p) => p.id === id);
    if (!target) return;
    removed = true;
    await writeJsonAtomic(
      PROJECTS_FILE,
      items.filter((p) => p.id !== id)
    );
  });
  if (target) {
    const filesToDelete = [
      target.originalPath,
      target.proxyPath,
      target.thumbnailPath,
      target.wavPath,
      path.join(THUMBS_DIR, `${target.id}_strip.jpg`),
      ...target.exports.map((e) => path.join(EXPORTS_DIR, e.filename)),
    ].filter(Boolean) as string[];
    for (const file of filesToDelete) {
      if (file.startsWith(MEDIA_DIR)) {
        await fs.unlink(file).catch(() => {});
      }
    }
  }
  return removed;
}

export async function listBatches(): Promise<BatchJob[]> {
  await ensureDataDirs();
  const items = await readJsonFile<BatchJob[]>(BATCHES_FILE, []);
  return items.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export async function getBatch(id: string): Promise<BatchJob | null> {
  const items = await listBatches();
  return items.find((b) => b.id === id) ?? null;
}

export async function saveBatch(batch: BatchJob): Promise<BatchJob> {
  const updated: BatchJob = {
    ...batch,
    updatedAt: new Date().toISOString(),
  };
  await serializeWrite(async () => {
    const items = await readJsonFile<BatchJob[]>(BATCHES_FILE, []);
    const idx = items.findIndex((b) => b.id === updated.id);
    if (idx >= 0) items[idx] = updated;
    else items.push(updated);
    await writeJsonAtomic(BATCHES_FILE, items);
  });
  return updated;
}

export async function updateBatch(
  id: string,
  updater: (current: BatchJob) => BatchJob
): Promise<BatchJob | null> {
  let result: BatchJob | null = null;
  await serializeWrite(async () => {
    const items = await readJsonFile<BatchJob[]>(BATCHES_FILE, []);
    const idx = items.findIndex((b) => b.id === id);
    if (idx < 0) return;
    const next = {
      ...updater(items[idx]),
      updatedAt: new Date().toISOString(),
    };
    items[idx] = next;
    await writeJsonAtomic(BATCHES_FILE, items);
    result = next;
  });
  return result;
}

export async function deleteBatch(id: string): Promise<boolean> {
  let removed = false;
  let target: BatchJob | undefined;
  await serializeWrite(async () => {
    const items = await readJsonFile<BatchJob[]>(BATCHES_FILE, []);
    target = items.find((b) => b.id === id);
    if (!target) return;
    removed = true;
    await writeJsonAtomic(
      BATCHES_FILE,
      items.filter((b) => b.id !== id)
    );
  });
  if (target) {
    const files = [target.mergedFilename, target.zipFilename]
      .filter(Boolean)
      .map((name) => path.join(EXPORTS_DIR, name as string));
    if (target.mergedSrtUrl) {
      files.push(path.join(EXPORTS_DIR, path.basename(target.mergedSrtUrl)));
    }
    for (const file of files) {
      if (file.startsWith(EXPORTS_DIR + path.sep)) {
        await fs.unlink(file).catch(() => {});
      }
    }
  }
  return removed;
}

export async function getSettings(): Promise<AppSettings> {
  await ensureDataDirs();
  return readJsonFile<AppSettings>(SETTINGS_FILE, {
    planTier: "pro",
    defaultBrandPresetId: "ugc_snappy",
  });
}

export async function saveSettings(
  patch: Partial<AppSettings>
): Promise<AppSettings> {
  let next: AppSettings = {
    planTier: "pro",
    defaultBrandPresetId: "ugc_snappy",
  };
  await serializeWrite(async () => {
    const current = await readJsonFile<AppSettings>(SETTINGS_FILE, next);
    next = { ...current, ...patch };
    await writeJsonAtomic(SETTINGS_FILE, next);
  });
  return next;
}

export function getAdapterStatus() {
  return {
    ffmpeg: true,
    stt: process.env.DEEPGRAM_API_KEY
      ? { active: `Deepgram ${(process.env.DEEPGRAM_MODEL || "nova-3").toUpperCase()}`, mode: "cloud" as const }
      : process.env.ASSEMBLYAI_API_KEY
        ? { active: "AssemblyAI", mode: "cloud" as const }
        : { active: "Local Silence + Script Align", mode: "local" as const },
    llm: process.env.GEMINI_API_KEY
      ? { active: `Gemini (${process.env.GEMINI_MODEL || "gemini-3.5-flash-lite"})`, mode: "cloud" as const }
      : process.env.OPENAI_API_KEY
        ? { active: "OpenAI API", mode: "cloud" as const }
        : { active: "Local UGC Rules Engine", mode: "local" as const },
    storage:
      process.env.R2_BUCKET_NAME &&
      process.env.R2_ACCESS_KEY_ID &&
      process.env.R2_SECRET_ACCESS_KEY &&
      (process.env.R2_ENDPOINT || process.env.R2_ACCOUNT_ID)
        ? { active: "Cloudflare R2", mode: "cloud" as const }
        : { active: "Local Disk (data/media)", mode: "local" as const },
    database: process.env.DATABASE_URL
      ? { active: "PostgreSQL", mode: "cloud" as const }
      : { active: "Local JSON (data/)", mode: "local" as const },
    queue: process.env.REDIS_URL
      ? { active: "Redis / BullMQ", mode: "cloud" as const }
      : { active: "In-Process Worker (Sequential)", mode: "local" as const },
    envStatus: {
      DEEPGRAM_API_KEY: Boolean(process.env.DEEPGRAM_API_KEY),
      ASSEMBLYAI_API_KEY: Boolean(process.env.ASSEMBLYAI_API_KEY),
      GEMINI_API_KEY: Boolean(process.env.GEMINI_API_KEY),
      OPENAI_API_KEY: Boolean(process.env.OPENAI_API_KEY),
      R2_BUCKET_NAME: Boolean(process.env.R2_BUCKET_NAME),
      R2_CONFIGURED: Boolean(
        process.env.R2_BUCKET_NAME &&
          process.env.R2_ACCESS_KEY_ID &&
          process.env.R2_SECRET_ACCESS_KEY &&
          (process.env.R2_ENDPOINT || process.env.R2_ACCOUNT_ID)
      ),
      DATABASE_URL: Boolean(process.env.DATABASE_URL),
      REDIS_URL: Boolean(process.env.REDIS_URL),
    },
  };
}
