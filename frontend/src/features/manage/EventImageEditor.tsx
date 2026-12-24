import { useEffect, useState } from 'react';
import { Button } from '../../shared/ui';
import { session } from '../auth/session';
import type { EventDetails } from '../catalog/api';
import { deleteImage, uploadImage } from './api';

type Props = {
  event: EventDetails;
  pending: boolean;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
};

export function EventImageEditor({ event, pending, run }: Props) {
  const [preview, setPreview] = useState<{ url?: string; error?: boolean }>({});
  const { id, imageUrl, updatedAt } = event;
  useEffect(() => {
    setPreview({});
    if (!imageUrl) return;
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    void session
      .request<Blob>(`/events/${id}/image`, {
        signal,
        responseType: 'blob',
        cache: 'no-store',
      })
      .then((blob) => {
        if (signal.aborted) return;
        url = URL.createObjectURL(blob);
        setPreview({ url });
      })
      .catch(() => {
        if (!signal.aborted) setPreview({ error: true });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, imageUrl, updatedAt]);

  return (
    <section className="editor-section">
      <h2>Изображение</h2>
      {preview.url ? (
        <img className="event-details__image" src={preview.url} alt="" />
      ) : (
        <p>
          {preview.error
            ? 'Не удалось загрузить изображение.'
            : event.imageUrl
              ? 'Загружаем изображение…'
              : 'Изображение не добавлено.'}
        </p>
      )}
      {event.status !== 'calculating' && (
        <div className="category-item__actions">
          <label className="field">
            <span>Загрузить JPEG, PNG или WebP (до 5 МБ)</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={pending}
              onChange={(changeEvent) => {
                const file = changeEvent.target.files?.[0];
                changeEvent.target.value = '';
                if (file) void run(() => uploadImage(event.id, file));
              }}
            />
          </label>
          {event.imageUrl && (
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() => void run(() => deleteImage(event.id))}
            >
              Удалить изображение
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
