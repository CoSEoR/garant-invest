import pino from 'pino';
import config from './env.js';

export const logger = pino({
  level: config.logLevel,
  base: {
    service: 'garant-invest',
    env: config.nodeEnv,
  },
  ...(config.isDevelopment
    ? {
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:standard',
            ignore: 'pid,hostname,service,env',
          },
        },
      }
    : {}),
});

export default logger;
