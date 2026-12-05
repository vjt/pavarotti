"use strict";
// voce — RNNoise in the audio thread: the microphone, denoised, before the page's detector and its recording, so
// the transcriber gets the cleaned audio too. The binaries in rnnoise/ are RNNoise (BSD-3-Clause, COPYING there)
// as built to WebAssembly by @shiguredo/rnnoise-wasm 2022.2.0, with and without SIMD; the page picks one, fetches
// it and hands it over (a worklet has no fetch), and runs this on a 48 kHz context only: the model's one rate.
// RNNoise takes frames of 480 samples (10 ms), scaled as 16-bit: the output is 20 ms late, its frame and ours.
// Channel 0 is the audio; channel 1 is RNNoise's voice probability, held for each frame, so the page counts speech
// in step with the samples (within 10 ms). Every STATS frames the port gets {mean, max}: what a frame took, in ms,
// on this device. If the binary does not load, the microphone goes through untouched and the port says why.
const N = 480;
const STATS = 500;  // 5 s
const clock = globalThis.performance ? () => performance.now() : () => Date.now();

registerProcessor("rnnoise", class extends AudioWorkletProcessor {
  constructor(opts) {
    super();
    this.k = 0; this.vad = 0; this.n = 0; this.sum = 0; this.max = 0;
    try {
      let mem;
      // What the build imports from emscripten's runtime. Each returns a number: anything else is converted
      // to one, and a typed array over the whole memory turns into a string of all its bytes first.
      const env = {
        emscripten_memcpy_big: (d, s, n) => { new Uint8Array(mem.buffer).copyWithin(d, s, s + n); return d; },
        emscripten_resize_heap: (size) => {
          try { mem.grow((size - mem.buffer.byteLength + 65535) >>> 16); return 1; } catch { return 0; }
        },
        __assert_fail: () => { throw new Error("rnnoise: assertion"); },
      };
      const w = new WebAssembly.Instance(new WebAssembly.Module(opts.processorOptions.wasm), { env }).exports;
      mem = w.memory;
      w.emscripten_stack_init();
      w.__wasm_call_ctors();
      this.st = w.rnnoise_create(0);
      this.ip = w.malloc(N * 4);
      this.op = w.malloc(N * 4);
      this.w = w;
      this.views();
      this.port.postMessage({ ready: true, clock: globalThis.performance ? "perf" : "date" });
    } catch (err) {
      this.port.postMessage({ error: `${err.name}: ${err.message}` });
    }
  }

  views() {  // a memory that grows leaves the old views empty
    this.in = new Float32Array(this.w.memory.buffer, this.ip, N);
    this.out = new Float32Array(this.w.memory.buffer, this.op, N);
  }

  process(inputs, outputs) {
    const x = inputs[0][0], [y, v] = outputs[0];
    if (!x) return true;  // no microphone connected now
    if (!this.w) { y.set(x); return true; }
    if (!this.in.length) this.views();
    for (let i = 0; i < x.length; i++) {
      y[i] = this.out[this.k] / 32768;
      v[i] = this.vad;
      this.in[this.k] = x[i] * 32768;
      if (++this.k === N) { this.k = 0; this.frame(); }
    }
    return true;
  }

  frame() {
    const t = clock();
    this.vad = this.w.rnnoise_process_frame(this.st, this.op, this.ip);
    const ms = clock() - t;
    this.sum += ms;
    if (ms > this.max) this.max = ms;
    if (++this.n === STATS) {
      this.port.postMessage({ mean: this.sum / STATS, max: this.max });
      this.n = this.sum = this.max = 0;
    }
  }
});
