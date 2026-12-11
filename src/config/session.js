import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import pg from 'pg';
import config from './env.js';
import { logger } from './logger.js';

const { Pool } = pg;

/**
 * Отдельный пул подключений для сессий (не пересекается с Prisma).
 * connect-pg-simple сам периодически удаляет просроченные сессии.
 */
export const sessionPool = new Pool({
  connectionString: config.databaseUrl,
  max: 5,
  idleTimeoutMillis: 30_000,
});

sessionPool.on('error', (error) => {
  logger.error({ err: error }, 'Ошибка пула подключений сессий');
});

const PgStore = connectPgSimple(session);

export const sessionStore = new PgStore({
  pool: sessionPool,
  tableName: 'session',
  createTableIfMissing: true,
  pruneSessionInterval: 15 * 60,
  errorLog: (error) => logger.error({ err: error }, 'Ошибка хранилища сессий'),
});

export const sessionMiddleware = session({
  name: 'garant.sid',
  secret: config.sessionSecret,
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.sessionCookieSecure,
    maxAge: 14 * 24 * 60 * 60 * 1000,
  },
});

export default sessionMiddleware;
