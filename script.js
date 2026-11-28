(() => {
  'use strict';

  const STORAGE_KEY = 'focusflow.v1';
  const modes = {
    focus: { label: 'Focus', caption: 'TIME TO FOCUS', subtitle: '' },
    short: { label: 'Short break', caption: 'SHORT BREAK', subtitle: '' },
    long: { label: 'Long break', caption: 'LONG BREAK', subtitle: '' }
  };
  const defaultState = {
    durations: { focus: 25, short: 5, long: 15 },
    sound: true,
    ambienceVolume: 36,
    musicTrack: 'slow-bloom',
    task: '',
    note: '',
    theme: 'dark',
    mode: 'focus',
    remainingMs: 25 * 60 * 1000,
    deadline: null,
    running: false,
    days: {}
  };
  let state = loadState();
  let toastTimer;
  let audioContext;
  let ambiencePlaying = false;
  let ambienceMaster = null;
  let ambienceNodes = [];
  let ambienceTimer = null;
  let ambienceTrack = state.musicTrack;
  let displayedDateKey = '';
  const $ = (id) => document.getElementById(id);
  const display = $('timerDisplay');
  const progress = $('ringProgress');
  const circumference = 2 * Math.PI * 148;
  progress.style.strokeDasharray = `${circumference}`;

  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (!saved || typeof saved !== 'object') return structuredClone(defaultState);
      const merged = { ...structuredClone(defaultState), ...saved };
      merged.durations = { ...defaultState.durations, ...(saved.durations || {}) };
      merged.days = saved.days && typeof saved.days === 'object' ? saved.days : {};
      merged.ambienceVolume = Number.isFinite(Number(saved.ambienceVolume))
        ? Math.min(100, Math.max(0, Number(saved.ambienceVolume)))
        : defaultState.ambienceVolume;
      merged.theme = saved.theme === 'light' ? 'light' : 'dark';
      merged.sound = saved.sound !== false;
      merged.task = typeof saved.task === 'string' ? saved.task.slice(0, 60) : '';
      merged.note = typeof saved.note === 'string' ? saved.note.slice(0, 180) : '';
      merged.musicTrack = ['slow-bloom', 'quiet-tide'].includes(saved.musicTrack) ? saved.musicTrack : 'slow-bloom';
      merged.mode = modes[saved.mode] ? saved.mode : 'focus';
      Object.keys(merged.durations).forEach((key) => {
        const value = Number(merged.durations[key]);
        merged.durations[key] = Number.isFinite(value) ? Math.min(120, Math.max(1, Math.round(value))) : defaultState.durations[key];
      });
      if (merged.running && Number.isFinite(merged.deadline)) {
        merged.remainingMs = Math.max(0, merged.deadline - Date.now());
      } else {
        merged.running = false;
        merged.deadline = null;
        merged.remainingMs = Number.isFinite(merged.remainingMs) ? Math.max(0, merged.remainingMs) : merged.durations[merged.mode] * 60000;
      }
      return merged;
    } catch {
      return structuredClone(defaultState);
    }
  }

  function persist() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); return true; } catch { showToast('Your browser couldnâ€™t save this update.'); return false; }
  }

  function dateKey(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function dayData() {
    const key = dateKey();
    if (!state.days[key]) state.days[key] = { sessions: 0, focusMinutes: 0, history: [] };
    return state.days[key];
  }

  function renderTimer() {
    const mode = modes[state.mode];
    $('timerWrap').dataset.mode = state.mode;
    $('timerWrap').classList.toggle('is-running', state.running);
    const remaining = state.running ? Math.max(0, state.deadline - Date.now()) : state.remainingMs;
    const total = state.durations[state.mode] * 60000;
    const seconds = Math.ceil(remaining / 1000);
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    display.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    display.setAttribute('aria-label', `${mins} minutes ${secs} seconds remaining`);
    $('timerCaption').textContent = mode.caption;
    const activity = state.mode === 'focus' ? 'focus' : 'break';
    $('startPauseLabel').textContent = state.running ? `Pause ${activity}` : (remaining > 0 && remaining < total ? `Continue ${activity}` : `Begin ${activity}`);
    $('startPause').classList.toggle('is-running', state.running);
    $('startPause').setAttribute('aria-label', state.running ? `Pause ${activity} timer` : `Start ${activity} timer`);
    progress.style.strokeDashoffset = `${circumference * (1 - Math.min(1, remaining / total))}`;
    const pageTitle = state.running ? `${display.textContent} | FocusFlow` : 'FocusFlow - Find your own pace';
    if (document.title !== pageTitle) document.title = pageTitle;
  }

  function render() {
    renderTimer();
    document.documentElement.classList.remove('dark');
    document.querySelectorAll('.mode-tab').forEach((tab) => {
      const selected = tab.dataset.mode === state.mode;
      tab.classList.toggle('active', selected);
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
    document.body.classList.toggle('dark', state.theme === 'dark');
    $('themeToggle').setAttribute('aria-label', state.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
    $('themeToggle').title = state.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
    document.querySelector('meta[name="theme-color"]').content = state.theme === 'dark' ? '#202622' : '#f4f1e9';
    $('musicVolume').value = state.ambienceVolume;
    $('musicButton').setAttribute('aria-label', ambiencePlaying ? 'Pause soft focus music' : 'Play soft focus music');
    $('musicButton').title = ambiencePlaying ? 'Pause soft focus music' : 'Play soft focus music';
    document.body.classList.toggle('music-playing', ambiencePlaying);
    $('musicTrack').value = ambienceTrack;
    if (document.activeElement !== $('taskInput')) $('taskInput').value = state.task;
    if (document.activeElement !== $('personalNote')) $('personalNote').value = state.note;
    renderStats();
  }

  function renderStats() {
    const data = dayData();
    $('sessionCount').textContent = data.sessions;
    $('historyCount').textContent = data.history.length;
    $('focusHours').textContent = Math.floor(data.focusMinutes / 60);
    $('focusMinutes').textContent = data.focusMinutes % 60;
    $('emptyHistory').hidden = data.history.length > 0;
    const list = $('historyList');
    list.replaceChildren();
    data.history.slice().reverse().forEach((item) => {
      const row = document.createElement('div');
      row.className = 'history-row';
      const icon = document.createElement('span');
      icon.className = `history-icon${item.mode === 'focus' ? '' : ' break'}`;
      icon.setAttribute('aria-hidden', 'true');
      icon.innerHTML = item.mode === 'focus'
        ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.2 3 3 6-6"/></svg>'
        : '<span aria-hidden="true"></span>';
      const info = document.createElement('span');
      const name = document.createElement('span');
      name.className = 'history-name';
      name.textContent = item.task || `${modes[item.mode]?.label || 'Focus'} session`;
      const detail = document.createElement('span');
      detail.className = 'history-detail';
      detail.textContent = item.task ? `${modes[item.mode]?.label || 'Focus'} · ${item.minutes} minutes` : `${item.minutes} minutes completed`;
      info.append(name, detail);
      const time = document.createElement('time');
      time.className = 'history-time';
      time.dateTime = item.at;
      time.textContent = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(item.at));
      row.append(icon, info, time);
      list.append(row);
    });
  }

  function setMode(mode) {
    if (!modes[mode] || mode === state.mode) return;
    if (state.running) {
      state.remainingMs = Math.max(0, state.deadline - Date.now());
      state.running = false;
      state.deadline = null;
    }
    state.mode = mode;
    state.remainingMs = state.durations[mode] * 60000;
    persist();
    render();
  }

  function toggleTimer() {
    if (state.running) {
      state.remainingMs = Math.max(0, state.deadline - Date.now());
      state.running = false;
      state.deadline = null;
      persist();
      render();
      return;
    }
    if (state.remainingMs <= 0) state.remainingMs = state.durations[state.mode] * 60000;
    if (state.sound) prepareAudio();
    state.deadline = Date.now() + state.remainingMs;
    state.running = true;
    persist();
    render();
  }

  function resetTimer() {
    state.running = false;
    state.deadline = null;
    state.remainingMs = state.durations[state.mode] * 60000;
    persist();
    render();
  }

  function tick() {
    if (!state.running) return;
    state.remainingMs = Math.max(0, state.deadline - Date.now());
    if (state.remainingMs <= 0) completeSession();
    else renderTimer();
  }

  function completeSession() {
    const finishedMode = state.mode;
    const minutes = state.durations[finishedMode];
    const data = dayData();
    const now = new Date();
    data.history.push({ mode: finishedMode, minutes, task: finishedMode === 'focus' ? state.task : '', at: now.toISOString() });
    if (finishedMode === 'focus') {
      data.sessions += 1;
      data.focusMinutes += minutes;
    }
    state.running = false;
    state.deadline = null;
    state.remainingMs = 0;
    persist();
    render();
    if (state.sound) playChime();
    showToast(`${modes[finishedMode].label} complete. Nicely done.`);
  }

  function playChime() {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      audioContext ||= new AudioContextClass();
      if (audioContext.state === 'suspended') audioContext.resume();
      [660, 880].forEach((frequency, index) => {
        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        const start = audioContext.currentTime + index * 0.18;
        oscillator.type = 'sine';
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.055, start + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.48);
        oscillator.connect(gain).connect(audioContext.destination);
        oscillator.start(start);
        oscillator.stop(start + 0.5);
      });
    } catch { /* Audio is optional; timer completion still works. */ }
  }

  function prepareAudio() {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return null;
      audioContext ||= new AudioContextClass();
      if (audioContext.state === 'suspended') audioContext.resume();
      return audioContext;
    } catch { /* Audio is optional; timer controls remain available. */ }
    return null;
  }

  function startAmbience() {
    const context = prepareAudio();
    if (!context) return false;

    try {
      const now = context.currentTime;
      const master = context.createGain();
      master.gain.setValueAtTime(0.0001, now);
      master.gain.setTargetAtTime((state.ambienceVolume / 100) * 0.38, now, 1.1);
      master.connect(context.destination);

      const voiceBus = context.createGain();
      voiceBus.gain.value = 0.72;
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 1050;
      filter.Q.value = 0.45;
      voiceBus.connect(filter);
      filter.connect(master);

      const delay = context.createDelay(3);
      delay.delayTime.value = 2.25;
      const wet = context.createGain();
      wet.gain.value = 0.12;
      filter.connect(delay);
      delay.connect(wet);
      wet.connect(master);

      // Slow major-seventh voicings make an original, quiet pad without an audio file.
      const progressions = {
        'slow-bloom': {
          chords: [[130.81, 196.00, 246.94, 392.00], [174.61, 261.63, 329.63, 392.00], [110.00, 164.81, 220.00, 329.63], [98.00, 146.83, 196.00, 293.66]],
          melody: [[392, 493.88, 587.33, 493.88], [523.25, 659.25, 587.33, 523.25], [440, 523.25, 659.25, 523.25], [392, 493.88, 587.33, 493.88]]
        },
        'quiet-tide': {
          chords: [[146.83, 220, 293.66, 369.99], [123.47, 185, 246.94, 329.63], [164.81, 246.94, 293.66, 392], [110, 164.81, 220, 329.63]],
          melody: [[587.33, 493.88, 440, 493.88], [493.88, 392, 369.99, 392], [659.25, 587.33, 493.88, 587.33], [440, 392, 329.63, 392]]
        }
      };
      const composition = progressions[ambienceTrack];
      const chords = composition.chords;
      const melodies = composition.melody;
      const voices = chords[0].map((frequency, index) => {
        const oscillator = context.createOscillator();
        const voiceGain = context.createGain();
        oscillator.type = index === 0 ? 'sine' : 'triangle';
        oscillator.frequency.value = frequency;
        oscillator.detune.value = index === 2 ? -3 : index === 3 ? 2 : 0;
        voiceGain.gain.value = [0.22, 0.11, 0.075, 0.035][index];
        oscillator.connect(voiceGain);
        voiceGain.connect(voiceBus);
        oscillator.start();
        return oscillator;
      });

      // A barely-there filtered texture keeps the sustained tones from feeling sterile.
      const noiseBuffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
      const noiseData = noiseBuffer.getChannelData(0);
      for (let index = 0; index < noiseData.length; index += 1) noiseData[index] = Math.random() * 2 - 1;
      const noise = context.createBufferSource();
      const noiseFilter = context.createBiquadFilter();
      const noiseGain = context.createGain();
      noise.buffer = noiseBuffer;
      noise.loop = true;
      noiseFilter.type = 'lowpass';
      noiseFilter.frequency.value = 720;
      noiseGain.gain.value = 0.0025;
      noise.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(master);
      noise.start();

      let chordIndex = 0;
      let noteIndex = 0;
      function playKey(frequency) {
        const at = context.currentTime + 0.04;
        const tone = context.createOscillator();
        const overtone = context.createOscillator();
        const envelope = context.createGain();
        const overtoneGain = context.createGain();
        tone.type = 'sine';
        tone.frequency.value = frequency;
        overtone.type = 'triangle';
        overtone.frequency.value = frequency * 2;
        overtoneGain.gain.value = 0.09;
        envelope.gain.setValueAtTime(0.0001, at);
        envelope.gain.exponentialRampToValueAtTime(0.12, at + 0.035);
        envelope.gain.exponentialRampToValueAtTime(0.0001, at + 2.4);
        tone.connect(envelope);
        overtone.connect(overtoneGain).connect(envelope);
        envelope.connect(voiceBus);
        tone.start(at); overtone.start(at);
        tone.stop(at + 2.5); overtone.stop(at + 2.5);
        tone.onended = () => { tone.disconnect(); overtone.disconnect(); envelope.disconnect(); overtoneGain.disconnect(); };
      }
      playKey(melodies[0][0]);
      ambienceTimer = window.setInterval(() => {
        noteIndex = (noteIndex + 1) % (chords.length * 4);
        chordIndex = Math.floor(noteIndex / 4);
        if (noteIndex % 4 === 0) {
          const changeAt = context.currentTime + 0.05;
          voices.forEach((voice, index) => voice.frequency.setTargetAtTime(chords[chordIndex][index], changeAt, 2.4));
        }
        playKey(melodies[chordIndex][noteIndex % 4]);
      }, 3_500);

      ambienceMaster = master;
      ambienceNodes = [...voices, noise];
      return true;
    } catch {
      return false;
    }
  }

  function stopAmbience() {
    if (ambienceTimer) window.clearInterval(ambienceTimer);
    ambienceTimer = null;
    if (!ambienceMaster) return;
    const context = audioContext;
    const oldMaster = ambienceMaster;
    const oldNodes = ambienceNodes;
    oldMaster.gain.cancelScheduledValues(context.currentTime);
    oldMaster.gain.setTargetAtTime(0.0001, context.currentTime, 0.28);
    ambienceMaster = null;
    ambienceNodes = [];
    window.setTimeout(() => {
      oldNodes.forEach((node) => { try { node.stop(); node.disconnect(); } catch { /* Already stopped. */ } });
      try { oldMaster.disconnect(); } catch { /* Already disconnected. */ }
    }, 1100);
  }

  function toggleAmbience() {
    if (ambiencePlaying) {
      ambiencePlaying = false;
      stopAmbience();
    } else {
      ambiencePlaying = startAmbience();
      if (!ambiencePlaying) showToast('Audio playback is unavailable in this browser.');
    }
    render();
  }

  function setAmbienceVolume() {
    state.ambienceVolume = Number($('musicVolume').value);
    if (ambienceMaster && audioContext) {
      ambienceMaster.gain.setTargetAtTime((state.ambienceVolume / 100) * 0.38, audioContext.currentTime, 0.12);
    }
    persist();
  }

  function showToast(message) {
    const toast = $('toast');
    toast.textContent = message;
    toast.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('visible'), 2800);
  }

  function updateDate() {
    const today = new Date();
    $('todayDate').textContent = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(today).toUpperCase();
    if (displayedDateKey && displayedDateKey !== dateKey(today)) renderStats();
    displayedDateKey = dateKey(today);
  }

  $('startPause').addEventListener('click', toggleTimer);
  $('resetTimer').addEventListener('click', resetTimer);
  document.querySelectorAll('.mode-tab').forEach((tab) => tab.addEventListener('click', () => setMode(tab.dataset.mode)));
  document.querySelector('.mode-tabs').addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const tabs = [...document.querySelectorAll('.mode-tab')];
    const current = tabs.findIndex((tab) => tab.dataset.mode === state.mode);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    setMode(tabs[next].dataset.mode);
    tabs[next].focus();
  });
  $('themeToggle').addEventListener('click', () => { state.theme = state.theme === 'dark' ? 'light' : 'dark'; persist(); render(); });
  $('musicButton').addEventListener('click', toggleAmbience);
  $('musicTrack').addEventListener('change', () => {
    ambienceTrack = $('musicTrack').value;
    state.musicTrack = ambienceTrack;
    persist();
    if (ambiencePlaying) { ambiencePlaying = false; stopAmbience(); ambiencePlaying = startAmbience(); }
    render();
  });
  $('taskInput').addEventListener('input', () => {
    state.task = $('taskInput').value.slice(0, 60);
    persist();
  });
  let noteFeedbackTimer;
  $('personalNote').addEventListener('input', () => {
    state.note = $('personalNote').value.slice(0, 180);
    const saved = persist();
    $('noteSaved').textContent = saved ? 'Saved' : '';
    clearTimeout(noteFeedbackTimer);
    if (saved) noteFeedbackTimer = window.setTimeout(() => { $('noteSaved').textContent = ''; }, 1400);
  });
  $('musicVolume').addEventListener('input', setAmbienceVolume);
  $('settingsOpen').addEventListener('click', () => {
    $('focusDuration').value = state.durations.focus;
    $('shortDuration').value = state.durations.short;
    $('longDuration').value = state.durations.long;
    $('soundToggle').checked = state.sound;
    $('settingsDialog').showModal();
  });
  $('settingsCancel').addEventListener('click', () => $('settingsDialog').close());
  $('settingsClose').addEventListener('click', () => $('settingsDialog').close());
  document.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.repeat || $('settingsDialog').open) return;
    if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, button, a, [contenteditable="true"]')) return;
    if (event.code === 'Space') {
      event.preventDefault();
      toggleTimer();
    } else if (event.key.toLowerCase() === 'r') {
      resetTimer();
    } else if (event.key === '1') {
      setMode('focus');
    } else if (event.key === '2') {
      setMode('short');
    } else if (event.key === '3') {
      setMode('long');
    }
  });
  $('settingsForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const updated = {};
    for (const [key, max] of [['focus', 120], ['short', 60], ['long', 90]]) {
      updated[key] = Math.min(max, Math.max(1, Math.round(Number($(key + 'Duration').value))));
    }
    const currentChanged = updated[state.mode] !== state.durations[state.mode];
    state.durations = updated;
    state.sound = $('soundToggle').checked;
    if (currentChanged) {
      state.running = false;
      state.deadline = null;
      state.remainingMs = updated[state.mode] * 60000;
    }
    persist();
    render();
    $('settingsDialog').close();
    showToast('Your timer settings are saved.');
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { tick(); updateDate(); } });
  window.addEventListener('storage', (event) => { if (event.key === STORAGE_KEY) { state = loadState(); render(); } });

  // A restored timer is reconciled against its deadline immediately, including sessions that ended while away.
  updateDate();
  if (state.running && state.remainingMs <= 0) completeSession();
  else render();
  window.setInterval(tick, 200);
  window.setInterval(updateDate, 60_000);
})();
