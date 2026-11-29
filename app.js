import { SmartBrain } from './brain.js';
import { VoiceEngine, OrbVisualizer } from './voice.js';

const SETTINGS_KEY = 'voxmind_settings_v1';

const DEFAULT_SETTINGS = {
  mode: 'handsfree', // handsfree | single
  sttLang: 'en-US',
  autoListen: true,
  ttsMuted: false,
  voiceURI: '',
  rate: 1.05,
  pitch: 1.0,
  aiProvider: 'builtin', // builtin | openai | gemini
  apiBase: 'https://api.openai.com/v1',
  apiModel: '',
  apiKey: '',
};

function detectUserLang() {
  if (typeof navigator === 'undefined') return 'en-US';
  const nav = (navigator.language || '').toLowerCase();
  if (nav.startsWith('cs')) return 'cs-CZ';
  if (nav.startsWith('sk')) return 'sk-SK';
  if (nav.startsWith('de')) return 'de-DE';
  if (nav.startsWith('fr')) return 'fr-FR';
  if (nav.startsWith('es')) return 'es-ES';
  if (nav.startsWith('it')) return 'it-IT';
  if (nav.startsWith('pl')) return 'pl-PL';
  if (nav.startsWith('uk')) return 'uk-UA';
  return 'en-US';
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed) {
      return { ...DEFAULT_SETTINGS, ...parsed };
    }
    return { ...DEFAULT_SETTINGS, sttLang: detectUserLang() };
  } catch {
    return { ...DEFAULT_SETTINGS, sttLang: detectUserLang() };
  }
}

function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

const el = {
  brainBadgeText: document.getElementById('brainBadgeText'),
  muteTtsBtn: document.getElementById('muteTtsBtn'),
  clearChatBtn: document.getElementById('clearChatBtn'),
  settingsBtn: document.getElementById('settingsBtn'),
  modeHandsFree: document.getElementById('modeHandsFree'),
  modeSingleTurn: document.getElementById('modeSingleTurn'),
  activeTimersBar: document.getElementById('activeTimersBar'),
  micOrbBtn: document.getElementById('micOrbBtn'),
  visualizerCanvas: document.getElementById('visualizerCanvas'),
  stateLabel: document.getElementById('stateLabel'),
  liveTranscript: document.getElementById('liveTranscript'),
  stopSpeakBtn: document.getElementById('stopSpeakBtn'),
  sttSupportNote: document.getElementById('sttSupportNote'),
  chatMessages: document.getElementById('chatMessages'),
  memoryPill: document.getElementById('memoryPill'),
  textForm: document.getElementById('textForm'),
  textInput: document.getElementById('textInput'),
  settingsBackdrop: document.getElementById('settingsBackdrop'),
  settingsDrawer: document.getElementById('settingsDrawer'),
  closeSettingsBtn: document.getElementById('closeSettingsBtn'),
  sttLangSelect: document.getElementById('sttLangSelect'),
  autoListenToggle: document.getElementById('autoListenToggle'),
  ttsVoiceSelect: document.getElementById('ttsVoiceSelect'),
  ttsRateRange: document.getElementById('ttsRateRange'),
  ttsPitchRange: document.getElementById('ttsPitchRange'),
  rateValue: document.getElementById('rateValue'),
  pitchValue: document.getElementById('pitchValue'),
  testVoiceBtn: document.getElementById('testVoiceBtn'),
  aiProviderSelect: document.getElementById('aiProviderSelect'),
  externalApiFields: document.getElementById('externalApiFields'),
  apiBaseInput: document.getElementById('apiBaseInput'),
  apiModelInput: document.getElementById('apiModelInput'),
  apiKeyInput: document.getElementById('apiKeyInput'),
  notesList: document.getElementById('notesList'),
  revertBuiltinBtn: document.getElementById('revertBuiltinBtn'),
  doneDrawerBtn: document.getElementById('doneDrawerBtn'),
};

const settings = loadSettings();
const brain = new SmartBrain();
const voice = new VoiceEngine();
const visualizer = new OrbVisualizer(el.visualizerCanvas);

