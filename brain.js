/**
 * VoxMind Smart AI Engine
 * Provides built-in multi-turn reasoning, safe math & unit conversion,
 * timers, persistent notes, voice command handling, and optional external LLM APIs.
 */

const NOTES_STORAGE_KEY = 'voxmind_notes_v1';
const MEMORY_STORAGE_KEY = 'voxmind_memory_v1';

// Safe recursive-descent arithmetic evaluator (no eval / Function).
function evaluateMathExpression(raw) {
  const expr = raw
    .toLowerCase()
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/\bpi\b/g, String(Math.PI))
    .replace(/\be\b/g, String(Math.E))
    .trim();

  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      let dots = 0;
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        if (expr[i] === '.') dots += 1;
        if (dots > 1) return null;
        numStr += expr[i];
        i += 1;
      }
      const value = Number(numStr);
      if (!Number.isFinite(value)) return null;
      tokens.push({ type: 'num', value });
      continue;
    }
    if (/[a-z]/.test(ch)) {
      let ident = '';
      while (i < expr.length && /[a-z]/.test(expr[i])) {
        ident += expr[i];
        i += 1;
      }
      tokens.push({ type: 'ident', value: ident });
      continue;
    }
    if ('+-*/^()%'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    return null;
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const functions = {
    sqrt: (x) => (x < 0 ? NaN : Math.sqrt(x)),
    sin: (x) => Math.sin(x),
    cos: (x) => Math.cos(x),
    tan: (x) => Math.tan(x),
    abs: (x) => Math.abs(x),
    log: (x) => (x <= 0 ? NaN : Math.log10(x)),
    ln: (x) => (x <= 0 ? NaN : Math.log(x)),
    round: (x) => Math.round(x),
    floor: (x) => Math.floor(x),
    ceil: (x) => Math.ceil(x),
  };

  function parseExpression() {
    let left = parseTerm();
    if (left === null) return null;
    while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parsePower();
    if (left === null) return null;
    while (peek()?.type === 'op' && (peek().value === '*' || peek().value === '/' || peek().value === '%')) {
      const op = consume().value;
      const right = parsePower();
      if (right === null) return null;
      if (op === '*') left *= right;
      else if (op === '/') {
        if (right === 0) return NaN;
        left /= right;
      } else left %= right;
    }
    return left;
  }

  function parsePower() {
    let base = parseUnary();
    if (base === null) return null;
    if (peek()?.type === 'op' && peek().value === '^') {
      consume();
      const exp = parsePower();
      if (exp === null) return null;
      base = Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary() {
    if (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const val = parseUnary();
      if (val === null) return null;
      return op === '-' ? -val : val;
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const tok = peek();
    if (!tok) return null;
    if (tok.type === 'num') {
      consume();
      return tok.value;
    }
    if (tok.type === 'ident' && functions[tok.value]) {
      const fn = functions[consume().value];
      if (peek()?.type !== 'op' || peek().value !== '(') return null;
      consume();
      const arg = parseExpression();
      if (arg === null || peek()?.type !== 'op' || peek().value !== ')') return null;
      consume();
      return fn(arg);
    }
    if (tok.type === 'op' && tok.value === '(') {
      consume();
      const val = parseExpression();
      if (val === null || peek()?.type !== 'op' || peek().value !== ')') return null;
      consume();
      return val;
    }
    return null;
  }

  if (tokens.length === 0) return null;
  const result = parseExpression();
  if (pos !== tokens.length || result === null || !Number.isFinite(result)) return null;
  return Number(result.toPrecision(12));
}

function tryNaturalMath(text) {
  const lower = text.toLowerCase().trim();

  // Percentage: "15% of 240" or "15 procent z 240"
  const pctEn = lower.match(/(-?\d+(?:\.\d+)?)\s*(?:%|percent)\s+of\s+(-?\d+(?:\.\d+)?)/);
  if (pctEn) {
    const pct = Number(pctEn[1]);
    const total = Number(pctEn[2]);
    const res = Number(((pct / 100) * total).toPrecision(10));
    return `${pct}% of ${total} is ${res}.`;
  }
  const pctCs = lower.match(/(-?\d+(?:\.\d+)?)\s*(?:%|procent(?:a)?)\s+z\s+(-?\d+(?:\.\d+)?)/);
  if (pctCs) {
    const pct = Number(pctCs[1]);
    const total = Number(pctCs[2]);
    const res = Number(((pct / 100) * total).toPrecision(10));
    return `${pct}% z ${total} je ${res}.`;
  }

  // Spoken math normalization
  let normalized = lower
    .replace(/^(?:what is|what's|calculate|compute|solve|evaluate|kolik je|spočítej|spočti|vypočítej)\s+(?:the\s+)?/i, '')
    .replace(/\b(?:the\s+)?square root of\s+(-?\d+(?:\.\d+)?)/g, 'sqrt($1)')
    .replace(/\b(?:druhá\s+)?odmocnina\s+z(?:e)?\s+(-?\d+(?:\.\d+)?)/g, 'sqrt($1)')
    .replace(/\bplus\b/g, '+')
    .replace(/\bminus\b|\bmínus\b/g, '-')
    .replace(/\btimes\b|\bmultiplied by\b|\bkrát\b/g, '*')
    .replace(/\bdivided by\b|\bover\b|\bděleno\b|\blomeno\b/g, '/')
    .replace(/\bto the power of\b|\braised to\b/g, '^')
    .replace(/\bna druhou\b/g, '^2')
    .replace(/\bna třetí\b/g, '^3')
    .replace(/\bmodulo\b|\bmod\b/g, '%')
    .replace(/[?!]+$/g, '')
    .trim();

  if (/[0-9]/.test(normalized) && /[+\-*/^%()]|\bsqrt\(|\bsin\(|\bcos\(|\btan\(|\blog\(/.test(normalized)) {
    const result = evaluateMathExpression(normalized);
    if (result !== null) {
      if (/[áčďéěíňóřšťúůýž]|kolik|z\s+\d/i.test(lower)) {
        return `Výsledek je ${result}.`;
      }
      return `${normalized} equals ${result}.`;
    }
  }
  return null;
}

const UNIT_GROUPS = {
  length: {
    m: 1, meter: 1, meters: 1, metre: 1, metres: 1, metr: 1, metrů: 1, metry: 1,
    km: 1000, kilometer: 1000, kilometers: 1000, kilometre: 1000, kilometres: 1000, kilometr: 1000, kilometrů: 1000, kilometry: 1000,
    cm: 0.01, centimeter: 0.01, centimeters: 0.01, centimetr: 0.01, centimetrů: 0.01,
    mm: 0.001, millimeter: 0.001, millimeters: 0.001, milimetr: 0.001, milimetrů: 0.001,
    mi: 1609.344, mile: 1609.344, miles: 1609.344, míle: 1609.344, mílí: 1609.344,
    ft: 0.3048, foot: 0.3048, feet: 0.3048, stop: 0.3048, stopy: 0.3048,
    in: 0.0254, inch: 0.0254, inches: 0.0254, palců: 0.0254, palce: 0.0254,
    yd: 0.9144, yard: 0.9144, yards: 0.9144,
  },
  weight: {
    g: 1, gram: 1, grams: 1, gramů: 1, gramy: 1,
    kg: 1000, kilogram: 1000, kilograms: 1000, kilo: 1000, kilogramů: 1000, kila: 1000,
    lb: 453.59237, lbs: 453.59237, pound: 453.59237, pounds: 453.59237, liber: 453.59237, libry: 453.59237,
    oz: 28.3495231, ounce: 28.3495231, ounces: 28.3495231,
  },
  speed: {
    'm/s': 1, mps: 1,
    'km/h': 1 / 3.6, kph: 1 / 3.6, kmh: 1 / 3.6,
    mph: 0.44704,
  },
  data: {
    b: 1, byte: 1, bytes: 1, bajtů: 1,
    kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4,
  },
};

function normalizeTempUnit(u) {
  const s = u.toLowerCase();
  if (['c', 'celsius', 'centigrade', 'celsia'].includes(s)) return 'C';
  if (['f', 'fahrenheit'].includes(s)) return 'F';
  if (['k', 'kelvin'].includes(s)) return 'K';
  return null;
}

function tryUnitConversion(text) {
  const match = text
    .toLowerCase()
    .match(/(?:convert|převeď\s+)?(-?\d+(?:\.\d+)?)\s*°?\s*([a-záčďéěíňóřšťúůýž/]+)\s+(?:to|in|into|na|do)\s+°?\s*([a-záčďéěíňóřšťúůýž/]+)/i);
  if (!match) return null;

  const value = Number(match[1]);
  const fromRaw = match[2].toLowerCase();
  const toRaw = match[3].toLowerCase();
  const isCs = /[áčďéěíňóřšťúůýž]|převeď|na|do/i.test(text);

  // Temperature check
  const tFrom = normalizeTempUnit(fromRaw);
  const tTo = normalizeTempUnit(toRaw);
  if (tFrom && tTo) {
    let celsius = value;
    if (tFrom === 'F') celsius = (value - 32) * (5 / 9);
    else if (tFrom === 'K') celsius = value - 273.15;

    let out = celsius;
    if (tTo === 'F') out = celsius * (9 / 5) + 32;
    else if (tTo === 'K') out = celsius + 273.15;

    const rounded = Number(out.toFixed(2));
    return isCs
      ? `${value}°${tFrom} je ${rounded}°${tTo}.`
      : `${value}°${tFrom} is ${rounded}°${tTo}.`;
  }

  for (const group of Object.values(UNIT_GROUPS)) {
    if (fromRaw in group && toRaw in group) {
      const base = value * group[fromRaw];
      const converted = base / group[toRaw];
      const rounded = Number(converted.toPrecision(6));
      return isCs
        ? `${value} ${fromRaw} je přibližně ${rounded} ${toRaw}.`
        : `${value} ${fromRaw} is approximately ${rounded} ${toRaw}.`;
    }
  }
  return null;
}

const KNOWLEDGE_TOPICS = [
  {
    id: 'tts_stt',
    keywords: ['tts', 'stt', 'speech synthesis', 'speech recognition', 'voice work', 'how do you hear', 'how do you speak'],
    summary:
      'Speech-to-Text converts your microphone audio into text using browser speech recognition, while Text-to-Speech turns my reply back into natural spoken audio using Speech Synthesis.',
    more:
      'Under the hood, the Web Speech API streams acoustic features for real-time interim captions, then passes the finalized transcript to my reasoning engine. When I respond, long replies are split into clean sentence chunks so speech synthesis stays responsive without cutting out.',
    example:
      'For instance, when you say "convert 10 miles to km", STT captures your words live, my unit converter computes 16.0934 km, and TTS speaks the result back immediately.',
  },
  {
    id: 'ai_basics',
    keywords: ['machine learning', 'neural network', 'how ai works', 'large language model', 'llm', 'transformer'],
    summary:
      'Modern AI systems learn statistical patterns from massive datasets using layered neural networks. Language models predict the most helpful next tokens based on context and instructions.',
    more:
      'Transformers use an attention mechanism that weighs how every word relates to every other word in a prompt. That allows the model to preserve context across multi-turn conversations, code, and reasoning steps.',
    example:
      'For example, in "The trophy did not fit in the suitcase because it was too big", attention links "it" to "trophy" rather than "suitcase".',
  },
  {
    id: 'productivity',
    keywords: ['focus', 'procrastinat', 'productive', 'pomodoro', 'time management', 'study tip'],
    summary:
      'The most reliable way to build momentum is narrowing to one concrete 20-minute block with a clear finish line, rather than planning an entire marathon.',
    more:
      'Try the 25/5 Pomodoro cadence: pick one task, close unrelated tabs, work for 25 minutes, and take a 5-minute reset. You can also ask me to set a timer right now.',
    example:
      'Say "Set a timer for 25 minutes" or "Remember to finish the draft" and I will track it for you.',
  },
  {
    id: 'algorithms',
    keywords: ['big o', 'binary search', 'recursion', 'data structure', 'algorithm', 'hash map'],
    summary:
      'Good algorithms reduce wasted work: hash maps give near-instant O(1) lookups, while binary search cuts sorted search spaces in half each step for O(log n) speed.',
    more:
      'Choosing the right data structure usually matters more than micro-optimizing loops. Arrays excel at indexed scans, sets handle uniqueness, queues manage order, and trees keep data sorted dynamically.',
    example:
      'In a phone book of 1 million sorted names, linear scan can take 1,000,000 checks, whereas binary search finds any name in at most 20 steps.',
  },
  {
    id: 'sleep_health',
    keywords: ['sleep', 'tired', 'energy', 'focus better', 'morning routine'],
    summary:
      'Consistent wake times, bright morning light, and avoiding caffeine 8 to 10 hours before bed do more for energy than almost any supplement.',
    more:
      'Your circadian rhythm anchors to the first bright light you see after waking and dims naturally when screens and overhead lights stay low an hour before sleep.',
    example:
      'A simple reset is getting 10 minutes of outdoor light in the morning and setting a wind-down timer 45 minutes before bed.',
  },
];

const JOKES = [
  'Why do programmers prefer dark mode? Because light attracts bugs.',
  'I asked my smart speaker for a joke about latency... It is still buffering.',
  'Why did the developer go broke? Because they used up all their cache.',
  'There are 10 types of people in the world: those who understand binary, and those who do not.',
];

const RIDDLES = [
  {
    riddle: 'I have keys but no locks. I have space but no room. You can enter, but you cannot go outside. What am I?',
    answer: 'A keyboard.',
  },
  {
    riddle: 'The more of this there is, the less you see. What is it?',
    answer: 'Darkness.',
  },
  {
    riddle: 'What gets wetter and wetter the more it dries?',
    answer: 'A towel.',
  },
  {
    riddle: 'What has to be broken before you can use it?',
    answer: 'An egg.',
  },
];

const STORIES = [
  'Deep in the observatory, an astronomer caught a repeating radio sequence from a distant galaxy. When deciphered, it was not mathematics, but a song echoing the sound of falling rain.',
  'A clockmaker in Prague built a pocket watch with an extra hand that only moved when its bearer made someone smile. Over decades, it became the most wound watch in the city.',
  'An explorer found an ancient stone door high in the misty mountains. When they whispered the secret word learned from forgotten scrolls, the mountain replied in kind: "Welcome home."',
];

const QUOTES = [
  '"The future depends on what you do today." — Mahatma Gandhi',
  '"It always seems impossible until it is done." — Nelson Mandela',
  '"Simplicity is the soul of efficiency." — Austin Freeman',
  '"Do not wait to strike till the iron is hot; but make it hot by striking." — William Butler Yeats',
];

const CAPITALS = {
  france: 'Paris',
  germany: 'Berlin',
  japan: 'Tokyo',
  italy: 'Rome',
  spain: 'Madrid',
  canada: 'Ottawa',
  australia: 'Canberra',
  'united states': 'Washington, D.C.',
  usa: 'Washington, D.C.',
  brazil: 'Brasília',
  india: 'New Delhi',
  china: 'Beijing',
  mexico: 'Mexico City',
  'south korea': 'Seoul',
  'united kingdom': 'London',
  uk: 'London',
  england: 'London',
  egypt: 'Cairo',
  greece: 'Athens',
  portugal: 'Lisbon',
  netherlands: 'Amsterdam',
  sweden: 'Stockholm',
  norway: 'Oslo',
  switzerland: 'Bern',
  ireland: 'Dublin',
  'new zealand': 'Wellington',
  argentina: 'Buenos Aires',
};

const TRANSLATIONS = {
  hello: {
    spanish: 'hola',
    french: 'bonjour',
    german: 'hallo',
    italian: 'ciao',
    japanese: 'konnichiwa (こんにちは)',
    portuguese: 'olá',
    chinese: 'nǐ hǎo (你好)',
  },
  'good morning': {
    spanish: 'buenos días',
    french: 'bonjour',
    german: 'guten Morgen',
    italian: 'buongiorno',
    japanese: 'ohayō gozaimasu (おはようございます)',
    portuguese: 'bom dia',
    chinese: 'zǎoshang hǎo (早上好)',
  },
  'thank you': {
    spanish: 'gracias',
    french: 'merci',
    german: 'danke',
    italian: 'grazie',
    japanese: 'arigatō (ありがとう)',
    portuguese: 'obrigado',
    chinese: 'xièxiè (谢谢)',
  },
  thanks: {
    spanish: 'gracias',
    french: 'merci',
    german: 'danke',
    italian: 'grazie',
    japanese: 'arigatō (ありがとう)',
    portuguese: 'obrigado',
    chinese: 'xièxiè (谢谢)',
  },
  goodbye: {
    spanish: 'adiós',
    french: 'au revoir',
    german: 'auf Wiedersehen',
    italian: 'arrivederci',
    japanese: 'sayōnara (さようなら)',
    portuguese: 'adeus',
    chinese: 'zàijiàn (再见)',
  },
  bye: {
    spanish: 'adiós',
    french: 'au revoir',
    german: 'tschüss',
    italian: 'ciao',
    japanese: 'ja ne (じゃあね)',
    portuguese: 'tchau',
    chinese: 'zàijiàn (再见)',
  },
  please: {
    spanish: 'por favor',
    french: 's\'il vous plaît',
    german: 'bitte',
    italian: 'per favore',
    japanese: 'onegaishimasu (お願いします)',
    portuguese: 'por favor',
    chinese: 'qǐng (请)',
  },
  'how are you': {
    spanish: '¿cómo estás?',
    french: 'comment allez-vous?',
    german: 'wie geht es dir?',
    italian: 'come stai?',
    japanese: 'o-genki desu ka (お元気ですか)',
    portuguese: 'como você está?',
    chinese: 'nǐ hǎo ma (你好吗)',
  },
  yes: {
    spanish: 'sí',
    french: 'oui',
    german: 'ja',
    italian: 'sì',
    japanese: 'hai (はい)',
    portuguese: 'sim',
    chinese: 'shì (是)',
  },
  no: {
    spanish: 'no',
    french: 'non',
    german: 'nein',
    italian: 'no',
    japanese: 'iie (いいえ)',
    portuguese: 'não',
    chinese: 'bù (不)',
  },
};

export class SmartBrain {
  constructor() {
    this.notes = this.loadJson(NOTES_STORAGE_KEY, []);
    this.memory = this.loadJson(MEMORY_STORAGE_KEY, { userName: null, lastTopicId: null });
    this.history = [];
    this.timers = [];
    this.nextTimerId = 1;
    this.onTimersChanged = null;
    this.onTimerExpired = null;
  }

  loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  saveNotes() {
    try {
      localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(this.notes));
    } catch {
      // Ignore storage quota errors
    }
  }

  saveMemory() {
    try {
      localStorage.setItem(MEMORY_STORAGE_KEY, JSON.stringify(this.memory));
    } catch {
      // Ignore storage quota errors
    }
  }

  clearHistory() {
    this.history = [];
    this.memory.lastTopicId = null;
    this.saveMemory();
  }

  getNotes() {
    return [...this.notes];
  }

  deleteNote(index) {
    if (index >= 0 && index < this.notes.length) {
      this.notes.splice(index, 1);
      this.saveNotes();
      return true;
    }
    return false;
  }

  getActiveTimers() {
    const now = Date.now();
    return this.timers.map((t) => ({
      id: t.id,
      label: t.label,
      remainingMs: Math.max(0, t.endsAt - now),
    }));
  }

  cancelTimer(id) {
    const idx = this.timers.findIndex((t) => t.id === id);
    if (idx !== -1) {
      clearTimeout(this.timers[idx].timeoutId);
      this.timers.splice(idx, 1);
      this.onTimersChanged?.(this.getActiveTimers());
      return true;
    }
    return false;
  }

  startTimer(seconds, label = 'Timer') {
    const id = this.nextTimerId++;
    const endsAt = Date.now() + seconds * 1000;
    const timeoutId = setTimeout(() => {
      this.timers = this.timers.filter((t) => t.id !== id);
      this.onTimersChanged?.(this.getActiveTimers());
      this.onTimerExpired?.(label, seconds);
    }, seconds * 1000);

    this.timers.push({ id, label, endsAt, timeoutId });
    this.onTimersChanged?.(this.getActiveTimers());
    return id;
  }

  isCzech(text, settings = {}) {
    if ((settings.sttLang || '').startsWith('cs')) return true;
    const lower = text.toLowerCase();
    if (/[áčďéěíňóřšťúůýž]/.test(lower)) return true;
    if (/\b(?:ahoj|čau|kolik|jak|proč|kde|kdo|co|chci|nastav|časovač|poznámk|vtip|pomoc|děkuji|díky|dobrý|den|ráno|večer|převeď|hodin|počasí)\b/i.test(lower)) {
      return true;
    }
    return false;
  }

  async respond(userText, settings = {}) {
    const cleaned = userText.trim();
    if (!cleaned) return { text: '', action: null };

    this.history.push({ role: 'user', content: cleaned });
    if (this.history.length > 20) this.history = this.history.slice(-20);

    const isCs = this.isCzech(cleaned, settings);

    // Always evaluate immediate local device/voice actions first
    const localCommand = this.tryVoiceCommand(cleaned, isCs);
    if (localCommand) {
      this.history.push({ role: 'assistant', content: localCommand.text });
      return localCommand;
    }

    // If user configured an external LLM API, handle with friendly guidance if key is missing
    if (settings.aiProvider === 'openai') {
      if (!settings.apiKey) {
        const local = this.respondLocally(cleaned, settings);
        const notice = isCs
          ? `(💡 Tip: V Nastavení je vybráno OpenAI, ale chybí API klíč. Odpovídám přes vestavěnou AI zdarma):\n\n${local.text}`
          : `(💡 Tip: OpenAI is selected without an API key. Answering via free Built-in AI):\n\n${local.text}`;
        this.history.push({ role: 'assistant', content: notice });
        return { text: notice, action: local.action };
      }
      try {
        const reply = await this.callOpenAICompatible(settings);
        this.history.push({ role: 'assistant', content: reply });
        return { text: reply, action: null };
      } catch (err) {
        const fallback = isCs
          ? `Požadavek na externí AI selhal (${err.message}). Vestavěná AI: ${this.respondLocally(cleaned, settings).text}`
          : `External AI request failed (${err.message}). Falling back to my built-in engine: ${this.respondLocally(cleaned, settings).text}`;
        this.history.push({ role: 'assistant', content: fallback });
        return { text: fallback, action: null };
      }
    }

    if (settings.aiProvider === 'gemini') {
      if (!settings.apiKey) {
        const local = this.respondLocally(cleaned, settings);
        const notice = isCs
          ? `(💡 Tip: V Nastavení je vybráno Google Gemini, ale chybí API klíč. Můžeš mluvit ihned zdarma přes vestavěnou AI):\n\n${local.text}`
          : `(💡 Tip: Google Gemini is selected without an API key. Answering via free Built-in AI):\n\n${local.text}`;
        this.history.push({ role: 'assistant', content: notice });
        return { text: notice, action: local.action };
      }
      try {
        const reply = await this.callGemini(settings);
        this.history.push({ role: 'assistant', content: reply });
        return { text: reply, action: null };
      } catch (err) {
        const fallback = isCs
          ? `Požadavek na Gemini selhal (${err.message}). Vestavěná AI: ${this.respondLocally(cleaned, settings).text}`
          : `Gemini request failed (${err.message}). Falling back to my built-in engine: ${this.respondLocally(cleaned, settings).text}`;
        this.history.push({ role: 'assistant', content: fallback });
        return { text: fallback, action: null };
      }
    }

    const local = this.respondLocally(cleaned, settings);
    this.history.push({ role: 'assistant', content: local.text });
    return local;
  }

  tryVoiceCommand(text, isCs = false) {
    const lower = text.toLowerCase().trim();

    if (/^(?:stop listening|pause listening|go to sleep|mic off)\b/.test(lower) ||
        /\b(?:zastav poslech|přestaň poslouchat|vypni mikrofon)\b/.test(lower)) {
      return {
        text: isCs ? 'Rozumím, pozastavuji mikrofon.' : 'Okay, pausing the microphone.',
        action: { type: 'stop_listening' },
      };
    }
    if (/^(?:mute|be quiet|voice off|turn off voice)\b/.test(lower) ||
        /\b(?:ztlumit|vypni hlas|buď ticho|ztlum hlas)\b/.test(lower)) {
      return {
        text: isCs ? 'Hlasový výstup ztlumen.' : 'Voice output muted.',
        action: { type: 'mute_tts', value: true },
      };
    }
    if (/^(?:unmute|voice on|turn on voice)\b/.test(lower) ||
        /\b(?:zapni hlas|zruš ztlumení|mluv)\b/.test(lower)) {
      return {
        text: isCs ? 'Hlasový výstup je opět zapnutý.' : 'Voice output is back on.',
        action: { type: 'mute_tts', value: false },
      };
    }
    if (/\bspeak faster\b|\btalk faster\b|\bfaster voice\b/.test(lower) ||
        /\b(?:mluv rychleji|rychlejší hlas|zrychli řeč)\b/.test(lower)) {
      return {
        text: isCs ? 'Zvyšuji rychlost řeči.' : 'Increasing my speech speed.',
        action: { type: 'adjust_rate', delta: 0.15 },
      };
    }
    if (/\bspeak slower\b|\btalk slower\b|\bslower voice\b/.test(lower) ||
        /\b(?:mluv pomaleji|pomalejší hlas|zpomal řeč)\b/.test(lower)) {
      return {
        text: isCs ? 'Zpomaluji rychlost řeči.' : 'Slowing down my speech.',
        action: { type: 'adjust_rate', delta: -0.15 },
      };
    }
    if (/^(?:clear chat|clear conversation|reset chat|start over)\b/.test(lower) ||
        /\b(?:vymaž chat|smaž konverzaci|vyčisti konverzaci|začni znovu)\b/.test(lower)) {
      return {
        text: isCs ? 'Konverzace vymazána. Jsem připraven.' : 'Conversation cleared. Ready whenever you are.',
        action: { type: 'clear_chat' },
      };
    }
    return null;
  }

  respondLocally(text, settings = {}) {
    const lower = text.toLowerCase().trim();
    const isCs = this.isCzech(text, settings);

    // 1. Name memory
    const nameMatchEn = text.match(/(?:my name is|call me|i am|i'm)\s+([a-zA-Z][a-zA-Z'-]{1,24})\b/i);
    const nameMatchCs = text.match(/(?:jmenuji se|jmenuju se|říkej mi|já jsem)\s+([a-zA-Zá-žÁ-Ž'-]{1,24})\b/i);
    const nameSet = nameMatchCs || nameMatchEn;
    if (nameSet && !/^(?:a |an |the |here|ready|fine|good|happy|tired|doing|dobře|tady)/i.test(nameSet[1])) {
      const name = nameSet[1][0].toUpperCase() + nameSet[1].slice(1);
      this.memory.userName = name;
      this.saveMemory();
      return {
        text: isCs ? `Rád tě poznávám, ${name}. Budu si pamatovat tvé jméno.` : `Nice to meet you, ${name}. I will remember your name.`,
        action: null,
      };
    }

    if (/\b(?:what(?:'s| is) my name|who am i|jak se jmenuji|jak se jmenuju|kdo jsem)\b/i.test(lower)) {
      if (this.memory.userName) {
        return {
          text: isCs ? `Tvé jméno je ${this.memory.userName}.` : `Your name is ${this.memory.userName}.`,
          action: null,
        };
      }
      return {
        text: isCs ? 'Zatím jsi mi neřekl své jméno. Řekni "jmenuji se" a tvé jméno.' : 'You have not told me your name yet. Say "my name is" followed by your name.',
        action: null,
      };
    }

    // 2. Timers
    const timerMatchEn = lower.match(/(?:set|start|create)\s+(?:a\s+)?timer\s+(?:for\s+)?(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)\b(?:\s+(?:for|to|called|named)\s+(.+))?/i);
    const timerMatchCs = lower.match(/(?:nastav|spusť|dej)\s+(?:mi\s+)?časovač\s+(?:na\s+)?(\d+(?:\.\d+)?)\s*(sekund(?:y)?|vteřin(?:y)?|s|minut(?:y)?|m|hodin(?:y)?|h)\b(?:\s+(?:na|pro)\s+(.+))?/i);
    const timerMatch = timerMatchCs || timerMatchEn;

    if (timerMatch) {
      const amount = Number(timerMatch[1]);
      const unit = timerMatch[2].toLowerCase();
      const label = timerMatch[3]?.trim() || (isCs ? `Časovač na ${amount} ${unit}` : `${amount} ${unit} timer`);
      let seconds = amount;
      if (unit.startsWith('m')) seconds = amount * 60;
      else if (unit.startsWith('h')) seconds = amount * 3600;
      seconds = Math.max(1, Math.min(86400, Math.round(seconds)));
      this.startTimer(seconds, label);
      return {
        text: isCs
          ? `Časovač spuštěn na ${amount} ${unit}${timerMatch[3] ? ` pro ${label}` : ''}. Až vyprší, ohlásím se.`
          : `Timer started for ${amount} ${unit}${timerMatch[3] ? ` for ${label}` : ''}. I will announce when it finishes.`,
        action: null,
      };
    }

    if (/\b(?:cancel|stop|clear)\s+(?:all\s+)?timers?\b/i.test(lower) || /\b(?:zruš|zastav|smaž)\s+(?:všechny\s+)?časovače?\b/i.test(lower)) {
      const count = this.timers.length;
      [...this.timers].forEach((t) => this.cancelTimer(t.id));
      if (isCs) {
        return {
          text: count > 0 ? `Zrušil jsem ${count} aktivní časovač.` : 'Právě neběží žádný aktivní časovač.',
          action: null,
        };
      }
      return {
        text: count > 0 ? `Cancelled ${count} active timer${count > 1 ? 's' : ''}.` : 'There are no active timers right now.',
        action: null,
      };
    }

    // 3. Notes & Reminders
    const noteAddEn = text.match(/^(?:remember(?:\s+to|\s+that)?|save\s+(?:a\s+)?note(?:\s+to)?|add\s+(?:a\s+)?(?:note|task|reminder)(?:\s+to)?|remind me to)\s+(.+)/i);
    const noteAddCs = text.match(/^(?:zapamatuj si(?:\s+že)?|ulož(?:\s+mi)?(?:\s+poznámku)?|připomeň mi(?:\s+že)?|přidej poznámku)\s+(.+)/i);
    const noteAdd = noteAddCs || noteAddEn;
    if (noteAdd) {
      const note = noteAdd[1].trim().replace(/[.]+$/, '');
      this.notes.push({ text: note, createdAt: new Date().toISOString() });
      this.saveNotes();
      return {
        text: isCs
          ? `Rozumím. Uložil jsem "${note}" do tvých poznámek. Celkem máš ${this.notes.length} poznámek.`
          : `Got it. I saved "${note}" to your notes. You now have ${this.notes.length} note${this.notes.length === 1 ? '' : 's'}.`,
        action: { type: 'notes_updated' },
      };
    }

    if (/\b(?:what(?:'s| are) (?:on )?my (?:notes|list|tasks|reminders)|read my notes|show my notes|co mám v poznámkách|přečti poznámky|ukaž poznámky)\b/i.test(lower)) {
      if (this.notes.length === 0) {
        return {
          text: isCs
            ? 'Tvůj seznam poznámek je prázdný. Řekni "zapamatuj si" a já to uložím.'
            : 'Your notes list is empty. Say "remember to" followed by anything you want saved.',
          action: null,
        };
      }
      const list = this.notes.map((n, idx) => `${idx + 1}: ${n.text}`).join('. ');
      return {
        text: isCs
          ? `Máš ${this.notes.length} poznámek: ${list}.`
          : `You have ${this.notes.length} saved note${this.notes.length === 1 ? '' : 's'}. ${list}.`,
        action: null,
      };
    }

    if (/\b(?:clear|delete all|remove all)\s+(?:my\s+)?(?:notes|tasks|reminders)\b/i.test(lower) || /\b(?:smaž|vymaž)\s+(?:všechny\s+)?poznámky\b/i.test(lower)) {
      this.notes = [];
      this.saveNotes();
      return {
        text: isCs ? 'Všechny tvé poznámky byly smazány.' : 'Cleared all your saved notes.',
        action: { type: 'notes_updated' },
      };
    }

    // 4. Date & Time
    if (/\b(?:what(?:'s| is) the time|what time is it|current time|kolik je hodin|jaký je čas)\b/i.test(lower)) {
      const now = new Date();
      return {
        text: isCs
          ? `Je právě ${now.toLocaleTimeString('cs-CZ', { hour: 'numeric', minute: '2-digit' })}.`
          : `It is ${now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`,
        action: null,
      };
    }

    if (/\b(?:what(?:'s| is) (?:the )?(?:date|day)|what day is (?:it|today)|today's date|kolikátého je dnes|jaké je datum|jaký je den)\b/i.test(lower)) {
      const now = new Date();
      return {
        text: isCs
          ? `Dnes je ${now.toLocaleDateString('cs-CZ', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}.`
          : `Today is ${now.toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}.`,
        action: null,
      };
    }

    // 5. Unit conversions & Math
    const conversion = tryUnitConversion(text);
    if (conversion) return { text: conversion, action: null };

    const math = tryNaturalMath(text);
    if (math) return { text: math, action: null };

    // 6. Capabilities / Help
    if (/\b(?:what can you do|help|your capabilities|who are you|co umíš|kdo jsi|pomoc)\b/i.test(lower)) {
      return {
        text: isCs
          ? 'Jsem VoxMind, tvůj chytrý hlasový asistent s rozpoznáváním řeči (STT) a hlasovým syntetizérem (TTS). Můžeš se mě ptát na matematiku, převody jednotek, nastavit časovač, ukládat poznámky, zeptat se na hlavní města nebo si poslechnout vtip. Stačí klepnout na kouli a mluvit.'
          : 'I am VoxMind, your voice-first AI assistant with live Speech-to-Text and Text-to-Speech. You can ask me to set countdown timers, save and read back notes, solve math or convert units, answer questions on tech, productivity, and science, tell a joke, or adjust my speaking speed by voice. You can also connect an OpenAI or Gemini API key in Settings anytime.',
        action: null,
      };
    }

    // 7. Follow-up awareness ("tell me more", "give an example", "explain simpler")
    if (this.memory.lastTopicId) {
      const topic = KNOWLEDGE_TOPICS.find((t) => t.id === this.memory.lastTopicId);
      if (topic) {
        if (/\b(?:tell me more|go deeper|elaborate|more detail|continue|řekni víc|více informací|pokračuj)\b/i.test(lower)) {
          return { text: topic.more, action: null };
        }
        if (/\b(?:example|for instance|show me|příklad|ukaž příklad)\b/i.test(lower)) {
          return { text: topic.example, action: null };
        }
        if (/\b(?:simpler|eli5|short version|summarize|zjednoduš|stručně)\b/i.test(lower)) {
          return { text: isCs ? `Stručně řečeno: ${topic.summary}` : `In short: ${topic.summary}`, action: null };
        }
      }
    }

    // 8. Knowledge topics
    for (const topic of KNOWLEDGE_TOPICS) {
      if (topic.keywords.some((kw) => lower.includes(kw))) {
        this.memory.lastTopicId = topic.id;
        this.saveMemory();
        return {
          text: isCs
            ? `${topic.summary} Chceš více detailů nebo konkrétní příklad?`
            : `${topic.summary} Would you like more detail or a concrete example?`,
          action: null,
        };
      }
    }

    // 8b. Riddles & Stories & Quotes
    if (this.memory.lastRiddle && /\b(?:answer|tell me the answer|what is it|give up|solution|odpověď|jaká je odpověď|vzdávám se|řešení)\b/i.test(lower)) {
      const ans = this.memory.lastRiddle.answer;
      this.memory.lastRiddle = null;
      this.saveMemory();
      return { text: isCs ? `Správná odpověď je: ${ans}` : `The answer is: ${ans}`, action: null };
    }

    if (/\b(?:riddle|hádanka|řekni hádanku)\b/i.test(lower)) {
      if (isCs) {
        const csRiddle = {
          riddle: 'Mám zuby, ale nekoušu. Co jsem?',
          answer: 'Hřeben.',
        };
        this.memory.lastRiddle = csRiddle;
        this.saveMemory();
        return {
          text: `${csRiddle.riddle} Zkus hádat, nebo řekni "jaká je odpověď".`,
          action: null,
        };
      }
      const item = RIDDLES[Math.floor(Math.random() * RIDDLES.length)];
      this.memory.lastRiddle = item;
      this.saveMemory();
      return {
        text: `${item.riddle} Take a guess, or say "what is the answer" when you want to know.`,
        action: null,
      };
    }

    if (/\b(?:tell me a story|story time|tell a story|bedtime story|vyprávěj příběh|řekni příběh)\b/i.test(lower)) {
      if (isCs) {
        return {
          text: 'V hlubokém pražském starožitnictví našel hodinář kapesní hodinky se třemi ručičkami. Ta nejmenší se nepohybovala podle sekund, ale pouze ve chvíli, kdy jejich majitel někomu nezištně pomohl. Během desítek let se staly těmi nejvíce natahovanými hodinami ve městě.',
          action: null,
        };
      }
      const story = STORIES[Math.floor(Math.random() * STORIES.length)];
      return { text: story, action: null };
    }

    if (/\b(?:quote|inspire me|inspirational quote|words of wisdom|citát|moudro)\b/i.test(lower)) {
      if (isCs) {
        return { text: '"Budoucnost závisí na tom, co uděláte dnes." — Mahátma Gándhí', action: null };
      }
      const quote = QUOTES[Math.floor(Math.random() * QUOTES.length)];
      return { text: quote, action: null };
    }

    // 8c. Translations
    const transMatch = lower.match(/(?:how do you say|translate|jak se řekne|přelož)\s+["']?([a-z\s]+?)["']?\s+(?:in|to|into|do)\s+([a-z]+)/i);
    if (transMatch) {
      const phrase = transMatch[1].trim();
      const lang = transMatch[2].trim();
      if (TRANSLATIONS[phrase] && TRANSLATIONS[phrase][lang]) {
        return {
          text: isCs
            ? `V jazyce ${lang} se "${phrase}" řekne "${TRANSLATIONS[phrase][lang]}".`
            : `In ${lang}, "${phrase}" is "${TRANSLATIONS[phrase][lang]}".`,
          action: null,
        };
      }
    }

    // 8d. Capitals (Czech & English)
    const CS_CAPITALS = {
      francie: 'Paříž',
      francouzska: 'Paříž',
      německa: 'Berlín',
      nemecka: 'Berlín',
      japonska: 'Tokio',
      itálie: 'Řím',
      italie: 'Řím',
      španělska: 'Madrid',
      spanelska: 'Madrid',
      kanady: 'Ottawa',
      austrálie: 'Canberra',
      australie: 'Canberra',
      usa: 'Washington, D.C.',
      'spojených států': 'Washington, D.C.',
      brazílie: 'Brasília',
      brazilie: 'Brasília',
      indie: 'Nové Dillí',
      číny: 'Peking',
      ciny: 'Peking',
      mexika: 'Mexico City',
      česka: 'Praha',
      'české republiky': 'Praha',
      slovenska: 'Bratislava',
      rakouska: 'Vídeň',
      polska: 'Varšava',
      anglie: 'Londýn',
      'velké británie': 'Londýn',
    };

    const capMatchCs = lower.match(/(?:jaké je )?hlavní město\s+([a-záčďéěíňóřšťúůýž\s]+)/i);
    if (capMatchCs) {
      const country = capMatchCs[1].replace(/[?!.]+$/, '').trim();
      if (CS_CAPITALS[country]) {
        return {
          text: `Hlavní město je ${CS_CAPITALS[country]}.`,
          action: null,
        };
      }
    }

    const capMatch = lower.match(/(?:what(?:'s| is) the )?capital of\s+([a-z\s]+)/i);
    if (capMatch) {
      const country = capMatch[1].replace(/[?!.]+$/, '').trim();
      if (CAPITALS[country]) {
        return {
          text: `The capital of ${country} is ${CAPITALS[country]}.`,
          action: null,
        };
      }
    }

    // 8e. Science facts
    if (/\b(?:speed of light|rychlost světla)\b/i.test(lower)) {
      return {
        text: isCs
          ? 'Rychlost světla ve vakuu je přibližně 299 792 kilometrů za sekundu.'
          : 'The speed of light in a vacuum is approximately 299,792 kilometers per second, or about 186,282 miles per second.',
        action: null,
      };
    }
    if (/\b(?:why is the sky blue|proč je obloha modrá)\b/i.test(lower)) {
      return {
        text: isCs
          ? 'Obloha je modrá kvůli Rayleighovu rozptylu: plyny v atmosféře rozptylují sluneční světlo o kratších modrých vlnových délkách mnohem více než červené světlo.'
          : 'The sky appears blue because sunlight scatters off gases in Earth\'s atmosphere, a process called Rayleigh scattering, which scatters short blue wavelengths much more than red ones.',
        action: null,
      };
    }
    if (/\b(?:largest planet|největší planeta)\b/i.test(lower)) {
      return {
        text: isCs
          ? 'Největší planetou naší sluneční soustavy je Jupiter, který je hmotnější než všechny ostatní planety dohromady.'
          : 'Jupiter is the largest planet in our solar system, with a mass more than double all the other planets combined.',
        action: null,
      };
    }
    if (/\b(?:closest planet to the sun|nejbližší planeta ke slunci)\b/i.test(lower)) {
      return {
        text: isCs
          ? 'Nejbližší planetou ke Slunci je Merkur.'
          : 'Mercury is the closest planet to the Sun.',
        action: null,
      };
    }

    // 8f. Weather
    if (/\b(?:what(?:'s| is) the weather|weather today|is it going to rain|jaké je počasí|jak bude|bude pršet)\b/i.test(lower)) {
      return {
        text: isCs
          ? 'Nemám přímé napojení na meteorologický satelit, ale podívej se z okna nebo se mě zeptej na převod teplot! V Nastavení můžeš také připojit API klíč pro online dotazy.'
          : 'I do not have a live satellite sensor attached, but look out your window or ask about temperatures to convert! You can also connect an OpenAI or Gemini API key in Settings for live web queries.',
        action: null,
      };
    }

    // 9. Jokes & Coin flip / Dice roll
    if (/\b(?:joke|make me laugh|funny|vtip|řekni vtip|rozvesel mě)\b/i.test(lower)) {
      if (isCs) {
        const csJokes = [
          'Proč programátoři preferují tmavý režim? Protože světlo přitahuje brouky, tedy bugy.',
          'Ptal jsem se chytrého reproduktoru na vtip o latenci... Stále ještě načítá.',
          'Víte, proč vývojář zkrachoval? Protože vyčerpal veškerou svou cache.',
          'Existuje 10 typů lidí na světě: ti, kteří rozumí binární soustavě, a ti, kteří ne.',
        ];
        return { text: csJokes[Math.floor(Math.random() * csJokes.length)], action: null };
      }
      const joke = JOKES[Math.floor(Math.random() * JOKES.length)];
      return { text: joke, action: null };
    }

    if (/\b(?:flip a coin|heads or tails|hoď mincí|panna nebo orel)\b/i.test(lower)) {
      if (isCs) {
        return { text: `Padla ${Math.random() < 0.5 ? 'panna' : 'orel'}.`, action: null };
      }
      return { text: `It landed on ${Math.random() < 0.5 ? 'heads' : 'tails'}.`, action: null };
    }

    if (/\b(?:roll a die|roll a dice|random number|hoď kostkou|náhodné číslo)\b/i.test(lower)) {
      const roll = Math.floor(Math.random() * 6) + 1;
      return { text: isCs ? `Padlo číslo ${roll}.` : `You rolled a ${roll}.`, action: null };
    }

    // 10. Greetings & Small talk
    if (/^(?:hi|hello|hey|good morning|good afternoon|good evening|ahoj|čau|dobrý den|dobré ráno)/i.test(lower)) {
      const greetingName = this.memory.userName ? `, ${this.memory.userName}` : '';
      return {
        text: isCs
          ? `Ahoj${greetingName}! Slyším tě a jsem připraven. Na co se chceš zeptat nebo co spočítáme?`
          : `Hello${greetingName}! I am listening and ready. What would you like to work on or ask?`,
        action: null,
      };
    }

    if (/\bhow are you\b|jak se máš|jak se mas|jak je/i.test(lower)) {
      return {
        text: isCs
          ? 'Mám se skvěle a systémy běží na plné obrátky! Chceš něco spočítat, nastavit časovač nebo probrat nápad?'
          : 'Running smoothly and ready to help. Would you like to calculate something, set a timer, or brainstorm an idea?',
        action: null,
      };
    }

    if (/\bthank(?:s| you)\b|děkuji|díky|dík/i.test(lower)) {
      return {
        text: isCs
          ? 'Není zač! Kdykoliv budeš cokoliv potřebovat, stačí říct.'
          : 'You are welcome! Let me know if you need anything else.',
        action: null,
      };
    }

    // 11. Decision helper / structured brainstorming
    const vsMatch = text.match(/(.+?)\s+(?:vs\.?|versus|or|nebo)\s+(.+)/i);
    if (vsMatch && (lower.includes('should i') || lower.includes('mám si vybrat'))) {
      return {
        text: isCs
          ? `Při porovnání zvaž tři faktory: rychlost dosažení výsledku, dlouhodobou flexibilitu a to, jak snadné je rozhodnutí později změnit.`
          : `When weighing ${vsMatch[1].replace(/^should i\s+/i, '').trim()} versus ${vsMatch[2].replace(/[?]+$/, '').trim()}, compare three things: speed to a working result, long-term flexibility, and how easy it is to reverse later. If you want, tell me your main goal and I will help narrow it down.`,
        action: null,
      };
    }

    // 12. General conversational fallback with helpful guidance
    if (isCs) {
      return {
        text: `Slyšel jsem: "${text}". Právě běžím ve vestavěném Smart AI režimu zdarma bez nutnosti zadávat API klíč. Zvládám počítat matematiku, převádět jednotky, časovače i poznámky. Zkus se mě zeptat třeba: "kolik je 15 procent z 240", "nastav časovač na 10 sekund", nebo "co umíš".`,
        action: null,
      };
    }

    return {
      text: `I heard "${text}". Right now I am running in Built-in Smart Mode, which handles math, unit conversions, timers, persistent notes, voice commands, and core topics offline. For open-ended world knowledge, you can also add an OpenAI-compatible or Gemini key in Settings—or try asking me to set a timer, convert units, or save a note!`,
      action: null,
    };
  }

  async callOpenAICompatible(settings) {
    const base = (settings.apiBase || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const model = settings.apiModel || 'gpt-4o-mini';
    const systemPrompt =
      'You are VoxMind, a sharp, concise voice AI assistant. Your replies will be read aloud with Text-to-Speech, so keep responses natural, clear, under 4 sentences unless asked for detail, and avoid heavy markdown formatting.';

    const messages = [
      { role: 'system', content: systemPrompt },
      ...this.history.slice(-10),
    ];

    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.apiKey}`,
      },
      body: JSON.stringify({ model, messages, temperature: 0.7 }),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) throw new Error('Empty response');
    return content;
  }

  async callGemini(settings) {
    const model = settings.apiModel || 'gemini-2.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(settings.apiKey)}`;

    const contents = this.history.slice(-10).map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: {
          parts: [
            {
              text: 'You are VoxMind, a concise voice AI assistant. Replies are spoken via TTS, so use natural spoken phrasing without markdown symbols.',
            },
          ],
        },
        contents,
      }),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text).join('').trim();
    if (!text) throw new Error('Empty response');
    return text;
  }
}
