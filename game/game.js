/*
 * Endless Runner prototype implementation.
 *
 * This script powers the game logic, UI state transitions and telemetry
 * dispatch. It is written as a single ES module with no external
 * dependencies. Configuration is loaded from query parameters or the
 * default manifest embedded below. All mutable globals live inside
 * the closure created by the top level immediately invoked function.
 */

(() => {
  'use strict';

  /* ------------------------------------------------------------------
   * Configuration and defaults
   *
   * The manifest defines default values for assets, theme tokens and
   * gameplay options. Query parameters and base64 encoded JSON can
   * override these values at runtime. We embed the manifest here so
   * there is no additional network request on first load.
   */
  const manifestDefaults = {
    id: 'endless-runner',
    version: '1.0.0',
    assets: {
      player: { path: '../assets/player.png', w: 128, h: 128 },
      obstacle: { path: '../assets/obstacle.png', w: 128, h: 128 },
      collectible: { path: '../assets/coin.png', w: 96, h: 96 },
      parallax_far: { path: '../assets/parallax_far.png' },
      parallax_mid: { path: '../assets/parallax_mid.png' },
      parallax_near: { path: '../assets/parallax_near.png' }
    },
    theme: {
      primary: '#0EA5E9',
      accent: '#F59E0B',
      text: '#FFFFFF',
      hudBg: '#000000',
      hudAlpha: 0.6,
      cornerRadius: 12,
      shadow: true
    },
    options: {
      doubleJump: false,
      sessionSeconds: 60,
      attemptsPerDay: 0,
      speedBase: 3.2,
      speedRamp: 0.0025,
      spawnRateObstacle: 1.0,
      spawnRateCollectible: 0.6,
      thresholds: [100, 250, 500]
    }
  };

  /* Inline SVG icons for UI controls. Using inline strings avoids
   * additional network requests. They are defined with currentColor so
   * they inherit the button's color. */
  const ICONS = {
    pause: `<svg viewBox="0 0 24 24" width="20" height="20"><rect x="5" y="4" width="4" height="16" fill="currentColor"/><rect x="15" y="4" width="4" height="16" fill="currentColor"/></svg>`,
    play: `<svg viewBox="0 0 24 24" width="20" height="20"><polygon points="5,4 19,12 5,20" fill="currentColor"/></svg>`,
    soundOn: `<svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="2" fill="none"><path d="M3 9v6h4l5 5V4L7 9H3z" fill="currentColor" stroke="none"/><path d="M16 8a3 3 0 0 1 0 8"/><path d="M19 5a6 6 0 0 1 0 14"/></svg>`,
    soundOff: `<svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="2" fill="none"><path d="M3 9v6h4l5 5V4L7 9H3z" fill="currentColor" stroke="none"/><line x1="16" y1="8" x2="22" y2="14"/><line x1="22" y1="8" x2="16" y2="14"/></svg>`
  };

  /**
   * Parse the query parameters from the URL into a plain object. Values
   * are decoded using decodeURIComponent.
   */
  function parseQuery() {
    const params = {};
    const query = location.search.substring(1);
    if (!query) return params;
    for (const part of query.split('&')) {
      const [key, value = ''] = part.split('=');
      params[decodeURIComponent(key)] = decodeURIComponent(value);
    }
    return params;
  }

  /**
   * Decode a base64‑encoded JSON string. If decoding fails the default
   * value is returned.
   *
   * @param {string} encoded Base64 encoded JSON string
   * @param {any} def Default value to return on error
   */
  function decodeJSONParam(encoded, def) {
    try {
      const json = atob(encoded);
      return JSON.parse(json);
    } catch (e) {
      return def;
    }
  }

  /**
   * Apply theme tokens to the document by setting CSS custom properties
   * on the root element. Alpha values are handled separately.
   *
   * @param {object} theme Theme object
   */
  function applyTheme(theme) {
    const root = document.documentElement;
    const keys = ['primary', 'accent', 'text', 'hudBg'];
    keys.forEach(key => {
      if (theme[key]) root.style.setProperty(`--${key.replace(/([A-Z])/g, '-$1').toLowerCase()}`, theme[key]);
    });
    if (typeof theme.hudAlpha === 'number') {
      root.style.setProperty('--hud-alpha', theme.hudAlpha);
    }
    if (typeof theme.cornerRadius !== 'undefined') {
      root.style.setProperty('--corner-radius', theme.cornerRadius + 'px');
    }
    if (theme.shadow === false) {
      root.style.setProperty('--shadow', 'none');
    }
  }

  /**
   * Preload an image and return a promise that resolves once the image
   * has loaded. If the load fails the promise still resolves with
   * `null` to allow the game to draw placeholders.
   *
   * @param {string} src URL of the image
   * @returns {Promise<HTMLImageElement|null>}
   */
  function loadImage(src) {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  /**
   * Retrieve the persisted JSON value from localStorage. On error or
   * missing entry return the provided fallback.
   *
   * @param {string} key Storage key
   * @param {any} fallback Fallback value
   */
  function getStoredJSON(key, fallback) {
    try {
      const val = localStorage.getItem(key);
      return val ? JSON.parse(val) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  /**
   * Persist a JSON value in localStorage. Errors are silently ignored.
   *
   * @param {string} key Storage key
   * @param {any} value Value to store
   */
  function setStoredJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      // ignore
    }
  }

  /**
   * Simple clamp utility to constrain a value between min and max.
   */
  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  /**
   * Determine the start of today (midnight) in epoch milliseconds, used
   * for attempt gating.
   */
  function startOfToday() {
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    return now.getTime();
  }

  /* ------------------------------------------------------------------
   * Main game implementation
   */
  // Parse query parameters and apply configuration overrides
  const query = parseQuery();
  const cid = query.cid || '';
  const uid = query.uid || '';
  const variant = query.variant || '';
  const locale = query.locale || 'en';
  const highRes = query.highRes === 'true' || query.highRes === '1';

  // Allow theme/asset overrides via base64 JSON
  const themeOverrides = query.theme ? decodeJSONParam(query.theme, {}) : {};
  const assetOverrides = query.assets ? decodeJSONParam(query.assets, {}) : {};
  const sessionSecondsParam = query.sessionSeconds ? parseFloat(query.sessionSeconds) : undefined;
  const attemptsPerDayParam = query.attemptsPerDay ? parseInt(query.attemptsPerDay, 10) : undefined;
  const doubleJumpParam = query.doubleJump ? (query.doubleJump === 'true' || query.doubleJump === '1') : undefined;
  const thresholdsParam = query.thresholds ? decodeJSONParam(query.thresholds, undefined) : undefined;

  // Compose final configuration by merging manifestDefaults, overrides and query parameters
  const config = {
    assets: { ...manifestDefaults.assets, ...assetOverrides },
    theme: { ...manifestDefaults.theme, ...themeOverrides },
    options: { ...manifestDefaults.options }
  };
  if (typeof sessionSecondsParam !== 'undefined') config.options.sessionSeconds = sessionSecondsParam;
  if (typeof attemptsPerDayParam !== 'undefined') config.options.attemptsPerDay = attemptsPerDayParam;
  if (typeof doubleJumpParam !== 'undefined') config.options.doubleJump = doubleJumpParam;
  if (Array.isArray(thresholdsParam)) config.options.thresholds = thresholdsParam;

  // Apply the theme tokens immediately so the DOM displays correctly
  applyTheme(config.theme);

  // Obtain references to DOM elements
  const canvas = document.getElementById('game-canvas');
  const ctx = canvas.getContext('2d');
  const hud = document.getElementById('hud');
  const hudScore = document.getElementById('hud-score');
  const hudCoins = document.getElementById('hud-coins');
  const hudTimer = document.getElementById('hud-timer');
  const hudTimerGroup = document.getElementById('hud-timer-group');
  const btnPause = document.getElementById('btn-pause');
  const btnSound = document.getElementById('btn-sound');
  const menu = document.getElementById('menu');
  const btnStart = document.getElementById('btn-start');
  const attemptsInfo = document.getElementById('attempts-info');
  const pauseScreen = document.getElementById('pause-screen');
  const btnResume = document.getElementById('btn-resume');
  const btnRestart = document.getElementById('btn-restart');
  const gameOverScreen = document.getElementById('gameover');
  const btnRetry = document.getElementById('btn-retry');
  const finalScoreEl = document.getElementById('final-score');
  const finalCoinsEl = document.getElementById('final-coins');
  const finalDurationEl = document.getElementById('final-duration');
  const rewardBannerEl = document.getElementById('reward-banner');
  const leaderboardEl = document.getElementById('leaderboard');
  const yourBestEl = document.getElementById('your-best');

  // Insert icons into HUD buttons
  btnPause.innerHTML = ICONS.pause;
  btnSound.innerHTML = ICONS.soundOn;

  // SFX flag and audio context (initialized on first user interaction)
  let audioCtx = null;
  let sfxEnabled = true;

  function initAudio() {
    if (!audioCtx) {
      try {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      } catch (e) {
        audioCtx = null;
      }
    }
  }

  /**
   * Play a short beep tone using the WebAudio API. Frequency and
   * duration can be specified. If audio is not yet initialized or
   * disabled, the call is ignored.
   *
   * @param {number} freq Frequency in Hz
   * @param {number} durationMs Duration in milliseconds
   */
  function playBeep(freq, durationMs) {
    if (!audioCtx || !sfxEnabled) return;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'square';
    osc.frequency.value = freq;
    gain.gain.value = 0.2;
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + durationMs / 1000);
  }

  /**
   * Toggle sound on/off. Update button icon accordingly.
   */
  function toggleSound() {
    sfxEnabled = !sfxEnabled;
    btnSound.innerHTML = sfxEnabled ? ICONS.soundOn : ICONS.soundOff;
    btnSound.setAttribute('aria-label', sfxEnabled ? 'Mute' : 'Unmute');
  }

  // Event posting and telemetry
  const eventCooldowns = {
    score_tick: 0
  };
  let thresholdFired = new Set();

  /**
   * Dispatch an event to the parent frame via postMessage. Payload
   * conforms to the required schema. Some events are de‑duplicated or
   * throttled (score_tick).
   *
   * @param {string} name Name of the source event
   * @param {object} props Additional properties
   */
  function postEvent(name, props = {}) {
    const now = Date.now();
    if (name === 'score_tick') {
      if (now - eventCooldowns.score_tick < 2000) return;
      eventCooldowns.score_tick = now;
    }
    const payload = {
      t: 'event',
      name,
      ts: now,
      props: { ...props }
    };
    try {
      window.parent.postMessage(payload, '*');
    } catch (e) {
      // ignore cross‑origin errors
    }
  }

  /**
   * Send score_reached events when crossing configured thresholds. This
   * function ensures each threshold only fires once per run.
   *
   * @param {number} score Current score
   */
  function checkThresholds(score) {
    for (const th of config.options.thresholds) {
      if (score >= th && !thresholdFired.has(th)) {
        thresholdFired.add(th);
        postEvent('score_reached', { score });
      }
    }
  }

  /**
   * Notify the parent iframe of height changes so the loader can
   * auto‑resize. We send a `resize` message containing the new
   * offsetHeight of the game container. Only dispatch when running
   * inside an iframe.
   */
  function postResize() {
    try {
      if (window.parent !== window) {
        const h = document.getElementById('game-container').offsetHeight;
        window.parent.postMessage({ t: 'resize', h }, '*');
      }
    } catch (e) {
      // ignore cross origin
    }
  }

  /**
   * Attempt gating: returns the number of remaining attempts for the
   * current day. Uses localStorage keyed by campaignId and userId. A
   * value of 0 means unlimited attempts.
   */
  function getRemainingAttempts() {
    const max = config.options.attemptsPerDay || 0;
    if (max === 0) return 0;
    if (!cid || !uid) return max; // cannot determine identity; allow
    const key = `runner_attempts_${cid}_${uid}`;
    const data = getStoredJSON(key, { d: startOfToday(), used: 0 });
    const today = startOfToday();
    if (data.d !== today) {
      data.d = today;
      data.used = 0;
    }
    return Math.max(0, max - data.used);
  }

  /**
   * Increment attempt count after a run starts.
   */
  function consumeAttempt() {
    const max = config.options.attemptsPerDay || 0;
    if (max === 0) return;
    if (!cid || !uid) return;
    const key = `runner_attempts_${cid}_${uid}`;
    const data = getStoredJSON(key, { d: startOfToday(), used: 0 });
    const today = startOfToday();
    if (data.d !== today) {
      data.d = today;
      data.used = 0;
    }
    data.used = Math.min(max, data.used + 1);
    setStoredJSON(key, data);
  }

  /**
   * Local leaderboard handling. The leaderboard is stored in
   * localStorage keyed by campaign and game id. Each entry contains
   * userId, score, coins, duration_ms and timestamp.
   */
  function loadLeaderboard() {
    const key = `runner_lb_${cid}_${manifestDefaults.id}`;
    return getStoredJSON(key, []);
  }
  function saveLeaderboard(list) {
    const key = `runner_lb_${cid}_${manifestDefaults.id}`;
    setStoredJSON(key, list);
  }
  function addToLeaderboard(entry) {
    const list = loadLeaderboard();
    list.push(entry);
    list.sort((a, b) => b.score - a.score);
    saveLeaderboard(list.slice(0, 10));
  }

  /**
   * Update the leaderboard UI element and display player's best score.
   *
   * @param {number} currentScore Score from last run
   */
  function updateLeaderboardUI(currentScore) {
    const list = loadLeaderboard();
    leaderboardEl.innerHTML = '';
    list.slice(0, 10).forEach((entry, idx) => {
      const li = document.createElement('li');
      li.textContent = `${idx + 1}. ${entry.userId === uid ? 'You' : entry.userId}: ${entry.score}`;
      leaderboardEl.appendChild(li);
    });
    // Show player's best
    const bestEntry = list.find(e => e.userId === uid);
    const bestScore = bestEntry ? bestEntry.score : currentScore;
    yourBestEl.textContent = bestEntry ? `Your best: ${bestScore}` : '';
  }

  /* ------------------------------------------------------------------
   * Asset loading
   */
  const loadedAssets = {};
  async function preloadAssets() {
    const names = Object.keys(config.assets);
    await Promise.all(names.map(async name => {
      const def = config.assets[name];
      let src = def.path;
      // If query param provided a replacement for this asset, use it
      if (assetOverrides && assetOverrides[name]) {
        src = assetOverrides[name];
      }
      loadedAssets[name] = await loadImage(src);
    }));
  }

  /* ------------------------------------------------------------------
   * Game objects definitions
   */
  class Player {
    constructor() {
      this.w = config.assets.player.w;
      this.h = config.assets.player.h;
      this.reset();
    }
    reset() {
      this.x = canvas.width * 0.2;
      this.y = canvas.height * 0.7;
      this.vy = 0;
      this.onGround = true;
      this.jumpCount = 0;
    }
    update(dt) {
      // Gravity
      this.vy += 30 * dt;
      this.y += this.vy;
      const ground = canvas.height * 0.7;
      if (this.y >= ground) {
        this.y = ground;
        this.vy = 0;
        this.onGround = true;
        this.jumpCount = 0;
      } else {
        this.onGround = false;
      }
    }
    jump(strength) {
      if (this.onGround || (config.options.doubleJump && this.jumpCount < 2)) {
        this.vy = -strength;
        this.jumpCount++;
        playBeep(440, 80);
      }
    }
    draw(ctx) {
      const img = loadedAssets.player;
      if (img) {
        const s = highRes ? window.devicePixelRatio || 1 : 1;
        const w = this.w;
        const h = this.h;
        ctx.drawImage(img, this.x - w / 2, this.y - h, w, h);
      } else {
        ctx.fillStyle = config.theme.primary;
        ctx.fillRect(this.x - 20, this.y - 40, 40, 40);
      }
    }
    bounds() {
      // axis aligned bounding box for collisions
      return { x: this.x - this.w / 2, y: this.y - this.h, w: this.w, h: this.h };
    }
  }

  class Obstacle {
    constructor(speed) {
      this.w = config.assets.obstacle.w;
      this.h = config.assets.obstacle.h;
      this.x = canvas.width + this.w;
      this.y = canvas.height * 0.7;
      this.speed = speed;
    }
    update(dt) {
      this.x -= this.speed * dt;
    }
    draw(ctx) {
      const img = loadedAssets.obstacle;
      if (img) {
        ctx.drawImage(img, this.x - this.w / 2, this.y - this.h, this.w, this.h);
      } else {
        ctx.fillStyle = config.theme.accent;
        ctx.fillRect(this.x - 20, this.y - 40, 40, 40);
      }
    }
    bounds() {
      return { x: this.x - this.w / 2, y: this.y - this.h, w: this.w, h: this.h };
    }
  }

  class Collectible {
    constructor(speed) {
      this.w = config.assets.collectible.w;
      this.h = config.assets.collectible.h;
      this.x = canvas.width + this.w;
      this.y = canvas.height * (0.5 + Math.random() * 0.2);
      this.speed = speed;
    }
    update(dt) {
      this.x -= this.speed * dt;
    }
    draw(ctx) {
      const img = loadedAssets.collectible;
      if (img) {
        ctx.drawImage(img, this.x - this.w / 2, this.y - this.h, this.w, this.h);
      } else {
        ctx.fillStyle = config.theme.accent;
        ctx.beginPath();
        ctx.arc(this.x, this.y - this.h / 2, this.w / 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    bounds() {
      return { x: this.x - this.w / 2, y: this.y - this.h, w: this.w, h: this.h };
    }
  }

  /**
   * Axis aligned bounding box collision test.
   */
  function intersects(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  /* ------------------------------------------------------------------
   * Game state variables
   */
  let player;
  let obstacles;
  let coins;
  let distance;
  let score;
  let coinCount;
  let runStartTime;
  let lastSpawnObs;
  let lastSpawnCoin;
  let gameSpeed;
  let running = false;
  let paused = false;
  let gameEnded = false;
  let prevTimestamp;
  let sessionTimer;

  /**
   * Reset the game state before a new run.
   */
  function resetGame() {
    player = new Player();
    obstacles = [];
    coins = [];
    distance = 0;
    score = 0;
    coinCount = 0;
    lastSpawnObs = 0;
    lastSpawnCoin = 0;
    gameSpeed = config.options.speedBase;
    runStartTime = Date.now();
    thresholdFired = new Set();
    prevTimestamp = null;
    gameEnded = false;
    // Show timer HUD if timed session
    hudTimerGroup.style.display = config.options.sessionSeconds > 0 ? 'flex' : 'none';
  }

  /**
   * Kick off a new game run. Called when user presses start or retry.
   */
  function startRun() {
    resetGame();
    consumeAttempt();
    running = true;
    paused = false;
    hud.classList.remove('hidden');
    menu.classList.add('hidden');
    pauseScreen.classList.add('hidden');
    gameOverScreen.classList.add('hidden');
    // Notify parent of height change when toggling overlays
    postResize();
    postEvent('game_start', {});
    scheduleSessionTimeout();
    // Kick off the animation loop via requestAnimationFrame. Do not
    // call the loop directly without a timestamp as this leads to NaN
    // deltas and broken physics.
    requestAnimationFrame(loop);
  }

  /**
   * Schedule session timeout if sessionSeconds > 0. Clears any previous
   * timer. When the timer fires, the run ends due to timeout.
   */
  function scheduleSessionTimeout() {
    if (sessionTimer) clearTimeout(sessionTimer);
    if (config.options.sessionSeconds > 0) {
      sessionTimer = setTimeout(() => {
        endRun('timeout');
      }, config.options.sessionSeconds * 1000);
    }
  }

  /**
   * End the current run. Reason may be 'hit', 'timeout' or 'user'. This
   * will update the leaderboard, show the game over screen and fire
   * game_end telemetry.
   */
  function endRun(reason) {
    if (gameEnded) return;
    gameEnded = true;
    running = false;
    paused = false;
    clearTimeout(sessionTimer);
    hud.classList.add('hidden');
    pauseScreen.classList.add('hidden');
    gameOverScreen.classList.remove('hidden');
    postResize();
    // Compute duration
    const durationMs = Date.now() - runStartTime;
    finalScoreEl.textContent = `Score: ${score}`;
    finalCoinsEl.textContent = `Coins: ${coinCount}`;
    finalDurationEl.textContent = `Time: ${Math.round(durationMs / 1000)}s`;
    // Reward banner if threshold reached
    let reward = null;
    const highest = Math.max(...config.options.thresholds.filter(th => score >= th), 0);
    if (highest > 0) {
      reward = { type: 'score', value: highest, code: `REWARD-${highest}` };
      rewardBannerEl.textContent = `Reward unlocked! Score ${highest}+`; 
      rewardBannerEl.classList.remove('hidden');
      postEvent('reward_offered', reward);
    } else {
      rewardBannerEl.classList.add('hidden');
    }
    // Update leaderboard
    addToLeaderboard({ userId: uid || 'anon', score, coins: coinCount, duration_ms: durationMs, ts: Date.now() });
    updateLeaderboardUI(score);
    // Fire game_end event
    postEvent('game_end', { score, coins: coinCount, distance: Math.floor(distance), duration_ms: durationMs, attempts: 0, reason });
  }

  /**
   * Main loop. Uses requestAnimationFrame to schedule frames. The
   * physics update runs at a fixed time step to ensure consistent
   * behavior across devices. The draw phase renders the scene to the
   * canvas.
   *
   * @param {number} timestamp rAF timestamp
   */
  function loop(timestamp) {
    if (!running || paused) return;
    if (!prevTimestamp) prevTimestamp = timestamp;
    const dt = Math.min((timestamp - prevTimestamp) / 1000, 0.05);
    prevTimestamp = timestamp;
    update(dt);
    draw();
    requestAnimationFrame(loop);
  }

  /**
   * Update game state.
   *
   * @param {number} dt Delta time in seconds
   */
  function update(dt) {
    // Increase game speed gradually
    gameSpeed += config.options.speedRamp;
    const currentSpeed = gameSpeed * 60; // pixels per second
    distance += currentSpeed * dt;
    score = Math.floor(distance / 10) + coinCount * 10;
    checkThresholds(score);
    // Spawn obstacles and collectibles
    if (Date.now() - lastSpawnObs > 1000 / config.options.spawnRateObstacle) {
      obstacles.push(new Obstacle(currentSpeed));
      lastSpawnObs = Date.now();
    }
    if (Date.now() - lastSpawnCoin > 1000 / config.options.spawnRateCollectible) {
      coins.push(new Collectible(currentSpeed));
      lastSpawnCoin = Date.now();
    }
    // Update player and entities
    player.update(dt);
    obstacles.forEach(o => o.update(dt));
    coins.forEach(c => c.update(dt));
    // Collision detection
    const playerBox = player.bounds();
    // Collide with obstacles
    for (const obs of obstacles) {
      if (intersects(playerBox, obs.bounds())) {
        playBeep(200, 150);
        postEvent('obstacle_hit', { score, coins: coinCount, distance: Math.floor(distance) });
        endRun('hit');
        return;
      }
    }
    // Collide with collectibles
    coins = coins.filter(c => {
      if (intersects(playerBox, c.bounds())) {
        coinCount++;
        playBeep(880, 80);
        postEvent('item_collected', { score, coins: coinCount, distance: Math.floor(distance) });
        return false;
      }
      return true;
    });
    // Remove off‑screen entities
    obstacles = obstacles.filter(o => o.x + o.w > 0);
    coins = coins.filter(c => c.x + c.w > 0);
    // Update HUD
    hudScore.textContent = score;
    hudCoins.textContent = coinCount;
    if (config.options.sessionSeconds > 0) {
      const elapsed = (Date.now() - runStartTime) / 1000;
      const remain = Math.max(0, config.options.sessionSeconds - elapsed);
      hudTimer.textContent = Math.ceil(remain);
    }
    // Dispatch periodic score tick
    postEvent('score_tick', { score, coins: coinCount, distance: Math.floor(distance), duration_ms: Date.now() - runStartTime });
  }

  /**
   * Draw the game scene onto the canvas. Background layers are
   * parallax‑scrolled based on the accumulated distance. Entities and
   * player are drawn on top.
   */
  function draw() {
    // Resize canvas if needed to match container size and DPR
    const dpr = highRes ? Math.min(window.devicePixelRatio || 1, 1.5) : 1;
    const rect = canvas.getBoundingClientRect();
    const cw = rect.width * dpr;
    const ch = rect.height * dpr;
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    ctx.save();
    ctx.scale(dpr, dpr);
    // Clear canvas
    ctx.clearRect(0, 0, rect.width, rect.height);
    // Draw parallax layers
    const offFar = (distance * 0.1) % rect.width;
    const offMid = (distance * 0.3) % rect.width;
    const offNear = (distance * 0.6) % rect.width;
    drawParallaxLayer(ctx, loadedAssets.parallax_far, offFar, rect.width, rect.height, 1.0);
    drawParallaxLayer(ctx, loadedAssets.parallax_mid, offMid, rect.width, rect.height, 1.0);
    drawParallaxLayer(ctx, loadedAssets.parallax_near, offNear, rect.width, rect.height, 1.0);
    // Draw entities
    obstacles.forEach(o => o.draw(ctx));
    coins.forEach(c => c.draw(ctx));
    player.draw(ctx);
    ctx.restore();
  }

  /**
   * Draw a single parallax layer by repeating the image horizontally.
   *
   * @param {CanvasRenderingContext2D} context
   * @param {HTMLImageElement|null} img
   * @param {number} offsetX Horizontal offset (modulo width)
   * @param {number} width Canvas width
   * @param {number} height Canvas height
   * @param {number} speedFactor Not currently used
   */
  function drawParallaxLayer(context, img, offsetX, width, height, speedFactor) {
    if (!img) return;
    const imgRatio = img.height / img.width;
    const imgHeight = height;
    const imgWidth = imgHeight / imgRatio;
    let x = -offsetX;
    // Draw enough copies to fill width
    while (x < width) {
      context.drawImage(img, x, 0, imgWidth, imgHeight);
      x += imgWidth;
    }
  }

  /* ------------------------------------------------------------------
   * Input handling
   */
  let pressStart = 0;
  let longPressTimer;
  function onPointerDown(e) {
    initAudio();
    pressStart = Date.now();
    e.preventDefault();
  }
  function onPointerUp(e) {
    e.preventDefault();
    const duration = Date.now() - pressStart;
    // Strength: base jump impulse with slight boost for long presses
    const strength = 12 + clamp(duration / 30, 0, 8);
    player.jump(strength);
  }
  function onKeyDown(e) {
    initAudio();
    if (e.code === 'Space' || e.code === 'ArrowUp') {
      player.jump(15);
    } else if (e.code === 'KeyP') {
      togglePause();
    } else if (e.code === 'KeyM') {
      toggleSound();
    }
  }

  /**
   * Toggle between paused and running states. When paused, the loop
   * stops but the run continues when resumed. Telemetry events are
   * emitted accordingly.
   */
  function togglePause() {
    if (!running || gameEnded) return;
    paused = !paused;
    if (paused) {
      pauseScreen.classList.remove('hidden');
      postEvent('game_pause', { score, coins: coinCount, distance: Math.floor(distance), duration_ms: Date.now() - runStartTime });
      postResize();
    } else {
      pauseScreen.classList.add('hidden');
      postEvent('game_resume', { score, coins: coinCount, distance: Math.floor(distance), duration_ms: Date.now() - runStartTime });
      postResize();
      requestAnimationFrame(loop);
    }
  }

  /* ------------------------------------------------------------------
   * UI event wiring
   */
  btnStart.addEventListener('click', () => {
    const remaining = getRemainingAttempts();
    if (remaining === 0 || remaining > 0) {
      // Launch run; game_start will be emitted by startRun
      startRun();
    }
  });
  btnRetry.addEventListener('click', () => startRun());
  btnResume.addEventListener('click', () => togglePause());
  btnRestart.addEventListener('click', () => {
    endRun('user');
    startRun();
  });
  btnPause.addEventListener('click', () => togglePause());
  btnSound.addEventListener('click', () => toggleSound());

  // Attempt gating: show info in menu
  function updateAttemptInfo() {
    const max = config.options.attemptsPerDay || 0;
    if (max === 0) {
      attemptsInfo.textContent = '';
      return;
    }
    const remaining = getRemainingAttempts();
    attemptsInfo.textContent = remaining > 0
      ? `Attempts remaining today: ${remaining}`
      : 'No attempts left today';
    btnStart.disabled = remaining === 0;
  }

  /* ------------------------------------------------------------------
   * Visibility handling: pause game when tab is hidden
   */
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && running && !paused && !gameEnded) {
      togglePause();
    }
  });

  // Attach pointer and keyboard handlers to canvas
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointerup', onPointerUp);
  document.addEventListener('keydown', onKeyDown);

  /* ------------------------------------------------------------------
   * Initialisation sequence
   */
  (async function init() {
    // Preload assets before displaying menu
    await preloadAssets();
    // Send initial impression once the game is ready
    postEvent('game_impression', {});
    // Populate attempt info
    updateAttemptInfo();
    // Notify parent of initial size
    postResize();
  })();

  // Listen for window resize/orientation changes
  window.addEventListener('resize', () => {
    postResize();
  });
})();