import bcrypt from 'bcryptjs';
import prisma from '../config/database.js';
import config from '../config/env.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import { normalizeEmail, normalizeIdentifier, normalizePhone } from '../utils/normalize.js';
import { sanitizeTimezone } from '../utils/timezone.js';
import { recordAudit } from './auditService.js';
import { deleteUserSessions } from './sessionService.js';
import { findUsableToken, issueToken, markTokenUsed, revokeOtherTokens } from './tokenService.js';
import { SETUP_TOKEN_TYPES, logTokenLink } from './tokenLinkService.js';
import {
  enqueueAccountSetupEmail,
  enqueuePasswordResetEmail,
} from './notificationService.js';

const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', config.isTest ? 4 : 12);

export async function authenticate(identifier, password) {
  const normalized = normalizeIdentifier(identifier);
  if (!normalized) {
    return { ok: false, code: 'invalid' };
  }

  const user = normalized.type === 'email'
    ? await prisma.user.findUnique({ where: { email: normalized.value } })
    : await prisma.user.findUnique({ where: { phone: normalized.value } });

  if (!user || !user.passwordHash) {
    await bcrypt.compare(password, DUMMY_HASH);
    return { ok: false, code: 'invalid' };
  }

  const passwordMatches = await verifyPassword(password, user.passwordHash);
  if (!passwordMatches) {
    return { ok: false, code: 'invalid' };
  }

  if (user.status === 'BLOCKED') {
    return { ok: false, code: 'blocked' };
  }

  if (user.status !== 'ACTIVE') {
    return { ok: false, code: 'not_activated' };
  }

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
  });

  return { ok: true, user: updated };
}

export async function requestPasswordReset(emailInput) {
  const email = normalizeEmail(emailInput);
  if (!email) {
    return { handled: false };
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || user.status === 'BLOCKED') {
    return { handled: false };
  }

  let type;
  let expiresInMs;

  if (user.status === 'ACTIVE') {
    type = 'PASSWORD_RESET';
    expiresInMs = 60 * 60 * 1000;
  } else if (user.status === 'PENDING') {
    type = 'ACTIVATION';
    expiresInMs = null;
  } else if (user.status === 'INVITED') {
    type = 'CONSULTANT_INVITE';
    expiresInMs = 7 * 24 * 60 * 60 * 1000;
  } else {
    return { handled: false };
  }

  const { rawToken } = await prisma.$transaction(async (tx) => {
    const token = await issueToken({ userId: user.id, type, expiresInMs }, tx);

    if (type === 'PASSWORD_RESET') {
      await enqueuePasswordResetEmail(tx, {
        user,
        rawToken: token.rawToken,
        tokenHash: token.tokenHash,
      });
    } else {
      await enqueueAccountSetupEmail(tx, {
        user,
        rawToken: token.rawToken,
        tokenHash: token.tokenHash,
      });
    }

    await recordAudit(
      {
        actorId: null,
        action: 'user.password_reset_requested',
        entityType: 'User',
        entityId: user.id,
        metadata: { tokenType: type },
      },
      tx,
    );

    return token;
  });

  const link = logTokenLink(user, type, rawToken);

  return { handled: true, user, type, rawToken, link };
}

export async function activateWithToken({ rawToken, password, timezone }) {
  const passwordHash = await hashPassword(password);
  const normalizedTimezone = sanitizeTimezone(timezone);

  try {
    return await prisma.$transaction(async (tx) => {
      const token = await findUsableToken(rawToken, SETUP_TOKEN_TYPES, tx);
      if (!token) {
        return { ok: false, code: 'invalid_token' };
      }

      const user = await tx.user.findUnique({ where: { id: token.userId } });
      if (!user || !['PENDING', 'INVITED'].includes(user.status)) {
        return { ok: false, code: 'invalid_token' };
      }

      const expectedRole = token.type === 'ACTIVATION' ? 'CLIENT' : 'CONSULTANT';
      if (user.role !== expectedRole) {
        return { ok: false, code: 'invalid_token' };
      }

      const now = new Date();
      const updated = await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          status: 'ACTIVE',
          timezone: normalizedTimezone,
          activatedAt: now,
          blockedAt: null,
          sessionVersion: { increment: 1 },
        },
      });

      await markTokenUsed(token.id, tx);
      await revokeOtherTokens(
        { userId: user.id, type: token.type, exceptTokenId: token.id },
        tx,
      );

      await recordAudit(
        {
          actorId: user.id,
          action: 'user.activated',
          entityType: 'User',
          entityId: user.id,
          metadata: { role: user.role, timezone: normalizedTimezone },
        },
        tx,
      );

      return { ok: true, user: updated };
    });
  } catch (error) {
    if (error?.code === 'P2002') {
      return { ok: false, code: 'invalid_token' };
    }
    throw error;
  }
}

export async function resetPasswordWithToken({ rawToken, password }) {
  const passwordHash = await hashPassword(password);

  return prisma.$transaction(async (tx) => {
    const token = await findUsableToken(rawToken, ['PASSWORD_RESET'], tx);
    if (!token) {
      return { ok: false, code: 'invalid_token' };
    }

    const user = await tx.user.findUnique({ where: { id: token.userId } });
    if (!user || user.status !== 'ACTIVE') {
      return { ok: false, code: 'invalid_token' };
    }

    const updated = await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        sessionVersion: { increment: 1 },
      },
    });

    await markTokenUsed(token.id, tx);
    await deleteUserSessions(user.id, null, tx);

    await recordAudit(
      {
        actorId: user.id,
        action: 'user.password_reset_completed',
        entityType: 'User',
        entityId: user.id,
      },
      tx,
    );

    return { ok: true, user: updated };
  });
}

export async function confirmPasswordSetup(rawToken) {
  const token = await findUsableToken(rawToken, SETUP_TOKEN_TYPES);
  if (!token) {
    return null;
  }
  return token;
}

export async function confirmPasswordReset(rawToken) {
  const token = await findUsableToken(rawToken, ['PASSWORD_RESET']);
  if (!token) {
    return null;
  }
  return token;
}

export async function findUserForPhoneCheck(phone, excludeUserId = null) {
  const normalizedPhone = normalizePhone(phone);
  if (!normalizedPhone) {
    return null;
  }
  return prisma.user.findFirst({
    where: {
      phone: normalizedPhone,
      ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
    },
  });
}