let uiState = 'idle'; // idle | listening | thinking | speaking
let userPausedLoop = false;
let timerIntervalId = null;

function setOrbState(state, statusText) {
  uiState = state;
  el.micOrbBtn.classList.remove('state-idle', 'state-listening', 'state-thinking', 'state-speaking');
  el.micOrbBtn.classList.add(`state-${state}`);
  visualizer.setMode(state);

  const defaultLabels = {
    idle: 'Tap the orb or press Space to speak',
    listening: 'Listening… speak naturally',
    thinking: 'Thinking…',
    speaking: 'Speaking… (tap orb to interrupt)',
  };
  el.stateLabel.textContent = statusText || defaultLabels[state];
  el.stopSpeakBtn.hidden = state !== 'speaking';
}

function appendMessage(role, text) {
  const wrapper = document.createElement('div');
  wrapper.className = `msg ${role}`;

  const meta = document.createElement('div');
  meta.className = 'msg-meta';
  const who = document.createElement('span');
  who.textContent = role === 'user' ? 'You' : 'VoxMind AI';
  const time = document.createElement('span');
  time.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  meta.append(who, time);

  if (role === 'assistant' && voice.ttsSupported) {
    const replay = document.createElement('button');
    replay.type = 'button';
    replay.className = 'speak-replay-btn';
    replay.textContent = '🔊 Speak';
    replay.addEventListener('click', () => speakReply(text, false));
    meta.appendChild(replay);
  }

  const bubble = document.createElement('div');
  bubble.className = 'msg-bubble';
  bubble.textContent = text;

  wrapper.append(meta, bubble);
  el.chatMessages.appendChild(wrapper);
  el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
}

function renderNotes() {
  const notes = brain.getNotes();
  el.memoryPill.textContent = `${notes.length} note${notes.length === 1 ? '' : 's'} saved`;
  el.notesList.innerHTML = '';

  if (notes.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'field-hint';
    empty.textContent = 'No saved notes yet. Say "Remember to buy groceries" to add one.';
    el.notesList.appendChild(empty);
    return;
  }

  notes.forEach((note, index) => {
    const row = document.createElement('div');
    row.className = 'note-item';
    const span = document.createElement('span');
    span.textContent = note.text;
    const del = document.createElement('button');
    del.type = 'button';
    del.title = 'Delete note';
    del.textContent = '✕';
    del.addEventListener('click', () => {
      brain.deleteNote(index);
      renderNotes();
    });
    row.append(span, del);
    el.notesList.appendChild(row);
  });
}

