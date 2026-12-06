// AudioWorkletProcessor that downsamples captured tab audio to 16kHz mono s16le PCM
// in 100ms chunks (1,600 samples = 3,200 bytes) for Gemini Live API realtimeInput.
class EarSubPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.chunkSamples = 1600; // 100ms @ 16kHz
    this.outBuffer = new Int16Array(this.chunkSamples);
    this.outOffset = 0;
    this.sumSq = 0;
    this.phase = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;

    const ch0 = input[0];
    if (!ch0 || ch0.length === 0) return true;
    const ch1 = input.length > 1 ? input[1] : null;
    const frameLen = ch0.length;
    const ratio = sampleRate / this.targetRate;

    // Mix stereo/multi-channel to mono Float32
    const mono = new Float32Array(frameLen);
    if (ch1) {
      for (let i = 0; i < frameLen; i += 1) {
        mono[i] = 0.5 * (ch0[i] + ch1[i]);
      }
    } else {
      mono.set(ch0);
    }

    let pos = this.phase;
    while (pos < frameLen) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = mono[idx];
      const s1 = idx + 1 < frameLen ? mono[idx + 1] : s0;
      const sample = s0 + (s1 - s0) * frac;

      const clamped = Math.max(-1, Math.min(1, sample));
      const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
      this.outBuffer[this.outOffset] = int16;
      this.sumSq += int16 * int16;
      this.outOffset += 1;

      if (this.outOffset >= this.chunkSamples) {
        const rms = Math.round(Math.sqrt(this.sumSq / this.chunkSamples));
        const copy = this.outBuffer.slice(0);
        this.port.postMessage({ pcmBuffer: copy.buffer, rms }, [copy.buffer]);
        this.outOffset = 0;
        this.sumSq = 0;
      }

      pos += ratio;
    }

    this.phase = pos - frameLen;
    return true;
  }
}

registerProcessor('earsub-pcm-processor', EarSubPcmProcessor);
