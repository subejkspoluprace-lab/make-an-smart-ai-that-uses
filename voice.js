/**
 * VoxMind Voice Engine
 * Handles Speech-to-Text (Web Speech Recognition),
 * Text-to-Speech (chunked SpeechSynthesis queue), and Canvas Audio Visualization.
 */

export class VoiceEngine {
  constructor() {
    const RecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
    this.sttSupported = Boolean(RecognitionCtor);
    this.ttsSupported = Boolean('speechSynthesis' in window && 'SpeechSynthesisUtterance' in window);

    this.RecognitionCtor = RecognitionCtor || null;
    this.recognition = null;
    this.isListening = false;
    this.isSpeaking = false;
    this.speechToken = 0;

    this.voices = [];
    this.audioCtx = null;
    this.analyser = null;
    this.micStream = null;
    this.freqData = null;

    this.callbacks = {
      onInterim: null,
      onFinal: null,
      onListeningChange: null,
      onSpeakingChange: null,
      onSttError: null,
      onVoicesLoaded: null,
    };

    this.audioCues = new AudioCueManager();

    if (this.ttsSupported) {
      this.refreshVoices();
      window.speechSynthesis.addEventListener('voiceschanged', () => this.refreshVoices());
    }
  }

  refreshVoices() {
    if (!this.ttsSupported) return [];
    const loaded = window.speechSynthesis.getVoices();
    if (loaded.length > 0) {
      this.voices = loaded;
      this.callbacks.onVoicesLoaded?.(this.voices);
    }
    return this.voices;
  }

  async startMicVisualizer() {
    if (this.analyser || !navigator.mediaDevices?.getUserMedia) return;
    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.audioCtx = new AudioCtx();
      const source = this.audioCtx.createMediaStreamSource(this.micStream);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 64;
      source.connect(this.analyser);
      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
    } catch {
      // Visualizer is optional; STT can still proceed independently
    }
  }

  stopMicVisualizer() {
    if (this.micStream) {
      this.micStream.getTracks().forEach((track) => track.stop());
      this.micStream = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.analyser = null;
    this.freqData = null;
  }

  getAudioEnergy() {
    if (this.analyser && this.freqData && this.isListening) {
      this.analyser.getByteFrequencyData(this.freqData);
      let sum = 0;
      for (let i = 0; i < this.freqData.length; i++) sum += this.freqData[i];
      return Math.min(1, sum / (this.freqData.length * 140));
    }
    return 0;
  }

  startListening(lang = 'en-US') {
    if (!this.sttSupported) {
      this.callbacks.onSttError?.('Speech recognition is not supported in this browser. You can still type below.');
      return false;
    }
    if (this.isListening) return true;

    // Barge-in: stop AI speaking if user taps mic
    this.stopSpeaking();

    const rec = new this.RecognitionCtor();
    rec.lang = lang;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    let finalTranscript = '';

    rec.onstart = () => {
      this.isListening = true;
      this.audioCues.playMicStart();
      this.callbacks.onListeningChange?.(true);
      this.startMicVisualizer();
    };

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        if (res.isFinal) {
          finalTranscript += res[0].transcript;
        } else {
          interim += res[0].transcript;
        }
      }
      if (interim) {
        this.callbacks.onInterim?.(interim.trim());
      }
    };

    rec.onerror = (event) => {
      if (event.error === 'aborted') return;
      if (event.error === 'no-speech') {
        this.callbacks.onSttError?.('No speech detected. Tap the orb to try again.');
      } else if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        this.callbacks.onSttError?.('Microphone permission denied. Allow mic access or type below.');
      } else {
        this.callbacks.onSttError?.(`Speech recognition error: ${event.error}`);
      }
    };

    rec.onend = () => {
      this.isListening = false;
      this.recognition = null;
      this.stopMicVisualizer();
      this.callbacks.onListeningChange?.(false);

      const text = finalTranscript.trim();
      if (text) {
        this.callbacks.onFinal?.(text);
      }
    };

    this.recognition = rec;
    try {
      rec.start();
      return true;
    } catch (err) {
      this.recognition = null;
      this.isListening = false;
      this.callbacks.onSttError?.(`Could not start microphone: ${err.message}`);
      return false;
    }
  }

  stopListening() {
    if (this.recognition && this.isListening) {
      try {
        this.recognition.stop();
      } catch {
        // Ignore stop race conditions
      }
    }
  }

  cleanTextForSpeech(text) {
    return text
      .replace(/```[\s\S]*?```/g, 'Code block omitted.')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/[*_~#>]/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
  }

  splitIntoChunks(text, maxLen = 180) {
    const sentences = text.match(/[^.!?]+[.!?]*\s*/g) || [text];
    const chunks = [];
    let current = '';

    for (const sentence of sentences) {
      if ((current + sentence).length <= maxLen) {
        current += sentence;
      } else {
        if (current.trim()) chunks.push(current.trim());
        if (sentence.length <= maxLen) {
          current = sentence;
        } else {
          // Split overly long sentence on commas or words
          const words = sentence.split(/\s+/);
          let part = '';
          for (const w of words) {
            if ((part + ' ' + w).trim().length > maxLen) {
              if (part) chunks.push(part);
              part = w;
            } else {
              part = (part + ' ' + w).trim();
            }
          }
          current = part;
        }
      }
    }
    if (current.trim()) chunks.push(current.trim());
    return chunks;
  }

  speak(text, options = {}) {
    if (!this.ttsSupported) return Promise.resolve();
    const cleaned = this.cleanTextForSpeech(text);
    if (!cleaned) return Promise.resolve();

    this.stopSpeaking();
    const token = ++this.speechToken;
    const chunks = this.splitIntoChunks(cleaned);

    const selectedVoice = this.voices.find((v) => v.voiceURI === options.voiceURI) || null;
    const rate = options.rate ?? 1.05;
    const pitch = options.pitch ?? 1.0;

    return new Promise((resolve) => {
      let idx = 0;

      const finish = () => {
        if (token === this.speechToken) {
          this.isSpeaking = false;
          this.callbacks.onSpeakingChange?.(false);
        }
        resolve();
      };

      const speakNext = () => {
        if (token !== this.speechToken || idx >= chunks.length) {
          finish();
          return;
        }

        const utterance = new SpeechSynthesisUtterance(chunks[idx++]);
        if (selectedVoice) utterance.voice = selectedVoice;
        utterance.rate = rate;
        utterance.pitch = pitch;

        utterance.onstart = () => {
          if (token === this.speechToken && !this.isSpeaking) {
            this.isSpeaking = true;
            this.callbacks.onSpeakingChange?.(true);
          }
        };

        utterance.onend = () => speakNext();
        utterance.onerror = () => finish();

        window.speechSynthesis.speak(utterance);
      };

      speakNext();
    });
  }

  stopSpeaking() {
    this.speechToken += 1;
    if (this.ttsSupported && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
      window.speechSynthesis.cancel();
    }
    if (this.isSpeaking) {
      this.isSpeaking = false;
      this.callbacks.onSpeakingChange?.(false);
    }
  }
}

