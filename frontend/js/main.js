import '../css/main.css';

document.documentElement.classList.add('js');

const csrfMeta = document.querySelector('meta[name="csrf-token"]');
if (csrfMeta) {
  window.garantCsrfToken = csrfMeta.getAttribute('content');
}
