import prisma from '../config/database.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import { normalizePhone } from '../utils/normalize.js';
import { isValidTimezone } from '../utils/timezone.js';
import { recordAudit } from './auditService.js';
import { deleteUserSessions } from './sessionService.js';
import { issueToken } from './tokenService.js';
import { logTokenLink } from './tokenLinkService.js';
import { enqueueAccountSetupEmail } from './notificationService.js';

const CONSULTANT_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export async function issueActivationForUser(userId, actorId = null) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    return { ok: false, code: 'not_found' };
  }

  let type;
  let expiresInMs;

  if (user.role === 'CLIENT' && user.status === 'PENDING') {
    type = 'ACTIVATION';
    expiresInMs = null;
  } else if (user.role === 'CONSULTANT' && user.status === 'INVITED') {
    type = 'CONSULTANT_INVITE';
    expiresInMs = CONSULTANT_INVITE_TTL_MS;
  } else {
    return { ok: false, code: 'invalid_status' };
  }

  const { rawToken, tokenHash } = await prisma.$transaction(async (tx) => {
    const token = await issueToken({ userId: user.id, type, expiresInMs }, tx);

    await enqueueAccountSetupEmail(tx, {
      user,
      rawToken: token.rawToken,
      tokenHash: token.tokenHash,
    });

    await recordAudit(
      {
        actorId,
        action: 'user.activation_link_issued',
        entityType: 'User',
        entityId: user.id,
        metadata: { tokenType: type },
      },
      tx,
    );

    return token;
  });

  const link = logTokenLink(user, type, rawToken);

  return { ok: true, user, type, rawToken, link };
}

export async function updateProfile(userId, data) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    return { ok: false, code: 'not_found' };
  }

  const normalizedPhone = data.phone ? normalizePhone(data.phone) : null;
  if (data.phone && !normalizedPhone) {
    return { ok: false, code: 'invalid_phone' };
  }

  if (!isValidTimezone(data.timezone)) {
    return { ok: false, code: 'invalid_timezone' };
  }

  if (normalizedPhone) {
    const phoneOwner = await prisma.user.findFirst({
      where: { phone: normalizedPhone, id: { not: userId } },
      select: { id: true },
    });
    if (phoneOwner) {
      return { ok: false, code: 'phone_taken' };
    }
  }

  const updated = await prisma.user
    .update({
      where: { id: userId },
      data: {
        lastName: data.lastName,
        firstName: data.firstName,
        middleName: data.middleName || null,
        phone: normalizedPhone,
        timezone: data.timezone,
      },
    })
    .catch((error) => {
      if (error?.code === 'P2002') {
        return null;
      }
      throw error;
    });

  if (!updated) {
    return { ok: false, code: 'phone_taken' };
  }

  await recordAudit({
    actorId: userId,
    action: 'user.profile_updated',
    entityType: 'User',
    entityId: userId,
    metadata: { phoneChanged: user.phone !== normalizedPhone },
  });

  return { ok: true, user: updated };
}

export async function changePassword(userId, currentPassword, newPassword, currentSessionId) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !user.passwordHash) {
    return { ok: false, code: 'not_found' };
  }

  const matches = await verifyPassword(currentPassword, user.passwordHash);
  if (!matches) {
    return { ok: false, code: 'invalid_current_password' };
  }

  const passwordHash = await hashPassword(newPassword);

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.user.update({
      where: { id: userId },
      data: {
        passwordHash,
        sessionVersion: { increment: 1 },
      },
    });

    await recordAudit(
      {
        actorId: userId,
        action: 'user.password_changed',
        entityType: 'User',
        entityId: userId,
      },
      tx,
    );

    return result;
  });

  await deleteUserSessions(userId, currentSessionId);

  return { ok: true, user: updated };
}

export async function setUserBlocked({ actorId, targetUserId, blocked, ipAddress = null }) {
  if (actorId === targetUserId) {
    return { ok: false, code: 'cannot_block_self' };
  }

  const target = await prisma.user.findUnique({ where: { id: targetUserId } });
  if (!target) {
    return { ok: false, code: 'not_found' };
  }

  if (blocked && target.status === 'BLOCKED') {
    return { ok: true, user: target };
  }
  if (!blocked && target.status !== 'BLOCKED') {
    return { ok: false, code: 'invalid_status' };
  }

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.user.update({
      where: { id: targetUserId },
      data: blocked
        ? {
            status: 'BLOCKED',
            blockedAt: new Date(),
            isAvailable: false,
            sessionVersion: { increment: 1 },
          }
        : {
            status: 'ACTIVE',
            blockedAt: null,
            sessionVersion: { increment: 1 },
          },
    });

    await recordAudit(
      {
        actorId,
        action: blocked ? 'user.blocked' : 'user.unblocked',
        entityType: 'User',
        entityId: targetUserId,
        metadata: { previousStatus: target.status },
        ipAddress,
      },
      tx,
    );

    return result;
  });

  if (blocked) {
    await deleteUserSessions(targetUserId);
  }

  return { ok: true, user: updated };
}
