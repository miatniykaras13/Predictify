import { ApiError } from '../../../shared/api/apiRequest';

function detailsOf(error: ApiError): { error?: string; message?: string } {
  const details = error.details;
  if (typeof details !== 'object' || details === null) return {};
  return details as { error?: string; message?: string };
}

export function describeAmendmentError(error: unknown): string {
  if (error instanceof ApiError) {
    const details = detailsOf(error);
    if (error.status === 401) {
      return 'Войдите в аккаунт модератора или администратора.';
    }
    if (error.status === 403) {
      return 'Недостаточно прав. Уточнять события могут их авторы и администраторы.';
    }
    if (error.status === 404) {
      return 'Событие не найдено или недоступно.';
    }
    if (details.error === 'PROTECTED_FIELD') {
      return 'После публикации можно менять только вопрос, уточнение, ожидаемую дату и изображение.';
    }
    if (details.error === 'EVENT_NOT_PUBLISHED') {
      return 'Черновик редактируется в разделе «Черновики».';
    }
    if (details.error === 'EVENT_NOT_OPEN') {
      return 'Ожидаемую дату можно перенести только у открытого события.';
    }
    if (details.error === 'IMAGE_NOT_SET') {
      return 'У события нет изображения для удаления.';
    }
    if (details.error === 'INVALID_IMAGE_URL') {
      return 'Ссылка на изображение должна начинаться с http:// или https://.';
    }
    if (details.message) {
      return details.message;
    }
    if (error.kind === 'network') {
      return error.message;
    }
  }
  return 'Не удалось сохранить уточнение. Повторите попытку.';
}
