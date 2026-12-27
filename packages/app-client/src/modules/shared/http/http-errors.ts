import { get } from 'lodash-es';

export { isHttpErrorWithCode, isHttpErrorWithStatusCode, isRateLimitError, isUnreachableError };

function isHttpErrorWithCode({ error, code }: { error: unknown; code: string }) {
  return get(error, 'body.error.code') === code;
}

function isHttpErrorWithStatusCode({ error, statusCode }: { error: unknown; statusCode: number }) {
  return get(error, 'status') === statusCode;
}

// No answer, or the one of a proxy whose server is down
function isUnreachableError({ error }: { error: unknown }) {
  const status: unknown = get(error, 'status');

  return status === undefined ? error instanceof TypeError : [502, 503, 504].includes(Number(status));
}

function isRateLimitError({ error }: { error: unknown }) {
  return isHttpErrorWithStatusCode({ error, statusCode: 429 });
}
