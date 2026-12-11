import prisma from '../config/database.js';

export function regenerateSession(req) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => (error ? reject(error) : resolve()));
  });
}

export function saveSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save((error) => (error ? reject(error) : resolve()));
  });
}

export function destroySession(req) {
  return new Promise((resolve) => {
    if (!req.session) {
      resolve();
      return;
    }
    req.session.destroy(() => resolve());
  });
}

export async function establishUserSession(req, user) {
  await regenerateSession(req);
  req.session.userId = user.id;
  req.session.role = user.role;
  req.session.sessionVersion = user.sessionVersion;
  await saveSession(req);
}

export async function deleteUserSessions(userId, exceptSid = null, client = prisma) {
  if (exceptSid) {
    return client.$executeRaw`
      DELETE FROM "session"
      WHERE sess->>'userId' = ${userId} AND sid <> ${exceptSid}
    `;
  }

  return client.$executeRaw`
    DELETE FROM "session"
    WHERE sess->>'userId' = ${userId}
  `;
}
