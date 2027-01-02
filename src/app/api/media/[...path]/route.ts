import { createReadStream } from "fs";
import fs from "fs/promises";
import path from "path";
import { Readable } from "stream";
import { NextRequest, NextResponse } from "next/server";
import { getR2SignedReadUrl, isR2Configured } from "@/lib/adapters/storage";
import { MEDIA_DIR } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIME_MAP: Record<string, string> = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".m4v": "video/mp4",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".wav": "audio/wav",
  ".srt": "text/plain; charset=utf-8",
  ".zip": "application/zip",
};

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  const { path: segments } = await context.params;
  const rel = segments.join("/");
  const resolved = path.resolve(MEDIA_DIR, rel);
  if (!resolved.startsWith(MEDIA_DIR + path.sep)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let stat;
  try {
    stat = await fs.stat(resolved);
    if (!stat.isFile()) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
  } catch {
    if (isR2Configured()) {
      try {
        const signedUrl = await getR2SignedReadUrl(rel, 3600);
        if (signedUrl) {
          return NextResponse.redirect(signedUrl, { status: 307 });
        }
      } catch (err) {
        console.warn("R2 signed URL redirect failed:", err);
      }
    }
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const ext = path.extname(resolved).toLowerCase();
  const contentType = MIME_MAP[ext] ?? "application/octet-stream";
  const fileSize = stat.size;
  const range = req.headers.get("range");
  const isDownload = req.nextUrl.searchParams.get("download") === "1";

  // Proxies and thumbnails are written once per project, so let the browser reuse
  // them when seeking. Skip files that may still be being written.
  const settled = Date.now() - stat.mtimeMs > 30_000;
  const reusable = /^(proxies|thumbs)\//.test(path.relative(MEDIA_DIR, resolved));

  const baseHeaders: Record<string, string> = {
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": settled && reusable ? "private, max-age=86400" : "no-store",
  };
  if (isDownload) {
    baseHeaders["Content-Disposition"] = `attachment; filename="${path.basename(resolved)}"`;
  }

  if (range) {
    const match = range.match(/bytes=(\d*)-(\d*)/);
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(fileSize - 1, Number(match[2])) : fileSize - 1;
      if (start >= fileSize || start > end) {
        return new NextResponse(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${fileSize}` },
        });
      }
      const chunkSize = end - start + 1;
      const nodeStream = createReadStream(resolved, { start, end });
      const webStream = Readable.toWeb(nodeStream) as ReadableStream;
      return new NextResponse(webStream, {
        status: 206,
        headers: {
          ...baseHeaders,
          "Content-Range": `bytes ${start}-${end}/${fileSize}`,
          "Content-Length": String(chunkSize),
        },
      });
    }
  }

  const nodeStream = createReadStream(resolved);
  const webStream = Readable.toWeb(nodeStream) as ReadableStream;
  return new NextResponse(webStream, {
    status: 200,
    headers: {
      ...baseHeaders,
      "Content-Length": String(fileSize),
    },
  });
}
