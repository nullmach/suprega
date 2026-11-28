(() => {
  'use strict';

  const UNLOCK_KEY = 'supermega2026_unlock_v1';
  const SETTINGS_KEY = 'supermega2026_settings_v1';

  // Prevent browser page-level pinch-zoom and double-tap zoom (especially iOS Safari),
  // so zooming ONLY controls the crossword grid viewport, never the whole page chrome.
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((evt) => {
    document.addEventListener(evt, (e) => e.preventDefault(), { passive: false });
  });
  document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
  document.addEventListener('touchmove', (e) => {
    if (e.touches && e.touches.length > 1) e.preventDefault();
  }, { passive: false });
  document.addEventListener('wheel', (e) => {
    if (e.ctrlKey) e.preventDefault();
  }, { passive: false });
  let lastTouchEnd = 0;
  document.addEventListener('touchend', (e) => {
    const now = Date.now();
    if (
      now - lastTouchEnd <= 350 &&
      !e.target.closest('button, input, textarea, label, a, .clue-item, .clues-list, .modal-body')
    ) {
      e.preventDefault();
    }
    lastTouchEnd = now;
  }, { passive: false });

  // Apply saved theme early so Lock Screen matches Light/Dark preference
  (function applyInitialTheme() {
    let pref = 'system';
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      if (saved.theme) pref = saved.theme;
    } catch (_) {}
    const resolved = pref === 'system'
      ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : pref;
    document.documentElement.dataset.theme = resolved;
    const meta = document.getElementById('theme-color-meta');
    if (meta) meta.setAttribute('content', resolved === 'dark' ? '#111214' : '#ffffff');
  })();

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function bytesToB64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  async function deriveAesKey(passphrase, saltBytes, iterations, extractable) {
    const baseKey = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(passphrase),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      extractable,
      ['decrypt']
    );
  }

  async function decryptWithKey(enc, aesKey) {
    const iv = b64ToBytes(enc.iv);
    const ciphertext = b64ToBytes(enc.data);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ciphertext);
    return JSON.parse(new TextDecoder().decode(plainBuf));
  }

  async function initSecurityGate() {
    const elApp = document.getElementById('app');
    const elLock = document.getElementById('lock-screen');

    // Unencrypted fallback if window.PUZZLE_DATA is supplied directly
    if (window.PUZZLE_DATA) {
      elApp.classList.remove('hidden');
      bootPuzzle(window.PUZZLE_DATA, false);
      return;
    }

    const enc = window.ENCRYPTED_PUZZLE;
    if (!enc) {
      console.error('Neither PUZZLE_DATA nor ENCRYPTED_PUZZLE found.');
      return;
    }

    if (!window.crypto || !window.crypto.subtle) {
      elLock.classList.remove('hidden');
      const errEl = document.getElementById('lock-error');
      errEl.textContent = 'Web Crypto requires HTTPS (GitHub Pages) or localhost.';
      errEl.classList.remove('hidden');
      return;
    }

    // 1. Try fast unlock via remembered device key (tied to enc.salt so re-encrypting invalidates it)
    try {
      const cached = JSON.parse(localStorage.getItem(UNLOCK_KEY) || 'null');
      if (cached && cached.salt === enc.salt && cached.key) {
        const rawKey = b64ToBytes(cached.key);
        const aesKey = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['decrypt']);
        const data = await decryptWithKey(enc, aesKey);
        elApp.classList.remove('hidden');
        bootPuzzle(data, true);
        return;
      }
    } catch (_) {
      try { localStorage.removeItem(UNLOCK_KEY); } catch (__) {}
    }

    // 2. Show Passphrase Lock Screen
    elLock.classList.remove('hidden');
    const elForm = document.getElementById('lock-form');
    const elInput = document.getElementById('lock-input');
    const elRemember = document.getElementById('lock-remember');
    const elError = document.getElementById('lock-error');
    const elUnlockBtn = document.getElementById('btn-unlock');
    const elTogglePass = document.getElementById('btn-toggle-pass');

    elTogglePass.addEventListener('click', () => {
      const showing = elInput.type === 'text';
      elInput.type = showing ? 'password' : 'text';
      elTogglePass.textContent = showing ? 'Show' : 'Hide';
    });

    setTimeout(() => elInput.focus(), 60);

    elForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pass = elInput.value;
      if (!pass) return;

      elUnlockBtn.disabled = true;
      elUnlockBtn.textContent = 'Unlocking…';
      elError.classList.add('hidden');

      try {
        const remember = elRemember.checked;
        const saltBytes = b64ToBytes(enc.salt);
        const aesKey = await deriveAesKey(pass, saltBytes, enc.iterations || 150000, remember);
        const data = await decryptWithKey(enc, aesKey);

        if (remember) {
          const rawKey = new Uint8Array(await crypto.subtle.exportKey('raw', aesKey));
          try {
            localStorage.setItem(UNLOCK_KEY, JSON.stringify({ salt: enc.salt, key: bytesToB64(rawKey) }));
          } catch (_) {}
        }

        elLock.classList.add('hidden');
        elApp.classList.remove('hidden');
        bootPuzzle(data, true);
      } catch (_) {
        elError.textContent = 'Incorrect passphrase — please try again.';
        elError.classList.remove('hidden');
        elForm.classList.remove('shake');
        void elForm.offsetWidth;
        elForm.classList.add('shake');
        elInput.select();
        elUnlockBtn.disabled = false;
        elUnlockBtn.textContent = 'Unlock Puzzle';
      }
    });
  }

  function bootPuzzle(DATA, isEncrypted) {
    const SIZE = DATA.size; // 50
    const CELL_PX = 36;
    const STAGE_PAD = 20;
    const GRID_PX = SIZE * CELL_PX;
    const STORAGE_KEY = 'supermega2026_state_v1';

    if (isEncrypted) {
      const secCard = document.getElementById('security-card');
      if (secCard) secCard.classList.remove('hidden');
      const lockBtn = document.getElementById('btn-lock-device');
      if (lockBtn) {
        lockBtn.addEventListener('click', () => {
          try { localStorage.removeItem(UNLOCK_KEY); } catch (_) {}
          location.reload();
        });
      }
    }

  // =========================================================================
  // 1. Build O(1) Puzzle Index from PUZZLE_DATA
  // =========================================================================
  const isBlack = Array.from({ length: SIZE }, (_, r) =>
    Array.from({ length: SIZE }, (_, c) => DATA.grid[r][c] === '#')
  );

  const specialSet = new Set((DATA.specialCells || []).map(([r, c]) => `${r},${c}`));
  const cellNum = Array.from({ length: SIZE }, () => Array(SIZE).fill(0));
  const cellWords = Array.from({ length: SIZE }, () =>
    Array.from({ length: SIZE }, () => ({ A: null, D: null }))
  );

  const words = { A: {}, D: {} };
  const wordOrder = { A: [], D: [] };
  const playableCoords = [];

  let clueCounter = 0;
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      if (isBlack[r][c]) continue;
      playableCoords.push([r, c]);

      const startsA = (c === 0 || isBlack[r][c - 1]) && c + 1 < SIZE && !isBlack[r][c + 1];
      const startsD = (r === 0 || isBlack[r - 1][c]) && r + 1 < SIZE && !isBlack[r + 1][c];

      if (startsA || startsD) {
        clueCounter++;
        cellNum[r][c] = clueCounter;

        if (startsA) {
          const cells = [];
          let cc = c;
          while (cc < SIZE && !isBlack[r][cc]) {
            cells.push([r, cc]);
            cellWords[r][cc].A = clueCounter;
            cc++;
          }
          words.A[clueCounter] = {
            num: clueCounter,
            dir: 'A',
            cells,
            defaultClue: DATA.clues.across[String(clueCounter)] ?? ''
          };
          wordOrder.A.push(clueCounter);
        }

        if (startsD) {
          const cells = [];
          let rr = r;
          while (rr < SIZE && !isBlack[rr][c]) {
            cells.push([rr, c]);
            cellWords[rr][c].D = clueCounter;
            rr++;
          }
          words.D[clueCounter] = {
            num: clueCounter,
            dir: 'D',
            cells,
            defaultClue: DATA.clues.down[String(clueCounter)] ?? ''
          };
          wordOrder.D.push(clueCounter);
        }
      }
    }
  }

  const TOTAL_PLAYABLE = playableCoords.length; // 2130
  const TOTAL_WORDS = wordOrder.A.length + wordOrder.D.length; // 708

  // =========================================================================
  // 2. State & Local Persistence
  // =========================================================================
  const defaultSettings = {
    theme: 'system',
    showFold: true,
    showKeyboard: true,
    skipFilled: true,
    autoNext: true,
    autoCenter: true,
    haptics: true
  };

  let settings = loadSettings();
  let state = loadState();
  let pencilMode = false;
  let rebusMode = false;
  let isPaused = false;
  let pendingImport = null;

  // Currently highlighted DOM cell elements (for O(word_length) updates!)
  let activeWordEls = [];
  let activeCellEl = null;

  // Viewport Pan & Zoom state
  const view = {
    tx: 0,
    ty: 0,
    scale: 1,
    minScale: 0.2,
    maxScale: 2.2
  };

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) return { ...defaultSettings, ...JSON.parse(raw) };
    } catch (_) {}
    return { ...defaultSettings };
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (_) {}
  }

  function freshState() {
    return {
      cells: {},        // "r,c" -> "A" (or multi-char rebus)
      pencil: {},       // "r,c" -> true
      customClues: {},  // "A:60" -> "My note"
      elapsedSeconds: 0,
      cursor: { r: 0, c: 0, dir: 'A' },
      updatedAt: new Date().toISOString(),
      lastBackupAt: null,
      editsSinceBackup: 0
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const merged = { ...freshState(), ...parsed };
        if (!merged.cursor || isBlack[merged.cursor.r]?.[merged.cursor.c]) {
          merged.cursor = { r: 0, c: 0, dir: 'A' };
        }
        return merged;
      }
    } catch (_) {}
    return freshState();
  }

  let saveTimer = null;
  function persistState(immediate = false) {
    state.updatedAt = new Date().toISOString();
    const doSave = () => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      } catch (err) {
        showToast('Warning: Could not save to local storage');
      }
    };
    if (immediate) {
      clearTimeout(saveTimer);
      doSave();
    } else {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(doSave, 120);
    }
    updateBackupBadge();
  }

  // =========================================================================
  // 3. DOM References
  // =========================================================================
  const elGrid = document.getElementById('crossword-grid');
  const elStage = document.getElementById('grid-stage');
  const elViewport = document.getElementById('viewport');
  const elClueNum = document.getElementById('clue-num');
  const elClueText = document.getElementById('clue-text');
  const elClueLen = document.getElementById('clue-len');
  const elClueDisplay = document.getElementById('clue-display');
  const elTimer = document.getElementById('timer-display');
  const elBtnTimer = document.getElementById('btn-timer');
  const elProgressBadge = document.getElementById('progress-badge');
  const elProgressFill = document.getElementById('progress-fill');
  const elZoomLabel = document.getElementById('btn-zoom-reset');
  const elPencilBtn = document.getElementById('btn-pencil');
  const elBackupDot = document.getElementById('backup-dot');
  const elKeyboard = document.getElementById('keyboard');
  const elRebusBar = document.getElementById('rebus-bar');
  const elRebusInput = document.getElementById('rebus-input');
  const elKbRebus = document.getElementById('kb-rebus');
  const elPauseOverlay = document.getElementById('pause-overlay');
  const elPauseStats = document.getElementById('pause-stats');
  const elToast = document.getElementById('toast');

  // =========================================================================
  // 4. Build 50x50 DOM Grid (Once)
  // =========================================================================
  const cellEls = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  const valEls = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));

  function buildGridDOM() {
    const frag = document.createDocumentFragment();
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        const div = document.createElement('div');
        div.className = 'cell';
        div.dataset.r = r;
        div.dataset.c = c;

        if (c === 24) div.classList.add('fold-left');

        if (isBlack[r][c]) {
          div.classList.add('black');
        } else {
          if (specialSet.has(`${r},${c}`)) {
            div.classList.add('special');
          }
          if (cellNum[r][c] > 0) {
            const numSpan = document.createElement('span');
            numSpan.className = 'cell-num';
            numSpan.textContent = cellNum[r][c];
            div.appendChild(numSpan);
          }
          const valSpan = document.createElement('span');
          valSpan.className = 'cell-val';
          div.appendChild(valSpan);
          valEls[r][c] = valSpan;
        }

        cellEls[r][c] = div;
        frag.appendChild(div);
      }
    }
    elGrid.appendChild(frag);
  }

  function renderCell(r, c) {
    if (isBlack[r][c]) return;
    const el = cellEls[r][c];
    const valEl = valEls[r][c];
    const key = `${r},${c}`;
    const val = state.cells[key] || '';

    valEl.textContent = val;
    el.classList.toggle('pencil', Boolean(val && state.pencil[key]));
    el.classList.remove('rebus-2', 'rebus-3', 'rebus-long');
    if (val.length === 2) el.classList.add('rebus-2');
    else if (val.length === 3) el.classList.add('rebus-3');
    else if (val.length >= 4) el.classList.add('rebus-long');
  }

  function renderAllCells() {
    for (const [r, c] of playableCoords) {
      renderCell(r, c);
    }
    updateProgress();
  }

  // =========================================================================
  // 5. Cursor, Active Word & Clue Bar
  // =========================================================================
  function getActiveWord() {
    const { r, c, dir } = state.cursor;
    let num = cellWords[r][c][dir];
    if (!num) {
      const other = dir === 'A' ? 'D' : 'A';
      num = cellWords[r][c][other];
      if (num) state.cursor.dir = other;
    }
    return num ? words[state.cursor.dir][num] : null;
  }

  function getClueText(dir, num) {
    const customKey = `${dir}:${num}`;
    if (Object.prototype.hasOwnProperty.call(state.customClues, customKey)) {
      return state.customClues[customKey];
    }
    return words[dir][num].defaultClue;
  }

  function selectCell(r, c, dir = null, shouldCenter = false) {
    if (r < 0 || r >= SIZE || c < 0 || c >= SIZE || isBlack[r][c]) return;

    if (rebusMode) exitRebusMode(true);

    const sameCell = state.cursor.r === r && state.cursor.c === c;
    if (dir) {
      state.cursor.dir = dir;
    } else if (sameCell) {
      toggleDirection();
      return;
    }

    state.cursor.r = r;
    state.cursor.c = c;

    // Ensure valid direction at this cell
    if (!cellWords[r][c][state.cursor.dir]) {
      state.cursor.dir = state.cursor.dir === 'A' ? 'D' : 'A';
    }

    updateHighlight();
    updateClueBar();
    if (shouldCenter || settings.autoCenter) {
      ensureCellVisible(r, c, shouldCenter);
    }
    persistState();
  }

  function toggleDirection() {
    const { r, c, dir } = state.cursor;
    const other = dir === 'A' ? 'D' : 'A';
    if (cellWords[r][c][other]) {
      state.cursor.dir = other;
      updateHighlight();
      updateClueBar();
      persistState();
    }
  }

  function updateHighlight() {
    for (const el of activeWordEls) el.classList.remove('in-word');
    if (activeCellEl) activeCellEl.classList.remove('active');
    activeWordEls = [];

    const word = getActiveWord();
    if (word) {
      for (const [wr, wc] of word.cells) {
        const el = cellEls[wr][wc];
        el.classList.add('in-word');
        activeWordEls.push(el);
      }
    }
    activeCellEl = cellEls[state.cursor.r][state.cursor.c];
    if (activeCellEl) activeCellEl.classList.add('active');
  }

  function updateClueBar() {
    const word = getActiveWord();
    if (!word) return;
    const txt = getClueText(word.dir, word.num);
    elClueNum.textContent = `${word.num}${word.dir}`;
    elClueLen.textContent = `(${word.cells.length})`;
    if (!txt) {
      elClueText.textContent = 'Blank clue on sheet — tap ✎ to add note';
      elClueText.classList.add('is-blank');
    } else {
      elClueText.textContent = txt;
      elClueText.classList.remove('is-blank');
    }
  }

  function jumpToWord(dir, num, firstEmpty = true) {
    const word = words[dir]?.[num];
    if (!word) return;
    let target = word.cells[0];
    if (firstEmpty) {
      const empty = word.cells.find(([r, c]) => !state.cells[`${r},${c}`]);
      if (empty) target = empty;
    }
    selectCell(target[0], target[1], dir, true);
  }

  function stepClue(delta, skipCompleted = false) {
    const cur = getActiveWord();
    if (!cur) return;
    let dir = cur.dir;
    const list = wordOrder[dir];
    let idx = list.indexOf(cur.num);
    const total = TOTAL_WORDS;

    for (let tried = 0; tried < total; tried++) {
      idx += delta;
      if (idx >= wordOrder[dir].length) {
        dir = dir === 'A' ? 'D' : 'A';
        idx = 0;
      } else if (idx < 0) {
        dir = dir === 'A' ? 'D' : 'A';
        idx = wordOrder[dir].length - 1;
      }
      const nextNum = wordOrder[dir][idx];
      if (!skipCompleted || !isWordFilled(dir, nextNum)) {
        jumpToWord(dir, nextNum, true);
        return;
      }
    }
    // Fallback if all filled
    jumpToWord(dir, wordOrder[dir][idx], false);
  }

  function isWordFilled(dir, num) {
    return words[dir][num].cells.every(([r, c]) => Boolean(state.cells[`${r},${c}`]));
  }

  // =========================================================================
  // 6. NYT-Style Typing, Backspace, Pencil & Rebus
  // =========================================================================
  function enterLetter(char) {
    if (isPaused) togglePause(false);
    if (rebusMode) {
      elRebusInput.value = (elRebusInput.value + char).slice(0, 12).toUpperCase();
      applyRebusBuffer();
      return;
    }

    const { r, c } = state.cursor;
    const key = `${r},${c}`;
    const wasFilled = Boolean(state.cells[key]);

    state.cells[key] = char.toUpperCase();
    if (pencilMode) state.pencil[key] = true;
    else delete state.pencil[key];

    state.editsSinceBackup = (state.editsSinceBackup || 0) + 1;
    renderCell(r, c);
    updateProgress();

    // Advance cursor in active word (NYT behavior)
    const word = getActiveWord();
    if (word) {
      const idx = word.cells.findIndex(([wr, wc]) => wr === r && wc === c);
      let nextIdx = -1;

      if (settings.skipFilled && !wasFilled) {
        // Find next empty cell ahead in word
        for (let i = idx + 1; i < word.cells.length; i++) {
          const [nr, nc] = word.cells[i];
          if (!state.cells[`${nr},${nc}`]) {
            nextIdx = i;
            break;
          }
        }
        // If none ahead, wrap to first empty cell earlier in the same word
        if (nextIdx === -1) {
          for (let i = 0; i < idx; i++) {
            const [nr, nc] = word.cells[i];
            if (!state.cells[`${nr},${nc}`]) {
              nextIdx = i;
              break;
            }
          }
        }
      } else if (idx + 1 < word.cells.length) {
        nextIdx = idx + 1;
      }

      if (nextIdx !== -1) {
        const [nr, nc] = word.cells[nextIdx];
        selectCell(nr, nc, word.dir, false);
      } else if (settings.autoNext && isWordFilled(word.dir, word.num)) {
        stepClue(1, true);
      } else if (idx + 1 < word.cells.length) {
        const [nr, nc] = word.cells[idx + 1];
        selectCell(nr, nc, word.dir, false);
      }
    }

    persistState();
  }

  function handleBackspace() {
    if (isPaused) togglePause(false);
    if (rebusMode) {
      elRebusInput.value = elRebusInput.value.slice(0, -1);
      applyRebusBuffer();
      return;
    }

    const { r, c } = state.cursor;
    const key = `${r},${c}`;
    if (state.cells[key]) {
      delete state.cells[key];
      delete state.pencil[key];
      state.editsSinceBackup = (state.editsSinceBackup || 0) + 1;
      renderCell(r, c);
      updateProgress();
      persistState();
      return;
    }

    // Current cell empty -> step backward in word and erase
    const word = getActiveWord();
    if (word) {
      const idx = word.cells.findIndex(([wr, wc]) => wr === r && wc === c);
      if (idx > 0) {
        const [pr, pc] = word.cells[idx - 1];
        const pkey = `${pr},${pc}`;
        delete state.cells[pkey];
        delete state.pencil[pkey];
        state.editsSinceBackup = (state.editsSinceBackup || 0) + 1;
        renderCell(pr, pc);
        updateProgress();
        selectCell(pr, pc, word.dir, false);
      }
    }
  }

  function moveArrow(dr, dc) {
    if (rebusMode) exitRebusMode(true);
    let { r, c } = state.cursor;
    const targetDir = dr !== 0 ? 'D' : 'A';
    // Like NYT: if arrow aligns perpendicular to current direction and doesn't move off-grid, switch direction first or step
    let nr = r + dr;
    let nc = c + dc;
    while (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE && isBlack[nr][nc]) {
      nr += dr;
      nc += dc;
    }
    if (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE) {
      selectCell(nr, nc, targetDir, false);
    }
  }

  function togglePencilMode() {
    pencilMode = !pencilMode;
    elPencilBtn.classList.toggle('active', pencilMode);
    elPencilBtn.setAttribute('aria-pressed', String(pencilMode));
    showToast(pencilMode ? 'Pencil (draft) mode ON' : 'Pen (ink) mode ON');
  }

  function toggleRebusMode() {
    if (rebusMode) {
      exitRebusMode(true);
    } else {
      rebusMode = true;
      elRebusBar.classList.remove('hidden');
      elKbRebus.classList.add('active');
      const key = `${state.cursor.r},${state.cursor.c}`;
      elRebusInput.value = state.cells[key] || '';
      if (!isTouchDevice()) elRebusInput.focus();
    }
  }

  function applyRebusBuffer() {
    const val = elRebusInput.value.toUpperCase().replace(/[^A-Z0-9/&+-]/g, '');
    const key = `${state.cursor.r},${state.cursor.c}`;
    if (val) {
      state.cells[key] = val;
      if (pencilMode) state.pencil[key] = true;
      else delete state.pencil[key];
    } else {
      delete state.cells[key];
      delete state.pencil[key];
    }
    state.editsSinceBackup = (state.editsSinceBackup || 0) + 1;
    renderCell(state.cursor.r, state.cursor.c);
    updateProgress();
    persistState();
  }

  function exitRebusMode(advance = false) {
    if (!rebusMode) return;
    applyRebusBuffer();
    rebusMode = false;
    elRebusBar.classList.add('hidden');
    elKbRebus.classList.remove('active');
    elRebusInput.blur();
    if (advance) {
      const word = getActiveWord();
      if (word) {
        const idx = word.cells.findIndex(([wr, wc]) => wr === state.cursor.r && wc === state.cursor.c);
        if (idx + 1 < word.cells.length) {
          const [nr, nc] = word.cells[idx + 1];
          selectCell(nr, nc, word.dir, false);
        }
      }
    }
  }

  // =========================================================================
  // 7. Smooth GPU Pan & Pinch-to-Zoom Engine
  // =========================================================================
  function computeMinScale() {
    const rect = elViewport.getBoundingClientRect();
    const fitW = (rect.width - 16) / (GRID_PX + STAGE_PAD * 2);
    const fitH = (rect.height - 16) / (GRID_PX + STAGE_PAD * 2);
    view.minScale = Math.max(0.16, Math.min(fitW, fitH, 0.9));
  }

  function clampTransform() {
    const rect = elViewport.getBoundingClientRect();
    const totalW = (GRID_PX + STAGE_PAD * 2) * view.scale;
    const totalH = (GRID_PX + STAGE_PAD * 2) * view.scale;
    const margin = 48;

    if (totalW <= rect.width) {
      view.tx = (rect.width - totalW) / 2;
    } else {
      view.tx = Math.min(margin, Math.max(rect.width - totalW - margin, view.tx));
    }

    if (totalH <= rect.height) {
      view.ty = (rect.height - totalH) / 2;
    } else {
      view.ty = Math.min(margin, Math.max(rect.height - totalH - margin, view.ty));
    }
  }

  function applyTransform(animate = false) {
    clampTransform();
    elStage.style.transition = animate ? 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
    elStage.style.transform = `translate3d(${view.tx}px, ${view.ty}px, 0) scale(${view.scale})`;
    elZoomLabel.textContent = `${Math.round(view.scale * 100)}%`;
  }

  function zoomAt(newScale, clientX, clientY, animate = false) {
    const rect = elViewport.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const clamped = Math.min(view.maxScale, Math.max(view.minScale, newScale));
    const ratio = clamped / view.scale;

    view.tx = px - (px - view.tx) * ratio;
    view.ty = py - (py - view.ty) * ratio;
    view.scale = clamped;
    applyTransform(animate);
  }

  function centerOnCell(r, c, animate = true) {
    const rect = elViewport.getBoundingClientRect();
    const cx = (STAGE_PAD + (c + 0.5) * CELL_PX) * view.scale;
    const cy = (STAGE_PAD + (r + 0.5) * CELL_PX) * view.scale;
    view.tx = rect.width / 2 - cx;
    view.ty = rect.height / 2 - cy;
    applyTransform(animate);
  }

  function ensureCellVisible(r, c, forceCenter = false) {
    const rect = elViewport.getBoundingClientRect();
    const cellScreenSize = CELL_PX * view.scale;
    const cellX = (STAGE_PAD + (c + 0.5) * CELL_PX) * view.scale;
    const cellY = (STAGE_PAD + (r + 0.5) * CELL_PX) * view.scale;
    const screenX = view.tx + cellX;
    const screenY = view.ty + cellY;

    if (forceCenter) {
      // Only hard-center if the target cell is actually off-screen or tightly near the edge
      const looseX = Math.min(cellScreenSize * 1.2, rect.width * 0.15);
      const looseY = Math.min(cellScreenSize * 1.2, rect.height * 0.15);
      if (
        screenX < looseX ||
        screenX > rect.width - looseX ||
        screenY < looseY ||
        screenY > rect.height - looseY
      ) {
        centerOnCell(r, c, true);
      }
      return;
    }

    // Minimal-nudge pan while typing: keep the grid completely still unless the
    // active square is about to clip off the edge, then slide just enough to keep
    // ~1.5 cells of breathing room ahead.
    const marginX = Math.min(cellScreenSize * 1.15, rect.width * 0.18);
    const marginY = Math.min(cellScreenSize * 1.15, rect.height * 0.18);
    const extraNudge = cellScreenSize * 0.8;

    let nextTx = view.tx;
    let nextTy = view.ty;

    if (screenX < marginX) {
      nextTx += (marginX - screenX) + extraNudge;
    } else if (screenX > rect.width - marginX) {
      nextTx -= (screenX - (rect.width - marginX)) + extraNudge;
    }

    if (screenY < marginY) {
      nextTy += (marginY - screenY) + extraNudge;
    } else if (screenY > rect.height - marginY) {
      nextTy -= (screenY - (rect.height - marginY)) + extraNudge;
    }

    if (nextTx === view.tx && nextTy === view.ty) return;

    const prevTx = view.tx;
    const prevTy = view.ty;
    view.tx = nextTx;
    view.ty = nextTy;
    clampTransform();

    if (Math.abs(view.tx - prevTx) >= 1 || Math.abs(view.ty - prevTy) >= 1) {
      applyTransform(true);
    }
  }

  // Pointer-based Pan, Pinch & Tap
  const pointers = new Map();
  let dragStart = null;
  let isDragging = false;
  let pinchState = null;

  elViewport.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.floating-controls') || e.target.closest('.pause-overlay')) return;
    elViewport.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1) {
      dragStart = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty, target: e.target };
      isDragging = false;
      pinchState = null;
    } else if (pointers.size === 2) {
      isDragging = true;
      const pts = Array.from(pointers.values());
      pinchState = {
        dist: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y),
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
        scale: view.scale,
        tx: view.tx,
        ty: view.ty
      };
    }
  });

  elViewport.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1 && dragStart) {
      const dx = e.clientX - dragStart.x;
      const dy = e.clientY - dragStart.y;
      if (!isDragging && Math.hypot(dx, dy) > 8) {
        isDragging = true;
        elViewport.classList.add('dragging');
      }
      if (isDragging) {
        view.tx = dragStart.tx + dx;
        view.ty = dragStart.ty + dy;
        applyTransform(false);
      }
    } else if (pointers.size === 2 && pinchState) {
      const pts = Array.from(pointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;

      const rect = elViewport.getBoundingClientRect();
      const newScale = Math.min(view.maxScale, Math.max(view.minScale, pinchState.scale * (dist / Math.max(10, pinchState.dist))));
      const ratio = newScale / pinchState.scale;

      const origMidX = pinchState.midX - rect.left;
      const origMidY = pinchState.midY - rect.top;
      const curMidX = midX - rect.left;
      const curMidY = midY - rect.top;

      view.scale = newScale;
      view.tx = curMidX - (origMidX - pinchState.tx) * ratio;
      view.ty = curMidY - (origMidY - pinchState.ty) * ratio;
      applyTransform(false);
    }
  });

  function onPointerEnd(e) {
    const wasSingleTap = pointers.size === 1 && dragStart && !isDragging;
    const tapTarget = dragStart?.target;
    pointers.delete(e.pointerId);

    if (pointers.size < 2) pinchState = null;
    if (pointers.size === 1) {
      const [pt] = pointers.values();
      dragStart = { x: pt.x, y: pt.y, tx: view.tx, ty: view.ty, target: null };
      isDragging = true; // prevent accidental tap after lifting second finger
    } else if (pointers.size === 0) {
      elViewport.classList.remove('dragging');
      dragStart = null;
      isDragging = false;
    }

    if (wasSingleTap && tapTarget) {
      const cellEl = tapTarget.closest('.cell');
      if (cellEl && !cellEl.classList.contains('black')) {
        selectCell(Number(cellEl.dataset.r), Number(cellEl.dataset.c), null, false);
      }
    }
  }

  elViewport.addEventListener('pointerup', onPointerEnd);
  elViewport.addEventListener('pointercancel', onPointerEnd);
  // Stop iOS Safari native double-tap / Smart Zoom on the 1800x1800 grid while keeping pointer events & button clicks intact
  ['touchstart', 'touchmove', 'touchend'].forEach((evt) => {
    elViewport.addEventListener(evt, (e) => {
      if (!e.target.closest('.floating-controls, .pause-overlay')) {
        e.preventDefault();
      }
    }, { passive: false });
  });

  // Desktop Mouse Wheel Zoom
  elViewport.addEventListener('wheel', (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    zoomAt(view.scale * factor, e.clientX, e.clientY, false);
  }, { passive: false });

  // =========================================================================
  // 8. Progress & Solving Timer
  // =========================================================================
  function countProgress() {
    let filledCells = 0;
    for (const [r, c] of playableCoords) {
      if (state.cells[`${r},${c}`]) filledCells++;
    }
    let filledA = 0;
    for (const num of wordOrder.A) if (isWordFilled('A', num)) filledA++;
    let filledD = 0;
    for (const num of wordOrder.D) if (isWordFilled('D', num)) filledD++;
    return { filledCells, filledA, filledD, filledWords: filledA + filledD };
  }

  function updateProgress() {
    const { filledCells } = countProgress();
    const pct = (filledCells / TOTAL_PLAYABLE) * 100;
    elProgressBadge.textContent = pct < 1 && filledCells > 0 ? '<1%' : `${Math.floor(pct)}%`;
    elProgressBadge.title = `${filledCells.toLocaleString()} / ${TOTAL_PLAYABLE.toLocaleString()} squares filled`;
    elProgressFill.style.width = `${pct.toFixed(2)}%`;
  }

  function updateBackupBadge() {
    const dirty = (state.editsSinceBackup || 0) >= 20;
    elBackupDot.classList.toggle('hidden', !dirty);
  }

  function formatTime(secs) {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  function togglePause(forceState = null) {
    isPaused = forceState !== null ? forceState : !isPaused;
    elPauseOverlay.classList.toggle('hidden', !isPaused);
    elBtnTimer.classList.toggle('paused', isPaused);
    if (isPaused) {
      const { filledCells } = countProgress();
      elPauseStats.textContent = `${filledCells.toLocaleString()} / ${TOTAL_PLAYABLE.toLocaleString()} squares filled • ${formatTime(state.elapsedSeconds)}`;
    }
  }

  setInterval(() => {
    if (!isPaused && document.visibilityState === 'visible' && !anyModalOpen()) {
      state.elapsedSeconds++;
      elTimer.textContent = formatTime(state.elapsedSeconds);
      if (state.elapsedSeconds % 15 === 0) persistState(true);
    }
  }, 1000);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persistState(true);
  });

  // =========================================================================
  // 9. Interactive 50x50 Mini-Map Modal
  // =========================================================================
  const elMinimapModal = document.getElementById('modal-minimap');
  const elMinimapCanvas = document.getElementById('minimap-canvas');
  const elMinimapSub = document.getElementById('minimap-subtitle');
  const mmCtx = elMinimapCanvas.getContext('2d');

  function renderMinimap() {
    const W = elMinimapCanvas.width;
    const step = W / SIZE;
    const dark = document.documentElement.dataset.theme === 'dark';

    mmCtx.fillStyle = dark ? '#050506' : '#121212';
    mmCtx.fillRect(0, 0, W, W);

    const activeWord = getActiveWord();
    const wordSet = new Set(activeWord ? activeWord.cells.map(([r, c]) => `${r},${c}`) : []);

    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        if (isBlack[r][c]) continue;
        const key = `${r},${c}`;
        if (r === state.cursor.r && c === state.cursor.c) {
          mmCtx.fillStyle = '#ffda00';
        } else if (wordSet.has(key)) {
          mmCtx.fillStyle = '#60a5fa';
        } else if (state.cells[key]) {
          mmCtx.fillStyle = state.pencil[key] ? '#9ca3af' : '#2563eb';
        } else {
          mmCtx.fillStyle = dark ? '#2a2e36' : '#ffffff';
        }
        mmCtx.fillRect(c * step + 0.5, r * step + 0.5, step - 1, step - 1);
      }
    }

    // Center fold subtle line
    mmCtx.strokeStyle = 'rgba(239, 68, 68, 0.35)';
    mmCtx.lineWidth = 1;
    mmCtx.beginPath();
    mmCtx.moveTo(25 * step, 0);
    mmCtx.lineTo(25 * step, W);
    mmCtx.stroke();

    // Draw current viewport outline
    const rect = elViewport.getBoundingClientRect();
    const c0 = (-view.tx / view.scale - STAGE_PAD) / CELL_PX;
    const r0 = (-view.ty / view.scale - STAGE_PAD) / CELL_PX;
    const cw = (rect.width / view.scale) / CELL_PX;
    const ch = (rect.height / view.scale) / CELL_PX;
    mmCtx.strokeStyle = '#ef4444';
    mmCtx.lineWidth = 2;
    mmCtx.strokeRect(c0 * step, r0 * step, cw * step, ch * step);

    const { filledCells } = countProgress();
    elMinimapSub.textContent = `${filledCells.toLocaleString()} / ${TOTAL_PLAYABLE.toLocaleString()} squares filled — tap to jump`;
  }

  function jumpFromMinimap(clientX, clientY, closeAfter = false) {
    const rect = elMinimapCanvas.getBoundingClientRect();
    const c = Math.max(0, Math.min(SIZE - 1, Math.floor(((clientX - rect.left) / rect.width) * SIZE)));
    const r = Math.max(0, Math.min(SIZE - 1, Math.floor(((clientY - rect.top) / rect.height) * SIZE)));
    const nearest = findNearestPlayable(r, c);
    if (nearest) {
      selectCell(nearest[0], nearest[1], null, true);
      if (closeAfter) closeModal(elMinimapModal);
      else renderMinimap();
    }
  }

  function findNearestPlayable(r, c) {
    if (!isBlack[r][c]) return [r, c];
    for (let d = 1; d < SIZE; d++) {
      for (let dr = -d; dr <= d; dr++) {
        for (let dc = -d; dc <= d; dc++) {
          const nr = r + dr, nc = c + dc;
          if (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE && !isBlack[nr][nc]) {
            return [nr, nc];
          }
        }
      }
    }
    return null;
  }

  elMinimapCanvas.addEventListener('pointerdown', (e) => {
    jumpFromMinimap(e.clientX, e.clientY, true);
  });

  document.querySelectorAll('[data-jump]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [r, c] = btn.dataset.jump.split(',').map(Number);
      const nearest = findNearestPlayable(r, c);
      if (nearest) {
        selectCell(nearest[0], nearest[1], null, true);
        closeModal(elMinimapModal);
      }
    });
  });

  document.getElementById('btn-jump-empty').addEventListener('click', () => {
    const empty = playableCoords.find(([r, c]) => !state.cells[`${r},${c}`]);
    if (empty) {
      selectCell(empty[0], empty[1], null, true);
      closeModal(elMinimapModal);
    } else {
      showToast('Every square is filled!');
    }
  });

  // =========================================================================
  // 10. Searchable Clues Drawer
  // =========================================================================
  const elCluesModal = document.getElementById('modal-clues');
  const elCluesList = document.getElementById('clues-list');
  const elCluesSearch = document.getElementById('clues-search');
  const elCountA = document.getElementById('count-across');
  const elCountD = document.getElementById('count-down');
  let cluesTab = 'A';
  let cluesFilter = 'all';

  function renderCluesDrawer() {
    const { filledA, filledD } = countProgress();
    elCountA.textContent = `${filledA}/${wordOrder.A.length}`;
    elCountD.textContent = `${filledD}/${wordOrder.D.length}`;

    document.querySelectorAll('.seg-tab').forEach((t) =>
      t.classList.toggle('active', t.dataset.dir === cluesTab)
    );
    document.querySelectorAll('.filter-chips .chip-btn').forEach((b) =>
      b.classList.toggle('active', b.dataset.filter === cluesFilter)
    );

    const q = elCluesSearch.value.trim().toLowerCase();
    const curWord = getActiveWord();
    const frag = document.createDocumentFragment();
    let count = 0;

    for (const num of wordOrder[cluesTab]) {
      const w = words[cluesTab][num];
      const text = getClueText(cluesTab, num);
      const isBlank = !w.defaultClue;
      const filled = isWordFilled(cluesTab, num);

      if (cluesFilter === 'unfilled' && filled) continue;
      if (cluesFilter === 'filled' && !filled) continue;
      if (cluesFilter === 'blank' && !isBlank) continue;

      if (q && !String(num).includes(q) && !text.toLowerCase().includes(q)) continue;

      const item = document.createElement('div');
      item.className = 'clue-item';
      if (filled) item.classList.add('completed');
      if (curWord && curWord.dir === cluesTab && curWord.num === num) item.classList.add('current');

      const numEl = document.createElement('div');
      numEl.className = 'clue-item-num';
      numEl.textContent = num;

      const mainEl = document.createElement('div');
      mainEl.className = 'clue-item-main';

      const textEl = document.createElement('div');
      textEl.className = 'clue-item-text' + (!text ? ' blank' : '');
      textEl.textContent = text || '(Blank clue on sheet)';

      const pattern = w.cells.map(([r, c]) => {
        const v = state.cells[`${r},${c}`];
        return v ? (v.length > 1 ? `[${v}]` : v) : '·';
      }).join('');

      const patEl = document.createElement('div');
      patEl.className = 'clue-item-pattern';
      patEl.textContent = `${pattern} (${w.cells.length})`;

      mainEl.appendChild(textEl);
      mainEl.appendChild(patEl);
      item.appendChild(numEl);
      item.appendChild(mainEl);

      item.addEventListener('click', () => {
        jumpToWord(cluesTab, num, true);
        closeModal(elCluesModal);
      });

      frag.appendChild(item);
      count++;
    }

    elCluesList.innerHTML = '';
    if (count === 0) {
      const empty = document.createElement('div');
      empty.style.cssText = 'padding:32px;text-align:center;color:var(--text-muted);font-size:0.9rem;';
      empty.textContent = 'No clues match this filter.';
      elCluesList.appendChild(empty);
    } else {
      elCluesList.appendChild(frag);
      const curEl = elCluesList.querySelector('.clue-item.current');
      if (curEl) curEl.scrollIntoView({ block: 'center' });
    }
  }

  document.querySelectorAll('.seg-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      cluesTab = tab.dataset.dir;
      renderCluesDrawer();
    });
  });

  document.querySelectorAll('.filter-chips .chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      cluesFilter = btn.dataset.filter;
      renderCluesDrawer();
    });
  });

  elCluesSearch.addEventListener('input', renderCluesDrawer);

  // =========================================================================
  // 11. Backup & Restore (JSON File + Web Share + Compact Sync Code)
  // =========================================================================
  const elBackupModal = document.getElementById('modal-backup');
  const elImportPreview = document.getElementById('import-preview');
  const elImportDesc = document.getElementById('import-preview-desc');
  const elSyncInput = document.getElementById('sync-code-input');
  const elBtnShare = document.getElementById('btn-share-file');

  function buildBackupPayload() {
    return {
      app: 'supermega-2026',
      version: 1,
      exportedAt: new Date().toISOString(),
      elapsedSeconds: state.elapsedSeconds,
      cursor: state.cursor,
      cells: state.cells,
      pencil: state.pencil,
      customClues: state.customClues
    };
  }

  // Compact RLE sync code encoding (SM26:<base64>)
  function encodeSyncCode() {
    let gridStr = '';
    let pencilStr = '';
    let emptyRun = 0;
    let pRun = 0;

    for (const [r, c] of playableCoords) {
      const key = `${r},${c}`;
      const val = state.cells[key] || '';
      if (!val) {
        emptyRun++;
      } else {
        if (emptyRun > 0) {
          gridStr += `~${emptyRun}.`;
          emptyRun = 0;
        }
        gridStr += val.length > 1 ? `[${val}]` : val;
      }

      if (val && state.pencil[key]) {
        if (pRun > 0) {
          pencilStr += `${pRun}.`;
          pRun = 0;
        }
        pencilStr += 'P';
      } else {
        pRun++;
      }
    }

    const compact = {
      v: 1,
      t: state.elapsedSeconds,
      g: gridStr,
      p: pencilStr,
      c: Object.keys(state.customClues).length ? state.customClues : undefined,
      at: new Date().toISOString()
    };
    const json = JSON.stringify(compact);
    const bytes = new TextEncoder().encode(json);
    let bin = '';
    bytes.forEach((b) => (bin += String.fromCharCode(b)));
    return 'SM26:' + btoa(bin);
  }

  function decodeSyncCode(code) {
    const trimmed = code.trim();
    if (trimmed.startsWith('{')) {
      return parseBackupObject(JSON.parse(trimmed));
    }
    if (!trimmed.startsWith('SM26:')) {
      throw new Error('Code must start with SM26:');
    }
    const bin = atob(trimmed.slice(5).replace(/\s+/g, ''));
    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
    const obj = JSON.parse(new TextDecoder().decode(bytes));
    if (obj.v !== 1 || typeof obj.g !== 'string') {
      throw new Error('Unrecognized sync code format');
    }

    const cells = {};
    const pencil = {};

    // Parse RLE grid string
    let idx = 0;
    const g = obj.g;
    for (let i = 0; i < g.length && idx < playableCoords.length; ) {
      if (g[i] === '~') {
        const dot = g.indexOf('.', i);
        const count = parseInt(g.slice(i + 1, dot), 10);
        idx += count;
        i = dot + 1;
      } else if (g[i] === '[') {
        const end = g.indexOf(']', i);
        const [r, c] = playableCoords[idx++];
        cells[`${r},${c}`] = g.slice(i + 1, end);
        i = end + 1;
      } else {
        const [r, c] = playableCoords[idx++];
        cells[`${r},${c}`] = g[i];
        i++;
      }
    }

    // Parse RLE pencil string ('P' = pencil cell, '<n>.' = skip n cells)
    if (obj.p) {
      let pidx = 0;
      const p = obj.p;
      for (let i = 0; i < p.length && pidx < playableCoords.length; ) {
        if (p[i] === 'P') {
          const [r, c] = playableCoords[pidx++];
          const key = `${r},${c}`;
          if (cells[key]) pencil[key] = true;
          i++;
        } else {
          const dot = p.indexOf('.', i);
          if (dot === -1) break;
          pidx += parseInt(p.slice(i, dot), 10);
          i = dot + 1;
        }
      }
    }

    return {
      cells,
      pencil,
      customClues: obj.c || {},
      elapsedSeconds: obj.t || 0,
      exportedAt: obj.at || null
    };
  }

  function parseBackupObject(obj) {
    if (!obj || typeof obj !== 'object' || !obj.cells || typeof obj.cells !== 'object') {
      throw new Error('Invalid backup file');
    }
    const cleanCells = {};
    const cleanPencil = {};
    for (const [k, v] of Object.entries(obj.cells)) {
      if (typeof v === 'string' && v.trim()) {
        const [r, c] = k.split(',').map(Number);
        if (r >= 0 && r < SIZE && c >= 0 && c < SIZE && !isBlack[r][c]) {
          cleanCells[k] = v.trim().toUpperCase().slice(0, 12);
          if (obj.pencil?.[k]) cleanPencil[k] = true;
        }
      }
    }
    return {
      cells: cleanCells,
      pencil: cleanPencil,
      customClues: obj.customClues && typeof obj.customClues === 'object' ? obj.customClues : {},
      elapsedSeconds: Number(obj.elapsedSeconds) || 0,
      exportedAt: obj.exportedAt || null
    };
  }

  function openBackupModal() {
    const { filledCells, filledWords } = countProgress();
    document.getElementById('stat-cells').textContent = `${filledCells.toLocaleString()} / ${TOTAL_PLAYABLE.toLocaleString()}`;
    document.getElementById('stat-words').textContent = `${filledWords} / ${TOTAL_WORDS}`;
    document.getElementById('stat-since-backup').textContent = String(state.editsSinceBackup || 0);

    const savedAt = state.updatedAt ? new Date(state.updatedAt).toLocaleString() : 'Just now';
    document.getElementById('backup-status').textContent = `Auto-saved locally • ${savedAt}`;

    elImportPreview.classList.add('hidden');
    pendingImport = null;
    elSyncInput.value = '';

    // Show Web Share button if supported with files
    if (navigator.share && navigator.canShare) {
      const testFile = new File(['{}'], 'test.json', { type: 'application/json' });
      elBtnShare.classList.toggle('hidden', !navigator.canShare({ files: [testFile] }));
    }

    openModal(elBackupModal);
  }

  function markBackupDone() {
    state.lastBackupAt = new Date().toISOString();
    state.editsSinceBackup = 0;
    persistState(true);
    document.getElementById('stat-since-backup').textContent = '0';
  }

  document.getElementById('btn-export-file').addEventListener('click', () => {
    const payload = buildBackupPayload();
    const date = new Date().toISOString().slice(0, 10);
    const filename = `supermega-2026-backup-${date}.json`;
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    markBackupDone();
    showToast(`Downloaded ${filename}`);
  });

  elBtnShare.addEventListener('click', async () => {
    try {
      const payload = buildBackupPayload();
      const date = new Date().toISOString().slice(0, 10);
      const file = new File(
        [JSON.stringify(payload, null, 2)],
        `supermega-2026-backup-${date}.json`,
        { type: 'application/json' }
      );
      await navigator.share({ title: 'Super Mega Crossword Backup', files: [file] });
      markBackupDone();
      showToast('Backup shared!');
    } catch (err) {
      if (err?.name !== 'AbortError') showToast('Share cancelled or unavailable');
    }
  });

  document.getElementById('input-import-file').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = parseBackupObject(JSON.parse(reader.result));
        showImportPreview(parsed, file.name);
      } catch (err) {
        showToast('Could not read backup file');
      }
      e.target.value = '';
    };
    reader.readAsText(file);
  });

  document.getElementById('btn-copy-code').addEventListener('click', async () => {
    const code = encodeSyncCode();
    try {
      await navigator.clipboard.writeText(code);
      markBackupDone();
      showToast(`Backup code copied (${code.length} chars)`);
    } catch (_) {
      elSyncInput.value = code;
      elSyncInput.select();
      showToast('Code placed in box — copy it manually');
    }
  });

  document.getElementById('btn-import-code').addEventListener('click', () => {
    const raw = elSyncInput.value.trim();
    if (!raw) {
      showToast('Paste a SM26:... backup code first');
      return;
    }
    try {
      const parsed = decodeSyncCode(raw);
      showImportPreview(parsed, 'Sync Code');
    } catch (err) {
      showToast('Invalid backup code');
    }
  });

  function showImportPreview(parsed, sourceName) {
    pendingImport = parsed;
    const count = Object.keys(parsed.cells).length;
    const when = parsed.exportedAt ? ` from ${new Date(parsed.exportedAt).toLocaleString()}` : '';
    elImportDesc.textContent = `${sourceName}: ${count.toLocaleString()} filled squares${when}. Merge keeps your existing letters and fills blanks; Replace overwrites your grid.`;
    elImportPreview.classList.remove('hidden');
    elImportPreview.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  document.getElementById('btn-confirm-merge').addEventListener('click', () => {
    if (!pendingImport) return;
    let added = 0;
    for (const [k, v] of Object.entries(pendingImport.cells)) {
      if (!state.cells[k]) {
        state.cells[k] = v;
        if (pendingImport.pencil[k]) state.pencil[k] = true;
        added++;
      }
    }
    state.customClues = { ...pendingImport.customClues, ...state.customClues };
    state.elapsedSeconds = Math.max(state.elapsedSeconds, pendingImport.elapsedSeconds);
    elTimer.textContent = formatTime(state.elapsedSeconds);
    renderAllCells();
    updateClueBar();
    persistState(true);
    closeModal(elBackupModal);
    showToast(`Merged! Added ${added} new square${added === 1 ? '' : 's'}`);
  });

  document.getElementById('btn-confirm-replace').addEventListener('click', () => {
    if (!pendingImport) return;
    state.cells = { ...pendingImport.cells };
    state.pencil = { ...pendingImport.pencil };
    state.customClues = { ...pendingImport.customClues };
    state.elapsedSeconds = pendingImport.elapsedSeconds;
    state.editsSinceBackup = 0;
    elTimer.textContent = formatTime(state.elapsedSeconds);
    renderAllCells();
    updateClueBar();
    persistState(true);
    closeModal(elBackupModal);
    showToast(`Restored ${Object.keys(state.cells).length.toLocaleString()} squares`);
  });

  document.getElementById('btn-cancel-import').addEventListener('click', () => {
    pendingImport = null;
    elImportPreview.classList.add('hidden');
  });

  // =========================================================================
  // 12. Edit / Annotate Clue Modal
  // =========================================================================
  const elEditClueModal = document.getElementById('modal-edit-clue');
  const elEditClueInput = document.getElementById('edit-clue-input');
  let editingClueTarget = null;

  document.getElementById('btn-edit-clue').addEventListener('click', () => {
    const w = getActiveWord();
    if (!w) return;
    editingClueTarget = { dir: w.dir, num: w.num };
    document.getElementById('edit-clue-title').textContent = `Edit ${w.num}${w.dir === 'A' ? ' Across' : ' Down'}`;
    elEditClueInput.value = getClueText(w.dir, w.num);
    openModal(elEditClueModal);
    setTimeout(() => elEditClueInput.focus(), 80);
  });

  document.getElementById('btn-save-clue').addEventListener('click', () => {
    if (!editingClueTarget) return;
    const { dir, num } = editingClueTarget;
    const val = elEditClueInput.value.trim();
    const key = `${dir}:${num}`;
    if (val === words[dir][num].defaultClue) delete state.customClues[key];
    else state.customClues[key] = val;
    updateClueBar();
    persistState(true);
    closeModal(elEditClueModal);
    showToast('Clue updated');
  });

  document.getElementById('btn-reset-clue').addEventListener('click', () => {
    if (!editingClueTarget) return;
    const { dir, num } = editingClueTarget;
    delete state.customClues[`${dir}:${num}`];
    updateClueBar();
    persistState(true);
    closeModal(elEditClueModal);
    showToast('Restored original clue');
  });

  // =========================================================================
  // 13. Settings, Theme & Grid Tools
  // =========================================================================
  const elSettingsModal = document.getElementById('modal-settings');

  function applyTheme() {
    let resolved = settings.theme;
    if (resolved === 'system') {
      resolved = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.dataset.theme = resolved;
    document.getElementById('theme-color-meta').setAttribute('content', resolved === 'dark' ? '#111214' : '#ffffff');
    document.querySelectorAll('#theme-picker button').forEach((b) =>
      b.classList.toggle('active', b.dataset.theme === settings.theme)
    );
  }

  function applySettingsUI() {
    applyTheme();
    elGrid.classList.toggle('show-fold', settings.showFold);
    elKeyboard.classList.toggle('hidden', !settings.showKeyboard);
    document.getElementById('opt-fold').checked = settings.showFold;
    document.getElementById('opt-keyboard').checked = settings.showKeyboard;
    document.getElementById('opt-skip-filled').checked = settings.skipFilled;
    document.getElementById('opt-auto-next').checked = settings.autoNext;
    document.getElementById('opt-auto-center').checked = settings.autoCenter;
    document.getElementById('opt-haptics').checked = settings.haptics;
    computeMinScale();
    applyTransform(false);
  }

  document.querySelectorAll('#theme-picker button').forEach((btn) => {
    btn.addEventListener('click', () => {
      settings.theme = btn.dataset.theme;
      saveSettings();
      applyTheme();
    });
  });

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (settings.theme === 'system') applyTheme();
  });

  const bindToggle = (id, key) => {
    document.getElementById(id).addEventListener('change', (e) => {
      settings[key] = e.target.checked;
      saveSettings();
      applySettingsUI();
    });
  };
  bindToggle('opt-fold', 'showFold');
  bindToggle('opt-keyboard', 'showKeyboard');
  bindToggle('opt-skip-filled', 'skipFilled');
  bindToggle('opt-auto-next', 'autoNext');
  bindToggle('opt-auto-center', 'autoCenter');
  bindToggle('opt-haptics', 'haptics');

  document.getElementById('btn-clear-word').addEventListener('click', () => {
    const w = getActiveWord();
    if (!w) return;
    for (const [r, c] of w.cells) {
      delete state.cells[`${r},${c}`];
      delete state.pencil[`${r},${c}`];
      renderCell(r, c);
    }
    updateProgress();
    persistState(true);
    closeModal(elSettingsModal);
    showToast(`Cleared ${w.num}${w.dir}`);
  });

  document.getElementById('btn-pencil-to-ink').addEventListener('click', () => {
    const keys = Object.keys(state.pencil);
    if (!keys.length) {
      showToast('No pencil marks to convert');
      return;
    }
    state.pencil = {};
    for (const k of keys) {
      const [r, c] = k.split(',').map(Number);
      renderCell(r, c);
    }
    persistState(true);
    closeModal(elSettingsModal);
    showToast(`Converted ${keys.length} pencil square${keys.length === 1 ? '' : 's'} to ink`);
  });

  document.getElementById('btn-clear-pencil').addEventListener('click', () => {
    const keys = Object.keys(state.pencil);
    if (!keys.length) {
      showToast('No pencil marks to clear');
      return;
    }
    if (!confirm(`Clear all ${keys.length} pencil squares?`)) return;
    for (const k of keys) {
      delete state.cells[k];
      delete state.pencil[k];
      const [r, c] = k.split(',').map(Number);
      renderCell(r, c);
    }
    updateProgress();
    persistState(true);
    closeModal(elSettingsModal);
    showToast(`Cleared ${keys.length} pencil squares`);
  });

  document.getElementById('btn-reset-puzzle').addEventListener('click', () => {
    const { filledCells } = countProgress();
    if (filledCells > 0) {
      if (!confirm(`Erase ALL ${filledCells} filled squares and reset the timer? (Consider downloading a backup first!)`)) return;
      if (!confirm('Are you 100% sure? This cannot be undone without a backup.')) return;
    }
    state = freshState();
    elTimer.textContent = '0:00';
    renderAllCells();
    selectCell(0, 0, 'A', true);
    persistState(true);
    closeModal(elSettingsModal);
    showToast('Puzzle reset');
  });

  // =========================================================================
  // 14. Modal Helpers, Toast, Keyboard & Button Listeners
  // =========================================================================
  function openModal(modal) {
    modal.classList.remove('hidden');
  }

  function closeModal(modal) {
    modal.classList.add('hidden');
  }

  function anyModalOpen() {
    return Boolean(document.querySelector('.modal:not(.hidden)'));
  }

  document.querySelectorAll('.modal').forEach((modal) => {
    modal.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', () => closeModal(modal));
    });
  });

  let toastTimer = null;
  function showToast(msg) {
    elToast.textContent = msg;
    elToast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => elToast.classList.add('hidden'), 2400);
  }

  function isTouchDevice() {
    return 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  }

  // Header buttons
  elBtnTimer.addEventListener('click', () => togglePause());
  document.getElementById('btn-resume').addEventListener('click', () => togglePause(false));
  document.getElementById('btn-minimap').addEventListener('click', () => {
    renderMinimap();
    openModal(elMinimapModal);
  });
  document.getElementById('btn-clues').addEventListener('click', () => {
    cluesTab = state.cursor.dir;
    renderCluesDrawer();
    openModal(elCluesModal);
  });
  elPencilBtn.addEventListener('click', togglePencilMode);
  document.getElementById('btn-backup').addEventListener('click', openBackupModal);
  document.getElementById('btn-settings').addEventListener('click', () => openModal(elSettingsModal));

  // Clue bar controls
  document.getElementById('btn-prev-clue').addEventListener('click', () => stepClue(-1));
  document.getElementById('btn-next-clue').addEventListener('click', () => stepClue(1));
  elClueDisplay.addEventListener('click', toggleDirection);

  // Floating Zoom & Center buttons
  document.getElementById('btn-center').addEventListener('click', () => {
    centerOnCell(state.cursor.r, state.cursor.c, true);
  });
  document.getElementById('btn-zoom-in').addEventListener('click', () => {
    const rect = elViewport.getBoundingClientRect();
    zoomAt(view.scale * 1.25, rect.left + rect.width / 2, rect.top + rect.height / 2, true);
  });
  document.getElementById('btn-zoom-out').addEventListener('click', () => {
    const rect = elViewport.getBoundingClientRect();
    zoomAt(view.scale * 0.8, rect.left + rect.width / 2, rect.top + rect.height / 2, true);
  });
  document.getElementById('btn-zoom-reset').addEventListener('click', () => {
    const rect = elViewport.getBoundingClientRect();
    const target = Math.abs(view.scale - 1) < 0.08 ? view.minScale : 1;
    zoomAt(target, rect.left + rect.width / 2, rect.top + rect.height / 2, true);
    if (target === 1) centerOnCell(state.cursor.r, state.cursor.c, true);
  });

  // Rebus bar events
  elRebusInput.addEventListener('input', applyRebusBuffer);
  elRebusInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault();
      exitRebusMode(e.key === 'Enter');
    }
  });
  document.getElementById('btn-rebus-done').addEventListener('click', () => exitRebusMode(true));

  // Haptic feedback helper:
  // - Android / Vibration API: crisp 8ms tick via navigator.vibrate
  // - iOS Safari 17.4+: clicks hidden <label> linked to <input type="checkbox" switch>
  //   inside touchend/click to trigger the native Taptic Engine
  const elHapticLabel = document.getElementById('haptic-label');
  const hasVibrate = typeof navigator.vibrate === 'function';

  function triggerHapticDown() {
    if (!settings.haptics) return;
    if (hasVibrate) {
      try { navigator.vibrate(8); } catch (_) {}
    }
  }

  function triggerHapticTap() {
    if (!settings.haptics) return;
    if (hasVibrate) {
      try { navigator.vibrate(8); } catch (_) {}
      return;
    }
    if (elHapticLabel) {
      try { elHapticLabel.click(); } catch (_) {}
    }
  }

  // On-Screen Keyboard events (pointerdown for zero-latency mobile typing!)
  elKeyboard.addEventListener('pointerdown', (e) => {
    const btn = e.target.closest('.kb-key');
    if (!btn) return;
    e.preventDefault();
    triggerHapticDown();
    btn.classList.add('pressed');
    setTimeout(() => btn.classList.remove('pressed'), 90);

    if (btn.dataset.key) {
      enterLetter(btn.dataset.key);
    } else if (btn.dataset.action === 'backspace') {
      handleBackspace();
    } else if (btn.dataset.action === 'rebus') {
      toggleRebusMode();
    }
  });

  // Trigger iOS Safari Taptic Engine on touchend (Safari requires rising-edge trusted gesture)
  elKeyboard.addEventListener('touchend', (e) => {
    if (hasVibrate || !settings.haptics) return;
    const btn = e.target.closest('.kb-key');
    if (!btn || !elHapticLabel) return;
    try { elHapticLabel.click(); } catch (_) {}
  }, { passive: true });

  // Physical Keyboard support (Desktop / Bluetooth Keyboard)
  document.addEventListener('keydown', (e) => {
    if (anyModalOpen()) {
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal:not(.hidden)').forEach(closeModal);
      }
      return;
    }
    if (document.activeElement === elRebusInput) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (/^[a-zA-Z]$/.test(e.key)) {
      e.preventDefault();
      enterLetter(e.key.toUpperCase());
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      handleBackspace();
    } else if (e.key === ' ') {
      e.preventDefault();
      toggleDirection();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      stepClue(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      stepClue(1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      moveArrow(0, 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      moveArrow(0, -1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveArrow(1, 0);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveArrow(-1, 0);
    } else if (e.key === 'Escape' && rebusMode) {
      e.preventDefault();
      exitRebusMode(false);
    }
  });

  window.addEventListener('resize', () => {
    computeMinScale();
    applyTransform(false);
  });

  // =========================================================================
  // 15. Boot & PWA Service Worker Registration
  // =========================================================================
  buildGridDOM();
  renderAllCells();
  elTimer.textContent = formatTime(state.elapsedSeconds);
  applySettingsUI();

  // Pick a comfortable initial zoom for phone vs desktop
  computeMinScale();
  view.scale = window.innerWidth < 500 ? 0.92 : 0.85;
  selectCell(state.cursor.r, state.cursor.c, state.cursor.dir, true);
  updateBackupBadge();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {});
  }
  } // end bootPuzzle

  initSecurityGate();
})();