function formatRemaining(ms) {
  const totalSec = Math.ceil(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

function renderTimers() {
  const timers = brain.getActiveTimers();
  if (timers.length === 0) {
    el.activeTimersBar.hidden = true;
    el.activeTimersBar.innerHTML = '';
    if (timerIntervalId) {
      clearInterval(timerIntervalId);
      timerIntervalId = null;
    }
    return;
  }

  el.activeTimersBar.hidden = false;
  el.activeTimersBar.innerHTML = '';
  timers.forEach((t) => {
    const pill = document.createElement('span');
    pill.className = 'timer-pill';
    const label = document.createElement('span');
    label.textContent = `⏱ ${t.label}: ${formatRemaining(t.remainingMs)}`;
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = '✕';
    cancel.title = 'Cancel timer';
    cancel.addEventListener('click', () => brain.cancelTimer(t.id));
    pill.append(label, cancel);
    el.activeTimersBar.appendChild(pill);
  });

  if (!timerIntervalId) {
    timerIntervalId = setInterval(renderTimers, 1000);
  }
}

function populateVoices(voices) {
  el.ttsVoiceSelect.innerHTML = '';
  if (!voices || voices.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'System Default Voice';
    el.ttsVoiceSelect.appendChild(opt);
    return;
  }

  const langCode = (settings.sttLang || 'en').split('-')[0].toLowerCase();
  const matching = [];
  const others = [];

  voices.forEach((v) => {
    const vLang = (v.lang || '').toLowerCase().replace('_', '-');
    if (vLang.startsWith(langCode)) {
      matching.push(v);
    } else {
      others.push(v);
    }
  });

  const appendList = (list, parent) => {
    list.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = v.voiceURI;
      opt.textContent = `${v.name} (${v.lang})`;
      parent.appendChild(opt);
    });
  };

  if (matching.length > 0) {
    const groupRec = document.createElement('optgroup');
    groupRec.label = `★ Doporučeno pro ${settings.sttLang} (Recommended)`;
    appendList(matching, groupRec);
    el.ttsVoiceSelect.appendChild(groupRec);

    if (others.length > 0) {
      const groupOther = document.createElement('optgroup');
      groupOther.label = 'Ostatní hlasy (Other Voices)';
      appendList(others, groupOther);
      el.ttsVoiceSelect.appendChild(groupOther);
    }
  } else {
    appendList(voices, el.ttsVoiceSelect);
  }

  // Ensure current selection matches language if available
  const currentMatches = matching.some((v) => v.voiceURI === settings.voiceURI);
  if (!currentMatches && matching.length > 0) {
    const preferred =
      matching.find((v) => /natural|google|samantha|aria|jenny/i.test(v.name)) ||
      matching[0];
    settings.voiceURI = preferred.voiceURI;
    saveSettings(settings);
  }

  if (settings.voiceURI && voices.some((v) => v.voiceURI === settings.voiceURI)) {
    el.ttsVoiceSelect.value = settings.voiceURI;
  } else if (voices[0]) {
    settings.voiceURI = voices[0].voiceURI;
    el.ttsVoiceSelect.value = voices[0].voiceURI;
    saveSettings(settings);
  }
}

function syncSettingsUI() {
  el.modeHandsFree.classList.toggle('active', settings.mode === 'handsfree');
  el.modeSingleTurn.classList.toggle('active', settings.mode === 'single');
  el.muteTtsBtn.setAttribute('aria-pressed', String(settings.ttsMuted));
  el.muteTtsBtn.querySelector('.btn-label').textContent = settings.ttsMuted ? 'Voice Muted' : 'Voice On';

  el.sttLangSelect.value = settings.sttLang;
  el.autoListenToggle.checked = settings.autoListen;
  el.ttsRateRange.value = String(settings.rate);
  el.ttsPitchRange.value = String(settings.pitch);
  el.rateValue.textContent = `${Number(settings.rate).toFixed(2)}x`;
  el.pitchValue.textContent = Number(settings.pitch).toFixed(2);

  el.aiProviderSelect.value = settings.aiProvider;
  el.apiBaseInput.value = settings.apiBase;
  el.apiModelInput.value = settings.apiModel;
  el.apiKeyInput.value = settings.apiKey;
  el.externalApiFields.hidden = settings.aiProvider === 'builtin';

  if (settings.aiProvider === 'openai' && settings.apiKey) {
    el.brainBadgeText.textContent = `Connected: ${settings.apiModel || 'OpenAI API'}`;
  } else if (settings.aiProvider === 'gemini' && settings.apiKey) {
    el.brainBadgeText.textContent = `Connected: ${settings.apiModel || 'Gemini API'}`;
  } else {
    el.brainBadgeText.textContent = 'Built-in Smart AI';
  }
}

async function speakReply(text, allowAutoListen = true) {
  if (settings.ttsMuted || !voice.ttsSupported) {
    setOrbState('idle');
    return;
  }

  setOrbState('speaking');
  await voice.speak(text, {
    voiceURI: settings.voiceURI,
    rate: settings.rate,
    pitch: settings.pitch,
  });

  if (uiState === 'speaking') {
    setOrbState('idle');
  }

  if (
    allowAutoListen &&
    !userPausedLoop &&
    settings.mode === 'handsfree' &&
    settings.autoListen &&
    voice.sttSupported
  ) {
    setTimeout(() => {
      if (!voice.isListening && !voice.isSpeaking && !userPausedLoop) {
        voice.startListening(settings.sttLang);
      }
    }, 260);
  }
}