export class OrbVisualizer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.phase = 0;
    this.mode = 'idle'; // idle | listening | thinking | speaking
    this.getEnergy = () => 0;
    this.rafId = null;
  }

  setMode(mode) {
    this.mode = mode;
  }

  start(energyProvider) {
    this.getEnergy = energyProvider;
    const render = () => {
      this.draw();
      this.rafId = requestAnimationFrame(render);
    };
    this.rafId = requestAnimationFrame(render);
  }

  draw() {
    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;
    const cx = w / 2;
    const cy = h / 2;

    ctx.clearRect(0, 0, w, h);

    this.phase += this.mode === 'thinking' ? 0.08 : 0.04;

    const liveEnergy = this.mode === 'listening'
      ? Math.max(0.12, this.getEnergy())
      : this.mode === 'speaking'
        ? 0.25 + 0.18 * Math.abs(Math.sin(this.phase * 2.1))
        : this.mode === 'thinking'
          ? 0.16
          : 0.05;

    const baseRadius = 86;
    const points = 64;

    ctx.beginPath();
    for (let i = 0; i <= points; i++) {
      const angle = (i / points) * Math.PI * 2;
      const wave1 = Math.sin(angle * 4 + this.phase * 2) * (10 * liveEnergy);
      const wave2 = Math.cos(angle * 7 - this.phase * 1.5) * (6 * liveEnergy);
      const r = baseRadius + wave1 + wave2;
      const x = cx + Math.cos(angle) * r;
      const y = cy + Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();

    const colorMap = {
      idle: 'rgba(56, 189, 248, 0.28)',
      listening: 'rgba(34, 211, 238, 0.72)',
      thinking: 'rgba(167, 139, 250, 0.7)',
      speaking: 'rgba(52, 211, 153, 0.75)',
    };

    ctx.strokeStyle = colorMap[this.mode] || colorMap.idle;
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }
}

export class AudioCueManager {
  constructor() {
    this.ctx = null;
    this.enabled = true;
  }

  ensureContext() {
    if (!this.ctx && typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext)) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playTone(freq, duration = 0.1, type = 'sine', gainVal = 0.12, delay = 0) {
    if (!this.enabled || typeof window === 'undefined') return;
    try {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const startTime = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freq, startTime);

      gain.gain.setValueAtTime(0.0001, startTime);
      gain.gain.exponentialRampToValueAtTime(gainVal, startTime + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(startTime);
      osc.stop(startTime + duration + 0.04);
    } catch {
      // Audio context might be restricted
    }
  }

  playMicStart() {
    this.playTone(480, 0.08, 'sine', 0.1, 0);
    this.playTone(720, 0.11, 'sine', 0.1, 0.07);
  }

  playMicStop() {
    this.playTone(560, 0.07, 'sine', 0.08, 0);
    this.playTone(370, 0.09, 'sine', 0.08, 0.06);
  }

  playTimerAlert() {
    for (let i = 0; i < 3; i++) {
      const offset = i * 0.26;
      this.playTone(880, 0.09, 'sine', 0.16, offset);
      this.playTone(1174, 0.12, 'triangle', 0.14, offset + 0.08);
    }
  }
}
