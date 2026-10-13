/**
 * Tata Smartflo's bi-directional audio stream (the VOICE Bot), as plain functions. Pure.
 *
 * Smartflo sends `connected`, then `start` (who is calling, the stream's id, custom parameters), then
 * `media` every 100 ms (base64 G.711 µ-law at 8 kHz), `dtmf`, `mark` and finally `stop`. It accepts `media`
 * (payload a multiple of 160 bytes), `mark` (tell me when this has played) and `clear` (stop playing now).
 *
 * Docs: https://docs.acefone.in/docs/bi-directional-audio-streaming-integration-document
 */

/** One µ-law frame: 20 ms at 8 kHz. Smartflo refuses media that is not a whole number of frames. */
export const FRAME_BYTES = 160;
/** What we send per media message: 100 ms, the same rhythm Smartflo sends in. */
export const CHUNK_BYTES = FRAME_BYTES * 5;
/** µ-law silence, used to pad the last chunk of an answer to a whole frame. */
const SILENCE = 0xff;

/** Parses one message from Smartflo; null for anything that is not JSON with an `event`. */
export function parseMessage(raw) {
  try {
    const message = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'));
    return message && typeof message.event === 'string' ? message : null;
  } catch {
    return null;
  }
}

/** A 32-hex id (our custom identifier, dashes removed for Smartflo) back as a UUID; anything else as given. */
export function uuidFromCompact(value) {
  const hex = String(value ?? '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) return value ? String(value) : null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * What a `start` message tells us: the stream, the call, the customer's number (the one that is not ours)
 * and our own identifiers when Smartflo passes the Click-to-Call custom fields through.
 */
export function readStart(message) {
  const start = message?.start ?? {};
  const custom = start.customParameters ?? start.custom_parameters ?? {};
  const direction = String(start.direction ?? '').toLowerCase() === 'inbound' ? 'inbound' : 'outbound';
  return {
    streamSid: message?.streamSid ?? start.streamSid ?? null,
    callSid: start.callSid ?? null,
    direction,
    customerNumber: direction === 'inbound' ? start.from ?? null : start.to ?? null,
    callId: uuidFromCompact(custom.rscall ?? custom.rsCall ?? null),
    siteId: uuidFromCompact(custom.rssite ?? custom.rsSite ?? null),
    encoding: start.mediaFormat?.encoding ?? 'audio/x-mulaw',
    sampleRate: Number(start.mediaFormat?.sampleRate ?? 8000),
  };
}

export const mediaMessage = (streamSid, bytes, chunk) => JSON.stringify({ event: 'media', streamSid, media: { payload: Buffer.from(bytes).toString('base64'), chunk } });
export const clearMessage = (streamSid) => JSON.stringify({ event: 'clear', streamSid });
export const markMessage = (streamSid, name) => JSON.stringify({ event: 'mark', streamSid, mark: { name } });

/**
 * Buffers outgoing audio and hands it out in whole frames. `push` takes any number of bytes; `take` returns
 * chunks of CHUNK_BYTES while there are enough; `flush` returns the rest padded with silence to whole frames.
 */
export class FrameBuffer {
  #pending = Buffer.alloc(0);

  push(bytes) {
    this.#pending = Buffer.concat([this.#pending, Buffer.from(bytes)]);
  }

  take() {
    const out = [];
    while (this.#pending.length >= CHUNK_BYTES) {
      out.push(this.#pending.subarray(0, CHUNK_BYTES));
      this.#pending = this.#pending.subarray(CHUNK_BYTES);
    }
    return out;
  }

  flush() {
    const out = this.take();
    if (this.#pending.length) {
      const size = Math.ceil(this.#pending.length / FRAME_BYTES) * FRAME_BYTES;
      const padded = Buffer.alloc(size, SILENCE);
      this.#pending.copy(padded);
      out.push(padded);
      this.#pending = Buffer.alloc(0);
    }
    return out;
  }

  clear() {
    this.#pending = Buffer.alloc(0);
  }

  get size() {
    return this.#pending.length;
  }
}

/** Milliseconds of µ-law audio in a number of bytes (8 bytes per millisecond at 8 kHz). */
export const msOf = (bytes) => Math.round(bytes / 8);
