import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';
import multer from 'multer';
import sharp from 'sharp';
import config from '../config/env.js';

const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
const uploadDir = path.resolve(projectRoot, config.uploads.dir);
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp']);

const storage = multer.memoryStorage();

const upload = multer({
  storage,
  limits: {
    fileSize: config.uploads.maxSizeMb * 1024 * 1024,
    files: 1,
  },
  fileFilter(_req, file, callback) {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      const error = new Error('Допустимы только изображения JPEG, PNG или WebP.');
      error.status = 422;
      error.code = 'invalid_mime';
      return callback(error);
    }
    return callback(null, true);
  },
});

function toHttpError(error) {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      const limitError = new Error(
        `Изображение больше допустимого размера (${config.uploads.maxSizeMb} МБ).`,
      );
      limitError.status = 422;
      return limitError;
    }
    const multerError = new Error('Не удалось загрузить изображение.');
    multerError.status = 422;
    return multerError;
  }
  if (!error.status) {
    error.status = 500;
  }
  return error;
}

/**
 * Multer-обёртка, которая передаёт ошибки в общий обработчик Express
 * и одновременно не ломает HTML-формы.
 */
export function handleImageUpload(req, res, next) {
  upload.single('image')(req, res, (error) => {
    if (error) {
      return next(toHttpError(error));
    }
    return next();
  });
}

export async function ensureUploadDir() {
  await fs.mkdir(uploadDir, { recursive: true });
}

/**
 * Проверяет реальное содержимое файла через sharp (а не только MIME,
 * присланный клиентом), конвертирует в WebP и сохраняет в public/uploads.
 */
export async function saveUploadedImageAsWebp(file) {
  if (!file?.buffer?.length) {
    const error = new Error('Файл изображения не передан.');
    error.status = 422;
    throw error;
  }

  const image = sharp(file.buffer, { failOn: 'error' });
  let metadata;
  try {
    metadata = await image.metadata();
  } catch {
    const error = new Error('Файл не является корректным изображением.');
    error.status = 422;
    throw error;
  }

  if (!ALLOWED_FORMATS.has(metadata.format)) {
    const error = new Error('Допустимы только изображения JPEG, PNG или WebP.');
    error.status = 422;
    throw error;
  }

  await ensureUploadDir();

  const filename = `article-${crypto.randomUUID()}.webp`;
  const destination = path.join(uploadDir, filename);

  const result = await sharp(file.buffer, { failOn: 'error' })
    .rotate()
    .resize({ width: 1600, withoutEnlargement: true })
    .webp({ quality: 82 })
    .toFile(destination);

  return {
    filename,
    path: destination,
    url: `/uploads/${filename}`,
    width: result.width,
    height: result.height,
    size: result.size,
  };
}

export async function deleteUploadedFileByUrl(url) {
  if (typeof url !== 'string' || !url.startsWith('/uploads/')) {
    return false;
  }
  const filename = path.basename(url);
  if (!/^[a-z0-9-]+\.webp$/i.test(filename)) {
    return false;
  }
  try {
    await fs.unlink(path.join(uploadDir, filename));
    return true;
  } catch {
    return false;
  }
}

export { uploadDir };
export default {
  handleImageUpload,
  saveUploadedImageAsWebp,
  ensureUploadDir,
  deleteUploadedFileByUrl,
  uploadDir,
};
