export type Category = {
  id: string;
  name: string;
  description: string | null;
  archived: boolean;
};

export function normalizeCategoryName(value: string): string {
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ');
}

export function categoryNameKey(value: string): string {
  return normalizeCategoryName(value).toLowerCase();
}
