/**
 * Poovarasan S portfolio: a cartoon runner on a globe, driven by scrolling.
 *
 *   1. Settings        numbers and text you may want to tweak
 *   2. Setup           page elements, canvases and shared state
 *   3. Layout          sizes that depend on the window
 *   4. Sprites         drawing the runner's current frame
 *   5. Animation       which action the runner plays
 *   6. Rendering       moving everything on screen each frame
 *   7. Effects         dust, sweat and speed lines
 *   8. Events and start-up
 */
(() => {
  'use strict';

  /* ======================================================================
   * 1. SETTINGS
   * ==================================================================== */

  const PHONE_MAX_WIDTH = 820;        // keep in sync with the media query in styles.css
  const MAX_PIXEL_RATIO = 1.5;        // caps canvas resolution to keep phones fast

  /** Sprite sheets: file name and grid size (frames run left to right, top to bottom). */
  const SPRITES = {
    idle:  { file: 'idle.webp',  cols: 8,  rows: 3 },
    run:   { file: 'run.webp',   cols: 4,  rows: 3 },
    dive:  { file: 'dive.webp',  cols: 10, rows: 6 },
    greet: { file: 'greet.webp', cols: 8,  rows: 6 },
    tired: { file: 'tired.png',  cols: 8,  rows: 1 },
  };

  /** Every frame is drawn in a square cell. The runner's feet touch SPRITE_GROUND. */
  const SPRITE_CELL = 420;
  const SPRITE_GROUND = 400;
  const SPRITE_STAND_HEIGHT = 378;    // standing height used to size the runner on screen

  const range = (start, length) => Array.from({ length }, (_, i) => start + i);
  const repeat = (value, times) => Array(times).fill(value);

  const RUN_FRAME_COUNT = 12;
  const DIVE_AIR_FRAMES = 25;         // frames that follow the scroll during the intro dive
  const IDLE_FRAME_MS = 42;
  // The typing loop plays forward, then backward, so the restart has no jump.
  const IDLE_SEQUENCE = [...range(0, 24), ...range(1, 22).reverse()];

  /** One-off actions: which frames to show and how long each stays (ms). */
  const CLIPS = {
    land:  { sheet: 'dive',  frames: range(25, 26), durations: repeat(50, 26) },
    tired: { sheet: 'tired', frames: range(0, 4),   durations: [200, 350, 450, 450] },
    greet: { sheet: 'greet', frames: range(0, 45),  durations: repeat(83, 45) },
  };

  const TIMING = {
    runHoldMs: 220,                   // treat a scroll as "still running" for this long
    runLagPx: 70,                     // or while the page is still catching up with the scroll
    minSpeedPx: 0.6,                  // slower than this counts as standing still
    turnSpeedPx: 1.5,                 // faster than this flips the runner's direction
    tiredAfterMs: 4000,               // run at least this long and he catches his breath
    coastMs: 380,                     // legs slow down before he stops
    greetingMs: 3900,                 // how long the greeting counts as playing
    greetingBubbleMs: 6500,
    clickBubbleMs: 4500,
    hopMs: 600,
    preloadTimeoutMs: 6000,           // start anyway on a very slow connection
  };

  const GREETING = "Hello, and welcome! I'm Poovarasan, a software developer. Scroll down to explore my work.";
  const CLICK_LINES = [
    GREETING,
    "Hi! I'm Poovarasan.",
    'Java and Spring Boot are my thing.',
    "Scroll and I'll run!",
    'Check out my projects.',
  ];

  /** Clouds: x and y (share of the window), size, and how fast they drift. */
  const CLOUDS = [
    { x: 0.12, y: 0.18, size: 0.6, speed: 0.12 },
    { x: 0.55, y: 0.10, size: 0.5, speed: 0.10 },
    { x: 0.85, y: 0.30, size: 0.7, speed: 0.14 },
    { x: 0.30, y: 0.42, size: 1.0, speed: 0.35 },
    { x: 0.72, y: 0.55, size: 1.2, speed: 0.45 },
  ];
  /** Circles that form one cloud: offset x, offset y, radius (all times cloud width). */
  const CLOUD_PUFFS = [[-0.5, 0.1, 0.3], [-0.1, -0.1, 0.42], [0.35, 0.02, 0.34], [0.65, 0.14, 0.22]];

  /* ======================================================================
   * 2. SETUP
   * ==================================================================== */

  const $ = (selector) => document.querySelector(selector);

  const dom = {
    stage: $('#stage'),
    starsCanvas: $('#stars'),
    fxCanvas: $('#fx'),
    world: $('#world'),
    planet: $('#planet'),
    shade: $('#shade'),
    boy: $('#boy'),
    hit: $('#hit'),
    bubble: $('#say'),
    intro: $('#intro'),
    sections: [...document.querySelectorAll('main section')],
    navLinks: [...document.querySelectorAll('nav a')],
  };

  const skyCtx = dom.starsCanvas.getContext('2d');
  const fxCtx = dom.fxCanvas.getContext('2d');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** One layer per sprite sheet, all loaded up front. Only the current one is visible. */
  const layers = {};
  for (const [name, { file, cols, rows }] of Object.entries(SPRITES)) {
    const layer = document.createElement('div');
    layer.className = 'layer';
    layer.style.backgroundImage = `url(${file})`;
    layer.style.backgroundSize = `${cols * 100}% ${rows * 100}%`;
    dom.boy.append(layer);
    layers[name] = layer;
  }

  /** Window-dependent sizes, filled in by resize(). */
  const view = { width: 0, height: 0, phone: false, boyHeight: 0, globeRadius: 0 };

  /** Everything that changes while the page runs. */
  const state = {
    stars: [],
    dust: [],

    // scrolling
    pos: scrollY,                     // smoothed scroll position
    lastScrollAt: -1e9,
    navigating: false,                // true while a menu click scrolls the page
    dir: 1,                           // 1 = facing right, -1 = facing left
    x: null,                          // smoothed horizontal position of the globe

    // animation
    last: 0,
    sheet: '',
    shownFrame: -1,
    popAt: 0,
    phase: 0,                         // run cycle position
    idleMs: 0,
    stopAt: -1e9,
    runStart: null,
    queue: [],                        // one-off clips waiting to play
    clipAt: 0,
    landed: scrollY > innerHeight * 0.9,
    wasDown: scrollY > innerHeight * 0.9,
    wasRunning: false,
    puffAt: 0,
    spin: 0,

    // speech bubble and clicks
    greeted: false,
    greeting: false,
    greetEnd: 0,
    bubbleUntil: 0,
    clickLine: 0,
    hopAt: -1e9,
  };

  /* ======================================================================
   * 3. LAYOUT
   * ==================================================================== */

  function sizeCanvas(canvas, ctx, ratio) {
    canvas.width = view.width * ratio;
    canvas.height = view.height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  function makeStars() {
    const count = Math.round((view.width * view.height) / 6000);
    return Array.from({ length: count }, () => ({
      x: Math.random() * view.width,
      y: Math.random() * view.height,
      radius: Math.random() * 1.4 + 0.3,
      parallax: Math.random() * 0.25 + 0.03,
      twinkle: Math.random() * 7,
    }));
  }

  function resize() {
    const ratio = Math.min(devicePixelRatio || 1, MAX_PIXEL_RATIO);
    view.width = innerWidth;
    view.height = innerHeight;
    view.phone = view.width <= PHONE_MAX_WIDTH;
    view.boyHeight = view.phone ? view.height * 0.30 : Math.min(view.height * 0.52, view.width * 0.36);
    view.globeRadius = view.phone ? Math.max(view.width * 0.36, 130) : Math.min(view.height * 0.42, view.width * 0.25);

    sizeCanvas(dom.starsCanvas, skyCtx, ratio);
    sizeCanvas(dom.fxCanvas, fxCtx, ratio);
    state.stars = makeStars();

    // The runner's cell is scaled so his standing height equals view.boyHeight.
    const unit = view.boyHeight / SPRITE_STAND_HEIGHT;
    Object.assign(dom.boy.style, {
      width: `${SPRITE_CELL * unit}px`,
      height: `${SPRITE_CELL * unit}px`,
      left: `${(-SPRITE_CELL / 2) * unit}px`,
      top: `${-SPRITE_GROUND * unit}px`,
      transformOrigin: `50% ${(SPRITE_GROUND / SPRITE_CELL) * 100}%`,
    });

    for (const el of [dom.planet, dom.shade]) {
      Object.assign(el.style, {
        width: `${2 * view.globeRadius}px`,
        height: `${2 * view.globeRadius}px`,
        left: `${-view.globeRadius}px`,
        top: '-4px',
      });
    }
  }

  /* ======================================================================
   * 4. SPRITES
   * ==================================================================== */

  /** Shows one frame of a sprite sheet on the runner. */
  function showFrame(sheet, index) {
    const { cols, rows } = SPRITES[sheet];
    const changed = sheet !== state.sheet || index !== state.shownFrame;

    // The tired sheet has few drawings, so each one gets a tiny squash to feel softer.
    if (changed && sheet === 'tired') state.popAt = performance.now();
    state.shownFrame = index;

    // Switching sheets only changes which layer is visible, so there is never a blank frame.
    if (sheet !== state.sheet) {
      layers[sheet].classList.add('on');
      if (state.sheet) layers[state.sheet].classList.remove('on');
      state.sheet = sheet;
    }
    const x = ((index % cols) / (cols - 1)) * 100;
    const y = rows > 1 ? (Math.floor(index / cols) / (rows - 1)) * 100 : 0;
    layers[sheet].style.backgroundPosition = `${x}% ${y}%`;
  }

  /* ======================================================================
   * 5. ANIMATION
   * ==================================================================== */

  function playClips(now, ...names) {
    state.queue = names.map((name) => CLIPS[name]);
    state.clipAt = now;
  }

  /** Shows the clip at the front of the queue. Returns false when nothing is left to play. */
  function updateClips(now) {
    while (state.queue.length) {
      const clip = state.queue[0];
      let elapsed = now - state.clipAt;
      let i = 0;
      while (i < clip.frames.length && elapsed > clip.durations[i]) elapsed -= clip.durations[i++];

      if (i < clip.frames.length) {
        showFrame(clip.sheet, clip.frames[i]);
        return true;
      }
      state.queue.shift();
      state.clipAt = now;
    }
    return false;
  }

  function showRunFrame(dt, framesPerSecond) {
    state.phase += dt * framesPerSecond;
    showFrame('run', Math.floor(state.phase) % RUN_FRAME_COUNT);
  }

  function showIdleFrame(dt) {
    state.phase = 0;
    const loopMs = IDLE_SEQUENCE.length * IDLE_FRAME_MS;
    state.idleMs = (state.idleMs + dt * 1000) % loopMs;
    showFrame('idle', IDLE_SEQUENCE[Math.floor(state.idleMs / IDLE_FRAME_MS)]);
  }

  function showBubble(text, now, durationMs) {
    dom.bubble.textContent = text;
    dom.bubble.hidden = false;
    state.bubbleUntil = now + durationMs;
  }

  function hideBubble() {
    dom.bubble.hidden = true;
  }

  /** After a long run he catches his breath. Short runs just coast to a stop. */
  function playStopClips(now) {
    const ranMs = now - state.runStart - TIMING.runHoldMs;
    state.runStart = null;
    if (!reducedMotion && ranMs > TIMING.tiredAfterMs) playClips(now, 'tired');
  }

  /** Greets the visitor once he is standing on the Home section. */
  function maybeGreet(now, section) {
    if (state.queue.length || state.greeted || state.greeting || section !== 0) return;
    state.greeting = true;
    state.greetEnd = now + TIMING.greetingMs;
    if (!reducedMotion) playClips(now, 'greet');
    showBubble(GREETING, now, TIMING.greetingBubbleMs);
  }

  /**
   * Chooses what the runner does this frame:
   * dive (following the scroll) > land > run > one-off clips > coast > idle.
   */
  function updateAnimation(now, dt, scroll, layout, section) {
    if (layout.dive < 1) {
      state.queue = [];
      state.runStart = null;
      showFrame('dive', Math.min(DIVE_AIR_FRAMES - 1, Math.floor(layout.dive * DIVE_AIR_FRAMES)));
    } else if (!state.landed) {
      state.landed = true;
      // If the visitor keeps scrolling, skip the landing and run.
      if (!reducedMotion && !scroll.running) playClips(now, 'land');
      updateClips(now);
    } else if (scroll.running) {
      if (state.runStart === null) state.runStart = now;
      state.queue = [];
      state.idleMs = 0;
      state.stopAt = now;
      showRunFrame(dt, Math.min(22, 16 + Math.abs(scroll.velocity) * 0.25));
      if (state.greeting) {
        state.greeting = false;
        hideBubble();
      } else if (state.bubbleUntil > now + 3000) {
        hideBubble();
      }
    } else {
      if (state.runStart !== null) playStopClips(now);
      maybeGreet(now, section);

      if (updateClips(now)) {
        state.idleMs = 0;                                   // idle restarts from its first drawing
      } else if (now - state.stopAt < TIMING.coastMs && !reducedMotion) {
        showRunFrame(dt, 16 * (1 - (now - state.stopAt) / TIMING.coastMs));
      } else {
        showIdleFrame(dt);
      }
    }

    if (state.greeting && now > state.greetEnd) {
      state.greeted = true;
      state.greeting = false;
    }
    if (layout.dive < 1) {
      state.landed = false;
      state.greeting = false;
      hideBubble();
    }
  }

  /* ======================================================================
   * 6. RENDERING
   * ==================================================================== */

  const clamp01 = (n) => Math.min(Math.max(n, 0), 1);
  const smoothstep = (t) => t * t * (3 - 2 * t);

  /** Smooths the scroll position and decides whether the visitor is currently running. */
  function readScroll(now, dt) {
    const previous = state.pos;
    state.pos += (scrollY - state.pos) * (1 - Math.exp(-dt * 7));
    const velocity = state.pos - previous;

    if (Math.abs(velocity) > TIMING.turnSpeedPx) state.dir = velocity > 0 ? 1 : -1;

    const moving = Math.abs(velocity) > TIMING.minSpeedPx;
    const recentScroll = now - state.lastScrollAt < TIMING.runHoldMs;
    const catchingUp = Math.abs(scrollY - state.pos) > TIMING.runLagPx;
    return { velocity, running: moving && (recentScroll || catchingUp) };
  }

  /** Finds the section in view, and reveals every section that is close to the screen. */
  function readSection() {
    const middle = scrollY + view.height * 0.5;
    let current = 0;
    dom.sections.forEach((section, i) => {
      if (section.offsetTop <= middle) current = i;
      if (section.offsetTop < scrollY + view.height * 0.7) section.classList.add('seen');
    });
    return current;
  }

  /**
   * Works out where the globe and runner sit.
   *   intro  0..1: a huge globe shrinks to running size
   *   dive   0..1: the runner drops onto it
   *   aside  0..1: the runner moves out of the way of the text
   *   mini   0..1: on phones he shrinks into a corner
   */
  function computeLayout(dt) {
    const { width: W, height: H, phone, globeRadius } = view;

    const aside = clamp01((state.pos - H) / (H * 0.8));
    const intro = clamp01(state.pos / (H * 0.95));
    const eased = smoothstep(intro);
    const dive = clamp01((intro - 0.3) / 0.7);

    const targetX = phone ? W / 2 : W * (0.52 - 0.27 * aside);
    const targetY = phone ? H * 0.40 : H * 0.62;
    state.x = state.x === null ? targetX : state.x + (targetX - state.x) * (1 - Math.exp(-dt * 6));

    const mini = phone ? aside : 0;
    const boyScale = 1 - 0.62 * mini;
    const introScale = (phone ? W * 0.8 : Math.max(H * 0.75, W * 0.4)) / globeRadius;
    const globeScale = introScale + (boyScale - introScale) * eased;

    const x = state.x + (W - 62 - state.x) * mini;
    const introY = (H * (phone ? 0.52 : 0.56) - targetY) * (1 - eased);
    const y = targetY + (H - 52 - targetY) * mini + introY;

    return { intro, eased, dive, mini, boyScale, globeScale, x, y, boyHeight: view.boyHeight * boyScale };
  }

  function hopHeight(now) {
    const t = (now - state.hopAt) / TIMING.hopMs;
    return t < 1 && !reducedMotion ? Math.sin(Math.PI * t) * view.boyHeight * 0.11 : 0;
  }

  function renderWorld(layout) {
    dom.stage.classList.toggle('mini', layout.mini > 0.6);
    dom.world.style.transform = `translate3d(${layout.x}px,${layout.y}px,0) scale(${layout.globeScale})`;
    dom.planet.style.transform = `rotate(${state.spin - state.pos * 0.45 / view.globeRadius}rad)`;
    dom.intro.style.opacity = Math.max(0, 1 - layout.intro * 1.7);
  }

  function renderBoy(now, scroll, layout) {
    const { dive, boyScale, globeScale } = layout;
    const grounded = dive === 1;

    const sinceStop = (now - state.stopAt) / TIMING.coastMs;
    const leaning = !scroll.running && !state.queue.length && grounded && sinceStop < 1 && !reducedMotion;
    const lean = leaning ? Math.sin(Math.PI * sinceStop) : 0;

    const still = !reducedMotion && !scroll.running && grounded;
    const breathe = still && state.sheet !== 'idle' ? Math.sin(now / 420) * 0.012 : 0;
    const pop = still ? Math.max(0, 1 - (now - state.popAt) / 170) * 0.022 : 0;
    const squashX = 1 + pop * 0.7 - breathe * 0.4;
    const squashY = (1 + breathe - pop) * (1 - lean * 0.04);

    // Counter-scale so the runner keeps his own size while the globe is still large.
    const lift = (hopHeight(now) * boyScale + (1 - dive * dive) * view.height * 0.28) / globeScale;
    dom.boy.style.transform =
      `translateY(${-lift}px) scale(${boyScale / globeScale}) scaleX(${state.dir}) ` +
      `rotate(${-lean * 7}deg) scale(${squashX},${squashY})`;
    dom.boy.style.opacity = Math.min(1, dive * 5);
  }

  /** Keeps the invisible click target and the speech bubble on the runner. */
  function renderBubble(now, layout) {
    const { x, y, boyHeight, mini, dive } = layout;
    Object.assign(dom.hit.style, {
      display: dive < 1 ? 'none' : '',
      width: `${boyHeight * 0.42}px`,
      height: `${boyHeight * 0.9}px`,
      transform: `translate(${x - boyHeight * 0.21}px,${y - boyHeight * 0.93}px)`,
    });

    if (dom.bubble.hidden) return;
    if (now > state.bubbleUntil) {
      hideBubble();
      return;
    }
    const width = dom.bubble.offsetWidth;
    let left;
    let top;
    if (view.phone && mini < 0.5) {
      // Under his feet on phones, clear of his face.
      left = (view.width - width) / 2;
      top = y + 10;
    } else {
      // Beside his head, flipping sides near the screen edge.
      const right = x + boyHeight * 0.22;
      const fitsRight = right + width < view.width - 8;
      left = Math.max(8, fitsRight ? right : x - boyHeight * 0.22 - width);
      top = Math.max(54, y - boyHeight * 0.86 - hopHeight(now) * layout.boyScale);
    }
    dom.bubble.style.transform = `translate(${left}px,${top}px)`;
  }

  function drawClouds(now) {
    const { width: W, height: H, phone } = view;
    skyCtx.fillStyle = '#bcd8ff';
    for (const cloud of CLOUDS) {
      const w = 110 * cloud.size * (phone ? 0.7 : 1);
      const span = W + 4 * w;
      const drift = reducedMotion ? 0 : now * cloud.speed * 0.012;
      const x = ((((cloud.x * W - state.pos * cloud.speed - drift) % span) + span) % span) - 2 * w;
      const y = cloud.y * H;

      skyCtx.globalAlpha = 0.05 + cloud.speed * 0.18;
      skyCtx.beginPath();
      for (const [dx, dy, r] of CLOUD_PUFFS) {
        skyCtx.moveTo(x + dx * w + r * w, y + dy * w);
        skyCtx.arc(x + dx * w, y + dy * w, r * w, 0, Math.PI * 2);
      }
      skyCtx.fill();
    }
  }

  function drawStars(now) {
    const W = view.width;
    skyCtx.fillStyle = '#fff';
    for (const star of state.stars) {
      skyCtx.globalAlpha = reducedMotion ? 0.7 : 0.5 + 0.45 * Math.sin(now / 900 + star.twinkle);
      const x = (((star.x - state.pos * star.parallax) % W) + W) % W;
      skyCtx.beginPath();
      skyCtx.arc(x, star.y, star.radius, 0, Math.PI * 2);
      skyCtx.fill();
    }
  }

  function renderSky(now) {
    skyCtx.clearRect(0, 0, view.width, view.height);
    drawClouds(now);
    drawStars(now);
  }

  /** Highlights the current menu link and keeps the address bar in step. */
  function renderNavigation(section) {
    dom.navLinks.forEach((link, i) => {
      if (i === section) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    const hash = `#${dom.sections[section].id}`;
    if (!state.navigating && state.pos > view.height * 0.8 && location.hash !== hash) {
      try {
        history.replaceState(null, '', hash);
      } catch (error) {
        /* some sandboxes block history changes; the page works without it */
      }
    }
  }

  /* ======================================================================
   * 7. EFFECTS
   * ==================================================================== */

  const DUST_LIFE_S = 0.5;

  function addDust(x, y, h, spread, count) {
    for (let i = 0; i < count; i++) {
      state.dust.push({
        x: x - state.dir * h * 0.08 + (Math.random() - 0.5) * h * spread,
        y,
        vx: -state.dir * h * (0.25 + Math.random() * 0.5),
        vy: -h * Math.random() * 0.18,
        radius: h * (0.012 + Math.random() * 0.02),
        age: 0,
      });
    }
  }

  function addSweat(x, y, h) {
    state.dust.push({
      x: x + state.dir * h * (0.05 + Math.random() * 0.2),
      y: y - h * (0.62 + Math.random() * 0.12),
      vx: state.dir * h * 0.12 * Math.random(),
      vy: h * 0.1,
      radius: h * 0.012,
      age: 0,
      sweat: true,
    });
  }

  function addLandingBurst(x, y, h) {
    for (let i = 0; i < 18; i++) {
      state.dust.push({
        x: x + (Math.random() - 0.5) * h * 0.4,
        y,
        vx: (Math.random() - 0.5) * h,
        vy: -h * Math.random() * 0.2,
        radius: h * (0.015 + Math.random() * 0.02),
        age: 0,
      });
    }
  }

  function drawDust(dt, h) {
    state.dust = state.dust.filter((p) => (p.age += dt) < DUST_LIFE_S);
    for (const p of state.dust) {
      if (p.sweat) p.vy += h * 1.6 * dt;          // drops fall
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      fxCtx.fillStyle = p.sweat ? '#7fd0ff' : '#dbe7ff';
      fxCtx.globalAlpha = 0.7 * (1 - p.age / DUST_LIFE_S);
      fxCtx.beginPath();
      fxCtx.arc(p.x, p.y, p.radius * (1 + p.age * 2.5), 0, Math.PI * 2);
      fxCtx.fill();
    }
  }

  /** Horizontal lines behind him on fast scrolls. */
  function drawSpeedLines(dt, velocity, x, y, h) {
    const pixelsPerFrame = Math.abs(velocity) / Math.max(dt * 60, 0.5);
    if (pixelsPerFrame <= 12) return;

    fxCtx.strokeStyle = '#cfe6ff';
    fxCtx.lineWidth = 2;
    fxCtx.lineCap = 'round';
    fxCtx.globalAlpha = Math.min(0.75, (pixelsPerFrame - 12) / 30);
    for (let i = 0; i < 7; i++) {
      const lineY = y - h * (0.12 + i * 0.11);
      const startX = x - state.dir * h * (0.38 + Math.random() * 0.12);
      const length = h * (0.15 + Math.random() * 0.3);
      fxCtx.beginPath();
      fxCtx.moveTo(startX, lineY);
      fxCtx.lineTo(startX - state.dir * length, lineY);
      fxCtx.stroke();
    }
  }

  function renderEffects(now, dt, scroll, layout) {
    fxCtx.clearRect(0, 0, view.width, view.height);
    const grounded = layout.dive === 1;
    if (!reducedMotion) {
      const { x, y, boyHeight: h } = layout;
      const running = scroll.running && grounded;

      if (running && now > state.puffAt) {
        addDust(x, y, h, 0.1, 2);
        state.puffAt = now + 90;
      }
      if (state.wasRunning && !running) addDust(x, y, h, 0.3, 4);    // a small puff when he stops
      state.wasRunning = running;

      const clip = state.queue[0];
      if (clip && clip.sheet === 'tired' && now - state.clipAt < 1400 && Math.random() < dt * 9) addSweat(x, y, h);
      if (grounded && !state.wasDown) addLandingBurst(x, y, view.boyHeight);

      drawDust(dt, h);
      drawSpeedLines(dt, scroll.velocity, x, y, h);
    }
    fxCtx.globalAlpha = 1;
    state.wasDown = grounded;
  }

  /* ======================================================================
   * 8. EVENTS AND START-UP
   * ==================================================================== */

  function frame(now) {
    const dt = Math.min((now - state.last) / 1000, 0.05);
    state.last = now;

    const scroll = readScroll(now, dt);
    const section = readSection();
    const layout = computeLayout(dt);

    updateAnimation(now, dt, scroll, layout, section);
    state.spin += reducedMotion ? 0 : dt * 0.07 * (1 - layout.eased);

    renderWorld(layout);
    renderBoy(now, scroll, layout);
    renderBubble(now, layout);
    renderSky(now);
    renderEffects(now, dt, scroll, layout);
    renderNavigation(section);

    requestAnimationFrame(frame);
  }

  function onRunnerClick() {
    const now = performance.now();
    if (!reducedMotion) playClips(now, 'greet');
    state.hopAt = now;
    showBubble(CLICK_LINES[state.clickLine++ % CLICK_LINES.length], now, TIMING.clickBubbleMs);
  }

  let scrollTimer;
  function onScroll() {
    state.lastScrollAt = performance.now();
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => { state.navigating = false; }, 200);
  }

  /** Menu links scroll smoothly instead of jumping. */
  function onLinkClick(event) {
    const link = event.target.closest('a[href^="#"]');
    if (!link) return;
    event.preventDefault();
    state.navigating = true;
    $(link.getAttribute('href')).scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
    try {
      history.pushState(null, '', link.getAttribute('href'));
    } catch (error) {
      /* optional */
    }
  }

  /** Loads and decodes every image, so no sprite pops in late. */
  function preloadImages() {
    const files = [...Object.values(SPRITES).map((s) => s.file), 'earth.png'];
    const decoded = files.map((file) => {
      const image = new Image();
      image.src = file;
      return image.decode().catch(() => {});
    });
    const timeout = new Promise((resolve) => setTimeout(resolve, TIMING.preloadTimeoutMs));
    return Promise.race([Promise.all(decoded), timeout]);
  }

  function start() {
    resize();
    addEventListener('resize', resize);
    addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('click', onLinkClick);
    dom.hit.addEventListener('click', onRunnerClick);

    preloadImages().then(() => {
      // Start from the real scroll position (browsers restore it on reload), draw one
      // complete frame, and only then fade the scene in. Nothing appears half-placed.
      const now = performance.now();
      state.pos = scrollY;
      state.landed = state.wasDown = scrollY > view.height * 0.9;
      state.last = now;
      frame(now);
      requestAnimationFrame(() => dom.stage.classList.add('ready'));
    });
  }

  start();
})();
