import { randomBytes } from 'node:crypto';
process.env.APP_MASTER_KEY ??= randomBytes(32).toString('base64');
process.env.NODE_ENV = 'test';