function applyBrainAction(action) {
  if (!action) return;
  if (action.type === 'notes_updated') {
    renderNotes();
  } else if (action.type === 'mute_tts') {
    settings.ttsMuted = Boolean(action.value);
    if (settings.ttsMuted) voice.stopSpeaking();
    saveSettings(settings);
    syncSettingsUI();
  } else if (action.type === 'adjust_rate') {
    settings.rate = Math.min(1.8, Math.max(0.6, Number((settings.rate + action.delta).toFixed(2))));
    saveSettings(settings);
    syncSettingsUI();
  } else if (action.type === 'stop_listening') {
    userPausedLoop = true;
    voice.stopListening();
  } else if (action.type === 'clear_chat') {
    el.chatMessages.innerHTML = '';
    brain.clearHistory();
  }
}

async function handleUserInput(text, fromVoice = false) {
  const trimmed = text.trim();
  if (!trimmed) return;

  el.liveTranscript.classList.remove('interim');
  el.liveTranscript.textContent = trimmed;
  appendMessage('user', trimmed);
  setOrbState('thinking');

  const result = await brain.respond(trimmed, settings);
  applyBrainAction(result.action);

  if (result.text) {
    appendMessage('assistant', result.text);
    const shouldAutoListen = fromVoice && result.action?.type !== 'stop_listening';
    await speakReply(result.text, shouldAutoListen);
  } else {
    setOrbState('idle');
  }
}

function toggleListening() {
  if (voice.isSpeaking) {
    userPausedLoop = true;
    voice.stopSpeaking();
    setOrbState('idle');
    return;
  }
  if (voice.isListening) {
    userPausedLoop = true;
    voice.stopListening();
    return;
  }
  userPausedLoop = false;
  voice.startListening(settings.sttLang);
}

// Voice engine callbacks
voice.callbacks.onVoicesLoaded = (voices) => populateVoices(voices);

voice.callbacks.onListeningChange = (listening) => {
  if (listening) {
    setOrbState('listening');
    el.liveTranscript.classList.add('interim');
    el.liveTranscript.textContent = 'Listening…';
  } else if (uiState === 'listening') {
    setOrbState('idle');
  }
};

voice.callbacks.onInterim = (interimText) => {
  el.liveTranscript.classList.add('interim');
  el.liveTranscript.textContent = interimText;
};

voice.callbacks.onFinal = (finalText) => {
  handleUserInput(finalText, true);
};

voice.callbacks.onSttError = (msg) => {
  el.liveTranscript.classList.remove('interim');
  el.liveTranscript.textContent = msg;
  setOrbState('idle');
};

// Brain timer callbacks
brain.onTimersChanged = () => renderTimers();
brain.onTimerExpired = (label) => {
  voice.audioCues.playTimerAlert();
  const alertMsg = `Timer complete: ${label}.`;
  appendMessage('assistant', alertMsg);
  speakReply(alertMsg, false);
};

// Event listeners
el.micOrbBtn.addEventListener('click', () => {
  voice.audioCues.ensureContext();
  toggleListening();
});
el.stopSpeakBtn.addEventListener('click', () => {
  userPausedLoop = true;
  voice.stopSpeaking();
  setOrbState('idle');
});

el.textForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const val = el.textInput.value.trim();
  if (!val) return;
  el.textInput.value = '';
  userPausedLoop = true;
  voice.stopListening();
  handleUserInput(val, false);
});

document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    const prompt = chip.getAttribute('data-prompt');
    if (prompt) handleUserInput(prompt, false);
  });
});

el.modeHandsFree.addEventListener('click', () => {
  settings.mode = 'handsfree';
  saveSettings(settings);
  syncSettingsUI();
});

el.modeSingleTurn.addEventListener('click', () => {
  settings.mode = 'single';
  saveSettings(settings);
  syncSettingsUI();
});

