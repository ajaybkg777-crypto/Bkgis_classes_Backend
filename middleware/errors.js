import { randomUUID } from 'node:crypto';

export function requestContext(req, res, next) {
  req.requestId = randomUUID();
  res.setHeader('X-Request-ID', req.requestId);
  next();
}
export function notFound(_req, _res, next) {
  const error = new Error('Route not found');
  error.status = 404;
  error.code = 'NOT_FOUND';
  next(error);
}
export function errorHandler(error, req, res, _next) {
  if (error.code === 'LIMIT_FILE_SIZE') error = Object.assign(new Error('Images must be no larger than 5 MB'), { status: 413, code: 'IMAGE_TOO_LARGE' });
  if (['LIMIT_UNEXPECTED_FILE', 'LIMIT_FILE_COUNT'].includes(error.code)) error = Object.assign(new Error('Upload one image at a time'), { status: 400, code: 'INVALID_UPLOAD' });
  if (error.code === 11000) error = Object.assign(new Error('This record already exists'), { status: 409, code: 'DUPLICATE_RECORD' });
  if (error.name === 'ValidationError' || error.name === 'CastError' || error.name === 'StrictModeError') error = Object.assign(new Error('Invalid request'), { status: 400, code: 'INVALID_REQUEST' });
  const candidate = error.status || 500;
  const status = Number.isInteger(candidate) && candidate >= 400 && candidate <= 599 ? candidate : 500;
  const code = error.code || (status === 400 ? 'INVALID_REQUEST' : status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INTERNAL_ERROR');
  if (status >= 500) {
    // Never log request bodies, credentials, connection URIs or raw error messages.
    console.error(JSON.stringify({ requestId: req.requestId, code: 'INTERNAL_ERROR', status }));
  }
  res.status(status).json({ error: {
    code: status === 503 ? 'SERVICE_UNAVAILABLE' : status >= 500 ? 'INTERNAL_ERROR' : code,
    message: status === 503 ? 'Online services are reconnecting. Please try again shortly.' : status >= 500 ? 'An unexpected error occurred' : status === 400 && !error.safeMessage ? 'Invalid request' : error.message,
    requestId: req.requestId,
    ...(status === 400 && error.code === 'INVALID_PROFILE' ? { fields: error.fields } : {}),
  } });
}
