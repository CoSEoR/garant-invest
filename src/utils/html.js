import sanitizeHtml from 'sanitize-html';

/**
 * Белый список тегов для статей CMS (§2.10 и §7.10).
 * Разрешены заголовки трёх уровней, базовое форматирование, списки,
 * ссылки и изображения. Скрипты, стили и обработчики событий удаляются.
 */
export const ARTICLE_SANITIZE_OPTIONS = Object.freeze({
  allowedTags: [
    'h1',
    'h2',
    'h3',
    'p',
    'br',
    'strong',
    'b',
    'em',
    'i',
    'u',
    's',
    'blockquote',
    'ul',
    'ol',
    'li',
    'a',
    'img',
    'figure',
    'figcaption',
    'hr',
    'code',
    'pre',
  ],
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height', 'loading'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: {
    img: ['http', 'https'],
  },
  allowProtocolRelative: false,
  transformTags: {
    a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer' }, true),
    img: sanitizeHtml.simpleTransform('img', { loading: 'lazy' }, true),
  },
  disallowedTagsMode: 'discard',
});

export function sanitizeArticleHtml(html) {
  if (typeof html !== 'string' || html.trim().length === 0) {
    return '';
  }
  return sanitizeHtml(html, ARTICLE_SANITIZE_OPTIONS).trim();
}

export default { sanitizeArticleHtml, ARTICLE_SANITIZE_OPTIONS };
