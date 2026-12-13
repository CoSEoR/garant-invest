import '../css/main.css';
import IMask from 'imask';

document.documentElement.classList.add('js');

const csrfMeta = document.querySelector('meta[name="csrf-token"]');
if (csrfMeta) {
  window.garantCsrfToken = csrfMeta.getAttribute('content');
}

// Определение часового пояса браузера для форм активации/регистрации.
const timezoneInputs = document.querySelectorAll('[data-timezone-input]');
if (timezoneInputs.length > 0) {
  try {
    const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (browserTimezone) {
      timezoneInputs.forEach((input) => {
        if (!input.value) {
          input.value = browserTimezone;
        }
      });
    }
  } catch {
    // Остаётся серверное значение по умолчанию.
  }
}

// Маска телефона: российский формат с автоматической подстановкой кода +7.
// Введённая первой «8» трактуется как код страны, вставленный номер
// нормализуется. Окончательная проверка и перевод в E.164 — на сервере.
const phoneInputs = document.querySelectorAll('[data-phone-input]');
phoneInputs.forEach((input) => {
  IMask(input, {
    mask: '+{7} (000) 000-00-00',
    lazy: true,
    prepare: (value) => {
      if (value === '8') {
        return '+7';
      }
      const digits = value.replace(/\D/g, '');
      if (digits.length === 11 && digits.startsWith('8')) {
        return `+7${digits.slice(1)}`;
      }
      if (digits.length === 10 && digits.startsWith('9')) {
        return `+7${digits}`;
      }
      return value;
    },
  });
});

// Подтверждение важных действий (архивирование, блокировка, удаление).
document.querySelectorAll('form[data-confirm]').forEach((form) => {
  form.addEventListener('submit', (event) => {
    const message = form.getAttribute('data-confirm');
    if (message && !window.confirm(message)) {
      event.preventDefault();
    }
  });
});

// Загрузка изображения статьи: файл уходит на сервер, возвращается готовый
// WebP-URL и HTML-тег, который вставляется в позицию курсора.
const articleEditor = document.querySelector('[data-article-editor]');
if (articleEditor) {
  const fileInput = articleEditor.querySelector('#article-image');
  const uploadButton = articleEditor.querySelector('#article-image-upload');
  const status = articleEditor.querySelector('#article-image-status');
  const content = articleEditor.querySelector('#article-content');
  const coverInput = articleEditor.querySelector('input[name="coverImageUrl"]');

  const setStatus = (message, isError = false) => {
    if (!status) return;
    status.textContent = message;
    status.classList.toggle('text-rose-700', isError);
    status.classList.toggle('text-slate-500', !isError);
  };

  const insertAtCursor = (text) => {
    if (!content) return;
    const start = content.selectionStart ?? content.value.length;
    const end = content.selectionEnd ?? content.value.length;
    content.value = `${content.value.slice(0, start)}${text}${content.value.slice(end)}`;
    const caret = start + text.length;
    content.focus();
    content.setSelectionRange(caret, caret);
  };

  uploadButton?.addEventListener('click', async () => {
    const file = fileInput?.files?.[0];
    if (!file) {
      setStatus('Выберите файл изображения.', true);
      return;
    }

    uploadButton.disabled = true;
    setStatus('Загружаем и конвертируем в WebP…');

    try {
      const data = new FormData();
      data.append('image', file);
      const response = await fetch('/admin/uploads/image', {
        method: 'POST',
        headers: {
          'x-csrf-token': window.garantCsrfToken || '',
          Accept: 'application/json',
        },
        body: data,
      });
      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || 'Не удалось загрузить изображение.');
      }

      insertAtCursor(`\n${result.html}\n`);
      if (coverInput && !coverInput.value) {
        coverInput.value = result.url;
      }
      fileInput.value = '';
      setStatus('Изображение загружено и вставлено в текст.');
    } catch (error) {
      setStatus(error.message || 'Не удалось загрузить изображение.', true);
    } finally {
      uploadButton.disabled = false;
    }
  });
}

