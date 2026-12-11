import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import config from '../src/config/env.js';
import { normalizeEmail } from '../src/utils/normalize.js';

const prisma = new PrismaClient();

const SERVICES = [
  {
    slug: 'strategic-consulting',
    title: 'Стратегическое консультирование',
    description:
      'Анализ рынка, целей и ресурсов компании, подготовка реалистичного плана роста и ключевых решений.',
    price: '5000.00',
    sortOrder: 10,
  },
  {
    slug: 'business-processes',
    title: 'Оптимизация бизнес-процессов',
    description:
      'Поиск узких мест в операционной деятельности, подготовка и сопровождение управленческих решений.',
    price: '4500.00',
    sortOrder: 20,
  },
  {
    slug: 'team-management',
    title: 'Управление командой',
    description:
      'Настройка ролей, зон ответственности, мотивации и прозрачных показателей результата.',
    price: '4000.00',
    sortOrder: 30,
  },
  {
    slug: 'financial-planning',
    title: 'Финансовое планирование',
    description:
      'Разбор финансовой модели, планирование доходов и расходов, подготовка к изменениям масштаба.',
    price: '5500.00',
    sortOrder: 40,
  },
];

const PLACES = [
  { name: 'МТС Линк', format: 'ONLINE', sortOrder: 10 },
  { name: 'Яндекс Телемост', format: 'ONLINE', sortOrder: 20 },
  { name: 'Telegram', format: 'ONLINE', sortOrder: 30 },
  { name: 'Max', format: 'ONLINE', sortOrder: 40 },
  { name: 'Телефон', format: 'PHONE', sortOrder: 50 },
  { name: 'Офис компании', format: 'IN_PERSON', sortOrder: 60 },
  { name: 'Офис клиента', format: 'IN_PERSON', sortOrder: 70 },
];

async function seedAdmin() {
  const email = normalizeEmail(config.admin.email);
  if (!email) {
    throw new Error('ADMIN_EMAIL не задан — невозможно создать первого администратора.');
  }
  if (!config.admin.password || config.admin.password.length < 8) {
    throw new Error('ADMIN_PASSWORD должен содержать не менее 8 символов.');
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    if (existing.role !== 'ADMIN') {
      console.warn(
        `[seed] Пользователь ${email} уже существует с ролью ${existing.role}; администратор не создан.`,
      );
    } else {
      console.log(`[seed] Администратор ${email} уже существует.`);
    }
    return;
  }

  const passwordHash = await bcrypt.hash(config.admin.password, 12);

  await prisma.user.create({
    data: {
      role: 'ADMIN',
      status: 'ACTIVE',
      email,
      passwordHash,
      lastName: 'Администратор',
      firstName: 'Системный',
      timezone: config.defaultTimezone,
      activatedAt: new Date(),
    },
  });

  console.log(`[seed] Создан администратор ${email}.`);
}

async function seedSettings() {
  const paymentMode = config.payment.gatewayEnabled
    ? config.payment.modeDefault
    : 'disabled';

  const settings = [
    { key: 'payment.mode', value: paymentMode },
    { key: 'payment.gateway_enabled', value: config.payment.gatewayEnabled },
    { key: 'documents.privacy_policy.version', value: 'demo-1.0' },
    { key: 'documents.user_agreement.version', value: 'demo-1.0' },
  ];

  for (const setting of settings) {
    await prisma.systemSetting.upsert({
      where: { key: setting.key },
      create: setting,
      update: {},
    });
  }

  console.log(`[seed] Базовые настройки проверены (режим оплаты: ${paymentMode}).`);
}

async function seedServices() {
  for (const service of SERVICES) {
    await prisma.service.upsert({
      where: { slug: service.slug },
      create: service,
      update: {},
    });
  }
  console.log(`[seed] Услуги: ${SERVICES.length}.`);
}

async function seedPlaces() {
  for (const place of PLACES) {
    await prisma.place.upsert({
      where: { name: place.name },
      create: place,
      update: {},
    });
  }
  console.log(`[seed] Места проведения: ${PLACES.length}.`);
}

async function main() {
  await seedAdmin();
  await seedSettings();
  await seedServices();
  await seedPlaces();
}

main()
  .catch((error) => {
    console.error('[seed] Ошибка seeding:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
