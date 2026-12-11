export function setFlash(req, type, message) {
  if (req.session) {
    req.session.flash = { type, message };
  }
}

export function loadFlash(req, res, next) {
  res.locals.flash = req.session?.flash ?? null;
  if (req.session?.flash) {
    delete req.session.flash;
  }
  next();
}
