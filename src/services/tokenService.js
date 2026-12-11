import prisma from '../config/database.js';
import { generateRawToken, hashToken } from '../utils/tokens.js';

/**
 * Выпускает новый токен, отзывая предыдущий активный токен того же типа.
 * Для токенов отзыва уникальность считается по консультации.
 */
export async function issueToken(
  { userId, type, expiresInMs = null, consultationId = null },
  client = prisma,
) {
  const now = new Date();

  const revokeWhere =
    type === 'REVIEW'
      ? { consultationId, type, usedAt: null, revokedAt: null }
      : { userId, type, usedAt: null, revokedAt: null };

  await client.token.updateMany({
    where: revokeWhere,
    data: { revokedAt: now },
  });

  const rawToken = generateRawToken();
  const expiresAt =
    typeof expiresInMs === 'number' ? new Date(now.getTime() + expiresInMs) : null;

  await client.token.create({
    data: {
      userId,
      consultationId,
      type,
      tokenHash: hashToken(rawToken),
      expiresAt,
    },
  });

  return { rawToken, tokenHash: hashToken(rawToken), expiresAt };
}

export async function findUsableToken(rawToken, allowedTypes, client = prisma) {
  if (typeof rawToken !== 'string' || rawToken.length === 0) {
    return null;
  }

  const token = await client.token.findUnique({
    where: { tokenHash: hashToken(rawToken) },
    include: { user: true },
  });

  if (!token) {
    return null;
  }
  if (!allowedTypes.includes(token.type)) {
    return null;
  }
  if (token.usedAt || token.revokedAt) {
    return null;
  }
  if (token.expiresAt && token.expiresAt.getTime() <= Date.now()) {
    return null;
  }

  return token;
}

export async function markTokenUsed(tokenId, client = prisma) {
  return client.token.update({
    where: { id: tokenId },
    data: { usedAt: new Date() },
  });
}

export async function revokeOtherTokens(
  { userId, type, exceptTokenId },
  client = prisma,
) {
  return client.token.updateMany({
    where: {
      userId,
      type,
      usedAt: null,
      revokedAt: null,
      id: { not: exceptTokenId },
    },
    data: { revokedAt: new Date() },
  });
}
