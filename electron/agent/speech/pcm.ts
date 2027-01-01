export const rate = 16_000;
export const maxSamples = rate * 30;

export function pcm(samples: Float32Array) {
  if (
    !(samples instanceof Float32Array) ||
    samples.length === 0 ||
    samples.length > maxSamples ||
    samples.buffer instanceof SharedArrayBuffer
  )
    throw new Error('invalid_pcm');
  for (const n of samples) if (!Number.isFinite(n) || n < -1 || n > 1) throw new Error('invalid_pcm');
}

// PCM16 LE, mono, 16 kHz only. Parse RIFF chunks instead of assuming a 44-byte header.
export function readWav(buf: Buffer) {
  const bad = (): never => {
    throw new Error('expected_pcm16_mono_16kHz_30s');
  };
  if (
    buf.length < 44 ||
    buf.length > maxSamples * 2 + 65_536 ||
    buf.toString('latin1', 0, 4) !== 'RIFF' ||
    buf.readUInt32LE(4) + 8 !== buf.length ||
    buf.toString('latin1', 8, 12) !== 'WAVE'
  )
    bad();
  let fmt = false,
    at = 12,
    samples: Float32Array | undefined;
  while (at + 8 <= buf.length) {
    const kind = buf.toString('latin1', at, at + 4),
      size = buf.readUInt32LE(at + 4);
    at += 8;
    if (at + size > buf.length) bad();
    if (kind === 'fmt ') {
      if (
        fmt ||
        size < 16 ||
        buf.readUInt16LE(at) !== 1 ||
        buf.readUInt16LE(at + 2) !== 1 ||
        buf.readUInt32LE(at + 4) !== rate ||
        buf.readUInt32LE(at + 8) !== rate * 2 ||
        buf.readUInt16LE(at + 12) !== 2 ||
        buf.readUInt16LE(at + 14) !== 16
      )
        bad();
      fmt = true;
    }
    if (kind === 'data') {
      if (!fmt || samples || size % 2 || size < 2 || size > maxSamples * 2) bad();
      samples = new Float32Array(size / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = buf.readInt16LE(at + i * 2) / 32768;
    }
    at += size + (size % 2);
  }
  if (!samples || at !== buf.length) return bad();
  return samples;
}
