import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { FastifyRequest } from 'fastify';
import { client } from './storage.js';
import { prisma } from './db/prisma.js';
import { HttpError } from './http/errors.js';

const MAX_IMAGE_BYTES = 5_000_000;
const prefix = 'events/';

const bucket = () => process.env.MINIO_EVENTS_BUCKET || 'predictify-events';
const unavailable = () =>
  new HttpError(503, 'SERVICE_UNAVAILABLE', 'Хранилище недоступно.');
const invalid = (message: string) =>
  new HttpError(400, 'VALIDATION_ERROR', message);

export async function readImage(key: string) {
  try {
    return await client().getObject(bucket(), key);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'NoSuchKey')
      throw new HttpError(404, 'NOT_FOUND', 'Изображение не найдено.');
    throw unavailable();
  }
}

export async function discardImage(key: string) {
  if (
    !(await prisma.event.findFirst({
      where: { imageKey: key },
      select: { id: true },
    }))
  )
    await client().removeObject(bucket(), key);
}

async function optimize(input: Buffer, mime: string) {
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
      .resize({
        width: 1600,
        height: 1600,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 85 })
      .toBuffer();
  } catch {
    throw invalid('Выберите корректное изображение JPEG, PNG или WebP.');
  }
}

export async function uploadImage(req: FastifyRequest) {
  if (!req.isMultipart()) throw invalid('Ожидается файл изображения.');
  let data: Buffer | undefined;
  for await (const part of req.parts({
    limits: { fileSize: MAX_IMAGE_BYTES + 1, parts: 2 },
  })) {
    if (data || part.type !== 'file' || part.fieldname !== 'file')
      throw invalid('Выберите один файл.');
    let input: Buffer;
    try {
      input = await part.toBuffer();
    } catch {
      throw invalid('Размер файла превышает 5 МБ.');
    }
    if (input.length > MAX_IMAGE_BYTES || part.file.truncated)
      throw invalid('Размер файла превышает 5 МБ.');
    data = await optimize(input, part.mimetype);
  }
  if (!data) throw invalid('Выберите файл.');
  const key = prefix + randomUUID() + '.webp';
  const storage = client();
  try {
    if (!(await storage.bucketExists(bucket()))) {
      try {
        await storage.makeBucket(bucket(), 'us-east-1');
      } catch {
        if (!(await storage.bucketExists(bucket()))) throw unavailable();
      }
    }
    await storage.putObject(bucket(), key, data, data.length, {
      'Content-Type': 'image/webp',
    });
    return key;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw unavailable();
  }
}

export async function removeImageObject(key: string) {
  if (!key.startsWith(prefix)) return;
  await client().removeObject(bucket(), key);
}
