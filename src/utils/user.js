export function fullName(user) {
  return [user.lastName, user.firstName, user.middleName].filter(Boolean).join(' ');
}

export function shortName(user) {
  const first = user.firstName || '';
  const lastInitial = user.lastName ? `${user.lastName.charAt(0)}.` : '';
  return `${first} ${lastInitial}`.trim();
}

export function dashboardPath(user) {
  switch (user.role) {
    case 'ADMIN':
      return '/admin';
    case 'CONSULTANT':
      return '/consultant';
    default:
      return '/client';
  }
}
