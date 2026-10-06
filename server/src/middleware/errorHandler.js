import { logger } from '../utils/logger.js';
import { HttpError } from '../utils/errors.js';

export function notFound(req, res) {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.originalUrl}` });
}

/**
 * An HttpError's message was written for the person ("n8n answered 400: …", "needs an AI provider"), so it is
 * shown whatever its status; any other error is a bug, logged, and shown as a plain 500.
 */
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) logger.error(err);
  res.status(status).json({
    error: status >= 500 && !(err instanceof HttpError) ? 'Internal server error' : err.message,
    ...(err.details ? { details: err.details } : {}),
  });
}
