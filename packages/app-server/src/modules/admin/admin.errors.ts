import { createErrorFactory } from '../shared/errors/errors';

export const createAdminAlreadyConfiguredError = createErrorFactory({
  message: 'The admin password is already set',
  code: 'admin.already_configured',
  statusCode: 409,
});

export const createWrongSetupCodeError = createErrorFactory({
  message: 'Wrong setup code',
  code: 'admin.wrong_setup_code',
  statusCode: 403,
});

export const createAdminUnauthorizedError = createErrorFactory({
  message: 'Wrong admin password',
  code: 'admin.unauthorized',
  statusCode: 401,
});
