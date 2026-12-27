import { createErrorFactory } from '../shared/errors/errors';

export const createUnauthorizedError = createErrorFactory({
  message: 'Unauthorized',
  code: 'auth.unauthorized',
  statusCode: 401,
});

export const createUserAlreadyExistsError = createErrorFactory({
  message: 'This username is already taken',
  code: 'user.already_exists',
  statusCode: 409,
});

export const createUserNotFoundError = createErrorFactory({
  message: 'User not found',
  code: 'user.not_found',
  statusCode: 404,
});
