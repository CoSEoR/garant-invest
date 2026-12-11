export function formatZodError(error) {
  return error.issues[0]?.message ?? 'Проверьте правильность заполнения полей';
}
