export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const notFound = (req, res) => res.status(404).json({ error: 'Route not found' });

// Never logs or echoes request bodies, secrets, or raw error messages (they can embed submitted values).
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  let status = 500;
  let message = 'Internal server error';
  let details;

  if (err instanceof HttpError) {
    ({ status, message, details } = err);
  } else if (err.name === 'CastError') {
    status = 400; message = 'Invalid identifier or value';
  } else if (err.name === 'ValidationError') {
    status = 400; message = 'Validation failed'; details = Object.keys(err.errors || {});
  } else if (err.code === 11000) {
    status = 409; message = 'Duplicate resource';
  } else if (err.type === 'entity.parse.failed') {
    status = 400; message = 'Malformed JSON body';
  } else if (err.type === 'entity.too.large') {
    status = 413; message = 'Request body too large';
  }

  if (status === 500) console.error('[error]', err.name, err.code ?? '');
  res.status(status).json(details ? { error: message, details } : { error: message });
}
