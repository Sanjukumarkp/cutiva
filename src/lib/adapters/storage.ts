import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createReadStream } from "fs";
import fs from "fs/promises";
import path from "path";
import type { Readable } from "stream";

export interface R2Config {
  bucket: string;
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl?: string;
}

export function getR2Config(): R2Config | null {
  const bucket = process.env.R2_BUCKET_NAME?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const explicitEndpoint = process.env.R2_ENDPOINT?.trim();
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const endpoint =
    explicitEndpoint ||
    (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : "");

  if (!bucket || !accessKeyId || !secretAccessKey || !endpoint) {
    return null;
  }

  return {
    bucket,
    endpoint: endpoint.replace(/\/+$/, ""),
    accessKeyId,
    secretAccessKey,
    publicBaseUrl: process.env.R2_PUBLIC_URL?.trim().replace(/\/+$/, "") || undefined,
  };
}

export function isR2Configured(): boolean {
  return getR2Config() !== null;
}

let cachedClient: S3Client | null = null;
let cachedEndpoint = "";

function getR2Client(cfg: R2Config): S3Client {
  if (!cachedClient || cachedEndpoint !== cfg.endpoint) {
    cachedClient = new S3Client({
      region: "auto",
      endpoint: cfg.endpoint,
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
    });
    cachedEndpoint = cfg.endpoint;
  }
  return cachedClient;
}

export function buildMediaObjectKey(folder: string, filename: string): string {
  const cleanFolder = folder.replace(/^\/+|\/+$/g, "");
  const cleanFile = path.basename(filename);
  return `${cleanFolder}/${cleanFile}`;
}

export async function uploadFileToR2(opts: {
  key: string;
  localPath: string;
  contentType: string;
}): Promise<{ url: string; key: string } | null> {
  const cfg = getR2Config();
  if (!cfg) return null;

  const client = getR2Client(cfg);
  const body = createReadStream(opts.localPath);
  await client.send(
    new PutObjectCommand({
      Bucket: cfg.bucket,
      Key: opts.key,
      Body: body,
      ContentType: opts.contentType,
    })
  );

  const url = cfg.publicBaseUrl
    ? `${cfg.publicBaseUrl}/${opts.key}`
    : await getSignedUrl(
        client,
        new GetObjectCommand({ Bucket: cfg.bucket, Key: opts.key }),
        { expiresIn: 3600 }
      );

  return { url, key: opts.key };
}

export async function createR2PresignedUploadUrl(opts: {
  key: string;
  contentType: string;
  expiresInSec?: number;
}): Promise<{ uploadUrl: string; key: string } | null> {
  const cfg = getR2Config();
  if (!cfg) return null;

  const client = getR2Client(cfg);
  const uploadUrl = await getSignedUrl(
    client,
    new PutObjectCommand({
      Bucket: cfg.bucket,
      Key: opts.key,
      ContentType: opts.contentType,
    }),
    { expiresIn: opts.expiresInSec ?? 900 }
  );
  return { uploadUrl, key: opts.key };
}

export async function getR2SignedReadUrl(
  key: string,
  expiresInSec = 3600
): Promise<string | null> {
  const cfg = getR2Config();
  if (!cfg) return null;
  if (cfg.publicBaseUrl) {
    return `${cfg.publicBaseUrl}/${key}`;
  }
  const client = getR2Client(cfg);
  return getSignedUrl(
    client,
    new GetObjectCommand({ Bucket: cfg.bucket, Key: key }),
    { expiresIn: expiresInSec }
  );
}

export async function downloadR2ToLocalFile(
  key: string,
  destPath: string
): Promise<boolean> {
  const cfg = getR2Config();
  if (!cfg) return false;
  const client = getR2Client(cfg);
  const res = await client.send(
    new GetObjectCommand({ Bucket: cfg.bucket, Key: key })
  );
  if (!res.Body) return false;
  await fs.mkdir(path.dirname(destPath), { recursive: true });
  const readable = res.Body as Readable;
  const chunks: Buffer[] = [];
  for await (const chunk of readable) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  await fs.writeFile(destPath, Buffer.concat(chunks));
  return true;
}

export async function deleteR2Object(key: string): Promise<boolean> {
  const cfg = getR2Config();
  if (!cfg) return false;
  const client = getR2Client(cfg);
  await client.send(
    new DeleteObjectCommand({ Bucket: cfg.bucket, Key: key })
  );
  return true;
}
