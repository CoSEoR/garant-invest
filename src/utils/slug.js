const TRANSLITERATION = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'e',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'h',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'sch',
  ъ: '',
  ы: 'y',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
};

/**
 * Превращает произвольную строку (включая кириллицу) в slug.
 * Результат пригоден для URL и уникального поля services.slug / articles.slug.
 */
export function slugify(value, { maxLength = 160 } = {}) {
  if (typeof value !== 'string') {
    return '';
  }

  const transliterated = value
    .toLowerCase()
    .split('')
    .map((char) => TRANSLITERATION[char] ?? char)
    .join('');

  const slug = transliterated
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, maxLength)
    .replace(/-+$/g, '');

  return slug;
}

export function isValidSlug(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 160 &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
  );
}

/**
 * Подбирает свободный slug, добавляя суффикс -2, -3 и т.д.
 * existingSlugs — Set уже занятых значений (кроме редактируемой записи).
 */
export function uniqueSlug(base, existingSlugs, maxLength = 160) {
  const normalizedBase = base || 'item';
  if (!existingSlugs.has(normalizedBase)) {
    return normalizedBase;
  }

  for (let index = 2; index < 10_000; index += 1) {
    const suffix = `-${index}`;
    const candidate = `${normalizedBase.slice(0, maxLength - suffix.length)}${suffix}`;
    if (!existingSlugs.has(candidate)) {
      return candidate;
    }
  }

  throw new Error('Не удалось подобрать уникальный slug.');
}

export default { slugify, isValidSlug, uniqueSlug };
