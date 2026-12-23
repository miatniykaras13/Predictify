import { client } from './storage.js';
import { prisma } from './db/prisma.js';
import { HttpError } from './http/errors.js';

const bucket = process.env.MINIO_EVENTS_BUCKET || 'predictify-events';

export async function readImage(key: string) {
  try {
    return await client().getObject(bucket, key);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'NoSuchKey')
      throw new HttpError(404, 'NOT_FOUND', 'Изображение не найдено.');
    throw new HttpError(503, 'SERVICE_UNAVAILABLE', 'Хранилище недоступно.');
  }
}

export async function discardImage(key: string) {
  if (
    !(await prisma.event.findFirst({
      where: { imageKey: key },
      select: { id: true },
    }))
  )
    await client().removeObject(bucket, key);
}
