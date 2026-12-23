import { createTransport } from 'nodemailer';
import { z } from 'zod';

export function authConfig() {
  const secret = z.string().regex(/^[0-9a-f]{64}$/);
  const config = z
    .object({
      APP_ORIGIN: z
        .url({ protocol: /^https?$/ })
        .refine((value) => new URL(value).origin === value),
      ACCESS_SECRET: secret,
      REFRESH_SECRET: secret,
      CODE_SECRET: secret,
      SMTP_HOST: z.string().min(1),
      SMTP_PORT: z.coerce.number().int().positive(),
      SMTP_FROM: z.email(),
      SMTP_USER: z.string().optional(),
      SMTP_PASSWORD: z.string().optional(),
    })
    .parse(process.env);
  if (
    new Set([config.ACCESS_SECRET, config.REFRESH_SECRET, config.CODE_SECRET])
      .size !== 3
  )
    throw Error('Use distinct auth secrets');
  const production = process.env.NODE_ENV === 'production';
  if (production && !config.APP_ORIGIN.startsWith('https://'))
    throw Error('HTTPS required');
  const smtp = createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_PORT === 465,
    requireTLS: production && config.SMTP_PORT !== 465,
    auth: config.SMTP_USER
      ? { user: config.SMTP_USER, pass: config.SMTP_PASSWORD }
      : undefined,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
  });
  return {
    origin: config.APP_ORIGIN,
    access: Buffer.from(config.ACCESS_SECRET, 'hex'),
    refresh: Buffer.from(config.REFRESH_SECRET, 'hex'),
    code: Buffer.from(config.CODE_SECRET, 'hex'),
    async send(email: string, code: string, recovery = false) {
      await smtp.sendMail({
        from: config.SMTP_FROM,
        to: email,
        subject: recovery
          ? 'Восстановление пароля Predictify'
          : 'Регистрация в Predictify',
        text:
          'Код подтверждения: ' +
          code +
          '. Срок действия — 10 минут. Никому не сообщайте код.',
      });
    },
  };
}
export type AuthConfig = ReturnType<typeof authConfig>;
