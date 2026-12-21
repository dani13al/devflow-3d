export type AmbientMode = 'off' | 'brown' | 'rain' | 'binaural';

class FocusAudioEngine {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private sources: AudioNode[] = [];
  private currentMode: AmbientMode = 'off';

  private ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  stop() {
    for (const node of this.sources) {
      try {
        if ('stop' in node && typeof (node as OscillatorNode).stop === 'function') {
          (node as OscillatorNode).stop();
        }
        node.disconnect();
      } catch {
        // Ignore already stopped nodes
      }
    }
    this.sources = [];
    if (this.gainNode) {
      try {
        this.gainNode.disconnect();
      } catch {
        // noop
      }
      this.gainNode = null;
    }
    this.currentMode = 'off';
  }

  setMode(mode: AmbientMode, volume = 0.25) {
    if (mode === this.currentMode) return;
    this.stop();
    if (mode === 'off') return;
    const ctx = this.ensureContext();
    const master = ctx.createGain();
    master.gain.setValueAtTime(Math.max(0.02, Math.min(0.6, volume)), ctx.currentTime);
    master.connect(ctx.destination);
    this.gainNode = master;
    this.currentMode = mode;

    if (mode === 'brown' || mode === 'rain') {
      const bufferSize = 2 * ctx.sampleRate;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        if (mode === 'brown') {
          output[i] = (lastOut + 0.02 * white) / 1.02;
          lastOut = output[i];
          output[i] *= 2.4;
        } else {
          output[i] = white * 0.45;
        }
      }
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuffer;
      noise.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = mode === 'brown' ? 'lowpass' : 'bandpass';
      filter.frequency.value = mode === 'brown' ? 320 : 1200;
      filter.Q.value = mode === 'brown' ? 0.8 : 0.45;

      noise.connect(filter);
      filter.connect(master);
      noise.start();
      this.sources.push(noise, filter);
    } else if (mode === 'binaural') {
      const leftOsc = ctx.createOscillator();
      const rightOsc = ctx.createOscillator();
      const leftPan = ctx.createStereoPanner();
      const rightPan = ctx.createStereoPanner();
      leftOsc.type = 'sine';
      rightOsc.type = 'sine';
      leftOsc.frequency.value = 180;
      rightOsc.frequency.value = 194; // 14 Hz beta focus beat
      leftPan.pan.value = -0.8;
      rightPan.pan.value = 0.8;

      const softGain = ctx.createGain();
      softGain.gain.value = 0.3;

      leftOsc.connect(leftPan);
      rightOsc.connect(rightPan);
      leftPan.connect(softGain);
      rightPan.connect(softGain);
      softGain.connect(master);

      leftOsc.start();
      rightOsc.start();
      this.sources.push(leftOsc, rightOsc, leftPan, rightPan, softGain);
    }
  }

  setVolume(volume: number) {
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setTargetAtTime(Math.max(0, Math.min(0.6, volume)), this.ctx.currentTime, 0.08);
    }
  }

  playChime() {
    try {
      const ctx = this.ensureContext();
      const now = ctx.currentTime;
      const notes = [523.25, 659.25, 783.99];
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + i * 0.11);
        g.gain.setValueAtTime(0.001, now + i * 0.11);
        g.gain.exponentialRampToValueAtTime(0.14, now + i * 0.11 + 0.04);
        g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.11 + 0.9);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now + i * 0.11);
        osc.stop(now + i * 0.11 + 0.95);
      });
    } catch {
      // Audio playback blocked by browser policy
    }
  }
}

export const focusAudio = new FocusAudioEngine();
