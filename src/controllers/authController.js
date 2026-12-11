import { loginSchema, forgotPasswordSchema, setPasswordSchema, changePasswordSchema, profileSchema } from '../validators/auth.js';
import { formatZodError } from '../validators/format.js';
import { normalizeEmail } from '../utils/normalize.js';
import { safeRedirectPath } from '../utils/http.js';
import { dashboardPath } from '../utils/user.js';
import {
  authenticate,
  requestPasswordReset,
  activateWithToken,
  resetPasswordWithToken,
  confirmPasswordSetup,
  confirmPasswordReset,
} from '../services/authService.js';
import { changePassword, updateProfile } from '../services/userService.js';
import { destroySession, establishUserSession, saveSession } from '../services/sessionService.js';
import { setFlash } from '../middleware/flash.js';

const LOGIN_ERRORS = {
  invalid: 'Неверный email/телефон или пароль.',
  blocked: 'Аккаунт заблокирован. Обратитесь к администратору.',
  not_activated:
    'Аккаунт ещё не активирован. Перейдите по ссылке из письма или запросите повторную отправку.',
};

export function showLogin(req, res) {
  if (req.user) {
    return res.redirect(dashboardPath(req.user));
  }

  const next = safeRedirectPath(req.query.next ?? '', '');
  return res.render('auth/login', {
    title: 'Вход',
    identifier: '',
    next,
    loggedOut: req.query.loggedOut === '1',
  });
}

export async function login(req, res) {
  const parsed = loginSchema.safeParse(req.body);
  const identifier = typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
  const next = typeof req.body?.next === 'string' ? req.body.next : '';

  if (!parsed.success) {
    return res.status(422).render('auth/login', {
      title: 'Вход',
      error: formatZodError(parsed.error),
      identifier,
      next,
      loggedOut: false,
    });
  }

  const result = await authenticate(parsed.data.identifier, parsed.data.password);
  if (!result.ok) {
    return res.status(401).render('auth/login', {
      title: 'Вход',
      error: LOGIN_ERRORS[result.code] ?? LOGIN_ERRORS.invalid,
      identifier,
      next,
      loggedOut: false,
    });
  }

  await establishUserSession(req, result.user);
  setFlash(req, 'success', `Добро пожаловать, ${result.user.firstName}!`);
  return res.redirect(safeRedirectPath(parsed.data.next, dashboardPath(result.user)));
}

export async function logout(req, res) {
  await destroySession(req);
  res.clearCookie('garant.sid');
  return res.redirect('/auth/login?loggedOut=1');
}

export function showForgotPassword(req, res) {
  res.render('auth/forgot-password', {
    title: 'Восстановление доступа',
    email: '',
  });
}

export async function forgotPassword(req, res) {
  const parsed = forgotPasswordSchema.safeParse(req.body);
  const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';

  if (!parsed.success) {
    return res.status(422).render('auth/forgot-password', {
      title: 'Восстановление доступа',
      error: formatZodError(parsed.error),
      email,
    });
  }

  if (normalizeEmail(parsed.data.email)) {
    await requestPasswordReset(parsed.data.email);
  }

  setFlash(
    req,
    'success',
    'Если аккаунт с таким email существует, письмо со ссылкой отправлено. Проверьте почту.',
  );
  return res.redirect('/auth/login');
}

export async function showActivation(req, res) {
  const token = await confirmPasswordSetup(req.params.token);
  if (!token) {
    return renderInvalidSetupLink(res);
  }

  res.render('auth/set-password', {
    title: 'Установка пароля',
    mode: 'activation',
    action: `/auth/activate/${encodeURIComponent(req.params.token)}`,
    user: token.user,
    timezone: '',
  });
}

