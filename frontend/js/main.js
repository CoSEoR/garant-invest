import '../css/main.css';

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
