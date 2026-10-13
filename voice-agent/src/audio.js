/**
 * G.711 µ-law → 16-bit PCM. Pure.
 *
 * Smartflo streams µ-law at 8 kHz; Sarvam's speech-to-text takes linear PCM, so each frame is decoded on
 * the way in. The sample rate stays 8 kHz (Sarvam accepts 8000), so nothing is resampled.
 */

const BIAS = 0x84;

/** One µ-law byte to a signed 16-bit sample (ITU-T G.711). */
export function mulawToSample(byte) {
  const u = ~byte & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  const magnitude = (((mantissa << 3) + BIAS) << exponent) - BIAS;
  return sign ? -magnitude : magnitude;
}

const TABLE = Int16Array.from({ length: 256 }, (_, byte) => mulawToSample(byte));

/** A buffer of µ-law bytes as little-endian 16-bit PCM (twice the length). */
export function mulawToPcm16(bytes) {
  const input = Buffer.from(bytes);
  const out = Buffer.alloc(input.length * 2);
  for (let i = 0; i < input.length; i += 1) out.writeInt16LE(TABLE[input[i]], i * 2);
  return out;
}
