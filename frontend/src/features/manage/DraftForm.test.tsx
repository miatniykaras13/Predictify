import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DraftForm } from './DraftForm';

describe('DraftForm', () => {
  it.each([
    { dirty: true, pending: false, disabled: true },
    { dirty: false, pending: true, disabled: true },
    { dirty: false, pending: false, disabled: false },
  ])(
    'allows publication only when the editor is saved and idle (%j)',
    ({ dirty, pending, disabled }) => {
      const markup = renderToStaticMarkup(
        <DraftForm
          form={{
            categoryId: '1',
            question: 'Кто победит?',
            description: '',
            criteria: '',
            verificationSource: '',
            closesAt: '',
            expectedResultAt: '',
          }}
          activeCategories={[]}
          dirty={dirty}
          pending={pending}
          setForm={vi.fn()}
          onSave={vi.fn()}
          onPublish={vi.fn()}
          onRemove={vi.fn()}
        />,
      );

      const publishButton = markup.match(
        /<button[^>]*>Опубликовать<\/button>/,
      )?.[0];
      expect(publishButton).toBeDefined();
      expect(publishButton?.includes('disabled=""')).toBe(disabled);
    },
  );
});
