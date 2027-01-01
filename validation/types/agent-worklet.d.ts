// Only the audio host adds these APIs to the isolated worker library.
declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
  abstract process(
    inputs: ReadonlyArray<ReadonlyArray<Float32Array>>,
    outputs: Float32Array[][],
    parameters: Readonly<Record<string, Float32Array>>,
  ): boolean;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;
