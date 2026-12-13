import prisma from '../config/database.js';
import config from '../config/env.js';
import { recordAudit } from './auditService.js';

export const PAYMENT_MODES = Object.freeze(['ROBOKASSA', 'MOCK', 'DISABLED']);
export const DOCUMENT_SETTING_KEYS = Object.freeze({
  PRIVACY_POLICY: 'documents.privacy_policy.version',
  USER_AGREEMENT: 'documents.user_agreement.version',
});

const PAYMENT_MODE_SETTING = 'payment.mode';

function normalizeMode(value) {
  const mode = String(value ?? '').toUpperCase();
  return PAYMENT_MODES.includes(mode) ? mode : null;
}

/** Текущий режим оплаты. PAYMENT_GATEWAY_ENABLED=false — аварийный выключатель. */
export async function getPaymentMode(client = prisma) {
  if (!config.payment.gatewayEnabled) {
    return 'DISABLED';
  }

  const setting = await client.systemSetting.findUnique({
    where: { key: PAYMENT_MODE_SETTING },
  });
  return normalizeMode(setting?.value) ?? normalizeMode(config.payment.modeDefault) ?? 'MOCK';
}

export async function setPaymentMode({ mode, actorId, ipAddress = null }) {
  const normalized = normalizeMode(mode);
  if (!normalized) {
    return { ok: false, code: 'invalid_mode' };
  }

  return prisma.$transaction(async (tx) => {
    await tx.systemSetting.upsert({
      where: { key: PAYMENT_MODE_SETTING },
      create: { key: PAYMENT_MODE_SETTING, value: normalized },
      update: { value: normalized },
    });

    await recordAudit(
      {
        actorId,
        action: 'settings.payment_mode_changed',
        entityType: 'SystemSetting',
        entityId: PAYMENT_MODE_SETTING,
        metadata: { mode: normalized },
        ipAddress,
      },
      tx,
    );

    return { ok: true, mode: normalized };
  });
}

export async function getDocumentVersions(client = prisma) {
  const settings = await client.systemSetting.findMany({
    where: { key: { in: Object.values(DOCUMENT_SETTING_KEYS) } },
  });
  const map = new Map(settings.map((setting) => [setting.key, setting.value]));

  return {
    privacyPolicy:
      map.get(DOCUMENT_SETTING_KEYS.PRIVACY_POLICY) ??
      config.documents?.privacyPolicyVersion ??
      'demo-1.0',
    userAgreement:
      map.get(DOCUMENT_SETTING_KEYS.USER_AGREEMENT) ??
      config.documents?.userAgreementVersion ??
      'demo-1.0',
  };
}

export async function getDocumentVersion(type, client = prisma) {
  const versions = await getDocumentVersions(client);
  return type === 'USER_AGREEMENT' ? versions.userAgreement : versions.privacyPolicy;
}

export async function setDocumentVersions({
  privacyPolicy,
  userAgreement,
  actorId,
  ipAddress = null,
}) {
  const entries = [];
  if (typeof privacyPolicy === 'string' && privacyPolicy.trim()) {
    entries.push({
      key: DOCUMENT_SETTING_KEYS.PRIVACY_POLICY,
      value: privacyPolicy.trim().slice(0, 50),
    });
  }
  if (typeof userAgreement === 'string' && userAgreement.trim()) {
    entries.push({
      key: DOCUMENT_SETTING_KEYS.USER_AGREEMENT,
      value: userAgreement.trim().slice(0, 50),
    });
  }

  if (entries.length === 0) {
    return { ok: false, code: 'empty' };
  }

  await prisma.$transaction(async (tx) => {
    for (const entry of entries) {
      await tx.systemSetting.upsert({
        where: { key: entry.key },
        create: entry,
        update: { value: entry.value },
      });
    }

    await recordAudit(
      {
        actorId,
        action: 'settings.document_versions_changed',
        entityType: 'SystemSetting',
        metadata: Object.fromEntries(entries.map((entry) => [entry.key, entry.value])),
        ipAddress,
      },
      tx,
    );
  });

  return { ok: true };
}

export default {
  PAYMENT_MODES,
  DOCUMENT_SETTING_KEYS,
  getPaymentMode,
  setPaymentMode,
  getDocumentVersions,
  getDocumentVersion,
  setDocumentVersions,
};
