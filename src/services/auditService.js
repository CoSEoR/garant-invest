import prisma from '../config/database.js';

export async function recordAudit(
  { actorId = null, action, entityType = null, entityId = null, metadata = null, ipAddress = null },
  client = prisma,
) {
  return client.auditLog.create({
    data: {
      actorId,
      action,
      entityType,
      entityId,
      metadata: metadata ?? undefined,
      ipAddress,
    },
  });
}
