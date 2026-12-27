import { createErrorFactory } from '../shared/errors/errors';

export const createPadNotFoundError = createErrorFactory({
  message: 'Pad not found',
  code: 'pad.not_found',
  statusCode: 404,
});

export const createPadConflictError = createErrorFactory({
  message: 'The pad has been modified since it was last read',
  code: 'pad.conflict',
  statusCode: 409,
});

export const createPadWrongPasswordError = createErrorFactory({
  message: 'Wrong pad password',
  code: 'pad.wrong_password',
  statusCode: 401,
});

export const createPadInvalidExpirationError = createErrorFactory({
  message: 'The expiration date must be in the future',
  code: 'pad.invalid_expiration',
  statusCode: 400,
});

export const createPadPasswordRequiredError = createErrorFactory({
  message: 'New pads must be protected by a password',
  code: 'pad.password_required',
  statusCode: 403,
});

export const createPadNameTakenError = createErrorFactory({
  message: 'There is another pad with this name',
  code: 'pad.name_taken',
  statusCode: 409,
});

export const createPadTooLargeError = createErrorFactory({
  message: 'The pad content is too large',
  code: 'pad.too_large',
  statusCode: 413,
});

export const createAdminNotConfiguredError = createErrorFactory({
  message: 'The admin password must be set before protecting pads',
  code: 'admin.not_configured',
  statusCode: 409,
});
