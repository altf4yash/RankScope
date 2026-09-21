export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const KNOWN_NETWORK_ERRORS = {
  ENOTFOUND: 'Domain could not be resolved (DNS lookup failed)',
  EAI_AGAIN: 'Temporary DNS failure',
  ECONNREFUSED: 'Connection refused by server',
  ECONNRESET: 'Connection reset by server',
  ETIMEDOUT: 'Connection timed out',
  CERT_HAS_EXPIRED: 'SSL certificate has expired',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'SSL certificate is self-signed',
  SELF_SIGNED_CERT_IN_CHAIN: 'SSL certificate chain contains a self-signed certificate',
  ERR_TLS_CERT_ALTNAME_INVALID: 'SSL certificate does not match the domain',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'SSL certificate could not be verified',
};

/** Turns low-level fetch/network errors into a human readable message. */
export function describeFetchError(err) {
  if (!err) return 'Unknown error';
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return 'Request timed out';
  const code = err.cause?.code || err.code;
  if (code && KNOWN_NETWORK_ERRORS[code]) return KNOWN_NETWORK_ERRORS[code];
  return err.cause?.message || err.message || String(err);
}
