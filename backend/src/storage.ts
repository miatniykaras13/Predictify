import { Client } from 'minio';
import { HttpError } from './http/errors.js';
const unavailable = () =>
  new HttpError(503, 'SERVICE_UNAVAILABLE', 'Хранилище недоступно.');
export function client(endpoint = process.env.MINIO_ENDPOINT) {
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
