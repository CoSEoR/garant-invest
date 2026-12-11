import bcrypt from 'bcryptjs';
import config from '../config/env.js';

const rounds = config.isTest ? 4 : 12;

export function hashPassword(password) {
  return bcrypt.hash(password, rounds);
}

export function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}
