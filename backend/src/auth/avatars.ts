import { Client } from 'minio';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Prisma } from '../../generated/prisma/client.js';
import { prisma } from '../db/prisma.js';
import { AuthError } from './db.js';

const bucket = process.env.MINIO_BUCKET || 'predictify-avatars';
const prefix = 'avatars/';
const unavailable = () =>
  new AuthError(503, 'SERVICE_UNAVAILABLE', 'Хранилище недоступно.');
function client(endpoint = process.env.MINIO_ENDPOINT) {
  const { MINIO_ACCESS_KEY: accessKey, MINIO_SECRET_KEY: secretKey } =
    process.env;
  if (!endpoint || !accessKey || !secretKey) throw unavailable();
  const u = new URL(endpoint);
  return new Client({
    endPoint: u.hostname,
    port: Number(u.port) || undefined,
    useSSL: u.protocol === 'https:',
    accessKey,
    secretKey,
    region: 'us-east-1',
  });
}
export async function avatarUrl(key: string | null) {
  if (!key) return null;
  return client(process.env.MINIO_PUBLIC_ENDPOINT).presignedGetObject(
    bucket,
    key,
    Number(process.env.MINIO_PRESIGNED_URL_TTL_SECONDS || 3600),
  );
}
export async function optimize(input: Buffer, mime: string) {
  try {
    const image = sharp(input, {
      limitInputPixels: 40000000,
      failOn: 'warning',
    });
    const { format } = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(format) || mime !== 'image/' + format)
      throw Error();
    return await image
      .rotate()
      .resize(512, 512, { fit: 'cover', position: 'centre' })
      .webp()
      .toBuffer();
  } catch {
    throw new AuthError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Выберите корректное изображение JPEG, PNG или WebP.',
    );
  }
}
export async function upload(req: FastifyRequest) {
  const large = () =>
    new AuthError(413, 'FILE_TOO_LARGE', 'Размер файла превышает 5 МБ.');
  if (!req.isMultipart())
    throw new AuthError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Ожидается файл.');
  let data: Buffer | undefined;
  for await (const part of req.parts({
    limits: { fileSize: 5000001, parts: 2 },
  })) {
    if (data || part.type !== 'file' || part.fieldname !== 'file')
      throw new AuthError(400, 'VALIDATION_ERROR', 'Выберите один файл.');
    let input;
    try {
      input = await part.toBuffer();
    } catch {
      throw large();
    }
    if (input.length > 5000000 || part.file.truncated) throw large();
    data = await optimize(input, part.mimetype);
  }
  if (!data) throw new AuthError(400, 'VALIDATION_ERROR', 'Выберите файл.');
  const key = prefix + randomUUID() + '.webp';
  try {
    const storage = client();
    if (!(await storage.bucketExists(bucket))) {
      try {
        await storage.makeBucket(bucket, 'us-east-1');
      } catch {
        if (!(await storage.bucketExists(bucket))) throw unavailable();
      }
    }
    await storage.putObject(bucket, key, data, data.length, {
      'Content-Type': 'image/webp',
    });
    return key;
  } catch {
    throw unavailable();
  }
}
// Serialize attachment and deletion of the same immutable object.
async function lock(db: Prisma.TransactionClient, key: string) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(7,hashtext(${key}))`;
}
export async function checkUpload(db: Prisma.TransactionClient, key: string) {
  await lock(db, key);
  try {
    await client().statObject(bucket, key);
  } catch {
    throw unavailable();
  }
}
export async function discard(key: string) {
  if (!key.startsWith(prefix)) return;
  await prisma.$transaction(async (db) => {
    await lock(db, key);
    if (
      !(await db.user.findFirst({
        where: { avatarKey: key },
        select: { id: true },
      }))
    )
      await client().removeObject(bucket, key);
  });
}
export async function sweep(now = Date.now()) {
  const storage = client();
  if (!(await storage.bucketExists(bucket))) return;
  const cutoff = now - 7200000;
  for await (const item of storage.listObjectsV2(bucket, prefix, true)) {
    if (item.name && item.lastModified?.getTime() < cutoff)
      await discard(item.name);
  }
}
export function schedule(app: FastifyInstance) {
  if (!process.env.MINIO_ENDPOINT) return;
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await sweep();
    } catch {
      app.log.warn('Avatar cleanup failed');
    } finally {
      busy = false;
    }
  }, 3600000);
  timer.unref();
  app.addHook('onClose', async () => {
    clearInterval(timer);
  });
}