el.muteTtsBtn.addEventListener('click', () => {
  settings.ttsMuted = !settings.ttsMuted;
  if (settings.ttsMuted) voice.stopSpeaking();
  saveSettings(settings);
  syncSettingsUI();
});

el.clearChatBtn.addEventListener('click', () => {
  voice.stopSpeaking();
  el.chatMessages.innerHTML = '';
  brain.clearHistory();
  appendMessage('assistant', 'Conversation reset. Tap the orb or type whenever you are ready.');
});

// Settings drawer
function openSettings() {
  el.settingsBackdrop.hidden = false;
  el.settingsDrawer.hidden = false;
}

function closeSettings() {
  el.settingsBackdrop.hidden = true;
  el.settingsDrawer.hidden = true;
}

el.settingsBtn.addEventListener('click', openSettings);
el.closeSettingsBtn.addEventListener('click', closeSettings);
el.settingsBackdrop.addEventListener('click', closeSettings);
if (el.doneDrawerBtn) el.doneDrawerBtn.addEventListener('click', closeSettings);

if (el.revertBuiltinBtn) {
  el.revertBuiltinBtn.addEventListener('click', () => {
    settings.aiProvider = 'builtin';
    saveSettings(settings);
    syncSettingsUI();
  });
}

el.sttLangSelect.addEventListener('change', () => {
  settings.sttLang = el.sttLangSelect.value;
  saveSettings(settings);
  populateVoices(voice.voices);
});

el.autoListenToggle.addEventListener('change', () => {
  settings.autoListen = el.autoListenToggle.checked;
  saveSettings(settings);
});

el.ttsVoiceSelect.addEventListener('change', () => {
  settings.voiceURI = el.ttsVoiceSelect.value;
  saveSettings(settings);
});

el.ttsRateRange.addEventListener('input', () => {
  settings.rate = Number(el.ttsRateRange.value);
  el.rateValue.textContent = `${settings.rate.toFixed(2)}x`;
  saveSettings(settings);
});

el.ttsPitchRange.addEventListener('input', () => {
  settings.pitch = Number(el.ttsPitchRange.value);
  el.pitchValue.textContent = settings.pitch.toFixed(2);
  saveSettings(settings);
});

el.testVoiceBtn.addEventListener('click', () => {
  const isCs = (settings.sttLang || '').startsWith('cs');
  const sample = isCs
    ? 'Ahoj! Toto je VoxMind a zkouším nastavení tvého hlasu.'
    : 'Hello! This is VoxMind testing your selected voice and speech settings.';
  speakReply(sample, false);
});

el.aiProviderSelect.addEventListener('change', () => {
  settings.aiProvider = el.aiProviderSelect.value;
  saveSettings(settings);
  syncSettingsUI();
});

[el.apiBaseInput, el.apiModelInput, el.apiKeyInput].forEach((input) => {
  input.addEventListener('input', () => {
    settings.apiBase = el.apiBaseInput.value.trim();
    settings.apiModel = el.apiModelInput.value.trim();
    settings.apiKey = el.apiKeyInput.value.trim();
    saveSettings(settings);
    syncSettingsUI();
  });
});

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

  if (e.code === 'Escape') {
    if (!el.settingsDrawer.hidden) closeSettings();
    userPausedLoop = true;
    voice.stopSpeaking();
    voice.stopListening();
    setOrbState('idle');
    return;
  }

  if (e.code === 'Space' && !typing) {
    e.preventDefault();
    toggleListening();
  }
});

// Init
if (!voice.sttSupported) {
  el.sttSupportNote.hidden = false;
  el.sttSupportNote.textContent = 'Note: Your browser does not support Web Speech STT. Use Chrome/Edge for voice input, or type below (TTS still works).';
}

syncSettingsUI();
populateVoices(voice.refreshVoices());
renderNotes();
visualizer.start(() => voice.getAudioEnergy());

appendMessage(
  'assistant',
  'Welcome to VoxMind! Tap the glowing orb (or press Space) to talk with me using Speech-to-Text, and I will reply with Text-to-Speech. Try asking me to calculate math, convert units, start a timer, or save a note.'
);
