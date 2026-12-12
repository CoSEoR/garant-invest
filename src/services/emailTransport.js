import nodemailer from 'nodemailer';
import config from '../config/env.js';

let transporter = null;

export function isSmtpConfigured() {
  return Boolean(
    config.smtp.configured
      && config.smtp.host
      && config.smtp.user
      && config.smtp.password,
  );
}

export function getTransporter() {
  if (!isSmtpConfigured()) {
    const error = new Error(
      'SMTP не настроен: укажите SMTP_HOST, SMTP_USER/SENDERMAIL и SMTP_PASSWORD/SENDERMAILPASSWORD.',
    );
    error.code = 'SMTP_NOT_CONFIGURED';
    error.transient = true;
    throw error;
  }

  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: {
        user: config.smtp.user,
        pass: config.smtp.password,
      },
      pool: true,
      maxConnections: 3,
      maxMessages: 50,
      connectionTimeout: 15_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
    });
  }

  return transporter;
}

export async function sendEmail({ to, subject, html, text }) {
  const mailer = getTransporter();
  const info = await mailer.sendMail({
    from: config.smtp.from,
    to,
    subject,
    html,
    text,
  });
  return info;
}

export function resetTransport() {
  if (transporter) {
    transporter.close();
    transporter = null;
  }
}

export default { isSmtpConfigured, getTransporter, sendEmail, resetTransport };
