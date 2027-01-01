// Bundle as a local worklet asset. Mono input only, 128 samples per typical quantum.
// Emit every render quantum so releasing the button loses no buffered syllable.
class MonoInput extends AudioWorkletProcessor {
  /**
   * @override
   * @param {ReadonlyArray<ReadonlyArray<Float32Array>>} inputs Input buses and their channel buffers.
   * @returns {boolean}
   */
  process(inputs) {
    const first = inputs[0]?.[0];
    if (first?.length) {
      // Resampling can produce a small overshoot on loud devices.
      const chunk = first.slice();
      for (let i = 0; i < chunk.length; i++) chunk[i] = Math.max(-1, Math.min(1, chunk[i]));
      this.port.postMessage(chunk, [chunk.buffer]);
    }
    return true;
  }
}
registerProcessor('ml-agent-mono', MonoInput);