export async function activate(req, res) {
  const parsed = setPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    const token = await confirmPasswordSetup(req.params.token);
    if (!token) {
      return renderInvalidSetupLink(res);
    }
    return res.status(422).render('auth/set-password', {
      title: 'Установка пароля',
      mode: 'activation',
      action: `/auth/activate/${encodeURIComponent(req.params.token)}`,
      user: token.user,
      timezone: parsed.data?.timezone || token.user.timezone,
      error: formatZodError(parsed.error),
    });
  }

  const result = await activateWithToken({
    rawToken: req.params.token,
    password: parsed.data.password,
    timezone: parsed.data.timezone,
  });

  if (!result.ok) {
    return renderInvalidSetupLink(res);
  }

  await establishUserSession(req, result.user);
  setFlash(req, 'success', 'Аккаунт активирован. Добро пожаловать!');
  return res.redirect(dashboardPath(result.user));
}

export async function showResetPassword(req, res) {
  const token = await confirmPasswordReset(req.params.token);
  if (!token) {
    return renderInvalidResetLink(res);
  }

  res.render('auth/reset-password', {
    title: 'Новый пароль',
    action: `/auth/reset-password/${encodeURIComponent(req.params.token)}`,
  });
}

export async function resetPassword(req, res) {
  const parsed = setPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(422).render('auth/reset-password', {
      title: 'Новый пароль',
      action: `/auth/reset-password/${encodeURIComponent(req.params.token)}`,
      error: formatZodError(parsed.error),
    });
  }

  const result = await resetPasswordWithToken({
    rawToken: req.params.token,
    password: parsed.data.password,
  });

  if (!result.ok) {
    return renderInvalidResetLink(res);
  }

  setFlash(req, 'success', 'Пароль изменён. Войдите с новым паролем.');
  return res.redirect('/auth/login');
}

export function showChangePassword(req, res) {
  res.render('account/change-password', {
    title: 'Смена пароля',
  });
}

export async function changeOwnPassword(req, res) {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(422).render('account/change-password', {
      title: 'Смена пароля',
      error: formatZodError(parsed.error),
    });
  }

  const result = await changePassword(
    req.user.id,
    parsed.data.currentPassword,
    parsed.data.newPassword,
    req.sessionID,
  );

  if (!result.ok) {
    return res.status(422).render('account/change-password', {
      title: 'Смена пароля',
      error: result.code === 'invalid_current_password'
        ? 'Текущий пароль указан неверно.'
        : 'Не удалось изменить пароль.',
    });
  }

  req.session.sessionVersion = result.user.sessionVersion;
  setFlash(req, 'success', 'Пароль изменён. Остальные сессии завершены.');
  await saveSession(req);
  return res.redirect('/account/password');
}

export function showProfile(req, res) {
  res.render('account/profile', {
    title: 'Профиль',
  });
}

export async function updateOwnProfile(req, res) {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(422).render('account/profile', {
      title: 'Профиль',
      error: formatZodError(parsed.error),
      form: req.body,
    });
  }

  const result = await updateProfile(req.user.id, parsed.data);

  if (!result.ok) {
    const messages = {
      invalid_phone: 'Телефон указан неверно. Используйте формат +7XXXXXXXXXX.',
      invalid_timezone: 'Неизвестный часовой пояс.',
      phone_taken: 'Этот телефон уже привязан к другому аккаунту.',
      not_found: 'Пользователь не найден.',
    };
    return res.status(422).render('account/profile', {
      title: 'Профиль',
      error: messages[result.code] ?? 'Не удалось сохранить профиль.',
      form: req.body,
    });
  }

  req.user = result.user;
  res.locals.currentUser = result.user;
  setFlash(req, 'success', 'Профиль сохранён.');
  return res.redirect('/account/profile');
}

function renderInvalidSetupLink(res) {
  return res.status(410).render('public/error', {
    title: 'Ссылка недействительна',
    status: 410,
    message:
      'Ссылка активации недействительна, уже использована или отозвана. Запросите новую ссылку.',
  });
}

function renderInvalidResetLink(res) {
  return res.status(410).render('public/error', {
    title: 'Ссылка недействительна',
    status: 410,
    message: 'Ссылка сброса пароля недействительна или срок её действия истёк.',
  });
}

