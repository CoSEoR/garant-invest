import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import expressLayouts from 'express-ejs-layouts';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import config from './config/env.js';
import { logger } from './config/logger.js';
import { sessionMiddleware } from './config/session.js';
import {
  csrfTokenLocals,
  doubleCsrfProtection,
  ensureCsrfSession,
} from './middleware/csrf.js';
import { attachUser } from './middleware/auth.js';
import { loadFlash } from './middleware/flash.js';
import { globalRateLimiter } from './middleware/rateLimit.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import routes from './routes/index.js';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const publicDir = path.join(rootDir, 'public');
const viewsDir = path.join(rootDir, 'views');

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy ? 1 : false);
app.set('view engine', 'ejs');
app.set('views', viewsDir);
app.set('layout', 'layouts/base');

app.locals.appName = 'Garant Invest';
app.locals.appUrl = config.appUrl;
app.locals.defaultTimezone = config.defaultTimezone;
app.locals.currentYear = new Date().getFullYear();

if (!config.isTest) {
  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const id = req.headers['x-request-id'] || crypto.randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
    }),
  );
}

app.use(
  helmet({
    contentSecurityPolicy: config.isProduction
      ? undefined
      : {
          directives: {
            'upgrade-insecure-requests': null,
          },
        },
    hsts: config.isProduction ? undefined : false,
    crossOriginEmbedderPolicy: false,
  }),
);

app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

app.use(
  express.static(publicDir, {
    index: false,
    maxAge: config.isProduction ? '30d' : 0,
  }),
);

app.use(sessionMiddleware);
app.use(ensureCsrfSession);
app.use(doubleCsrfProtection);
app.use(csrfTokenLocals);
app.use(attachUser);
app.use(loadFlash);
app.use(globalRateLimiter);

app.use(expressLayouts);

app.use((req, res, next) => {
  res.locals.currentPath = req.path;
  res.locals.dashboardPath = req.user ? `/${req.user.role.toLowerCase()}` : '/auth/login';
  next();
});

app.use('/', routes);

app.use(notFound);
app.use(errorHandler);

export default app;
