// 首屏与安装区共用一次查询。点击时仍由固定入口独立核对最新安装包。
async function syncDownloads() {
  let available = {};
  try {
    const response = await fetch('/api/downloads', { signal: AbortSignal.timeout(6500) });
    if (response.ok) available = await response.json();
  } catch {
    // 网络异常时保留 macOS 固定入口和发布页，Windows 等确认有包再开放。
  }
  const paths = { dmg: '/downloads/latest.dmg', intel: '/downloads/latest-intel.dmg', exe: '/downloads/latest.exe' };
  const titles = { dmg: 'Apple Silicon · DMG', intel: 'Intel · DMG', exe: 'Windows 11 / 10 22H2（兼容测试） · x64 · EXE' };
  for (const link of document.querySelectorAll('.downloads [data-file]')) {
    const file = link.dataset.file;
    if (available[file] === true) {
      link.href = paths[file];
      link.title = titles[file];
      link.removeAttribute('aria-disabled');
    } else if (available[file] === false) {
      link.removeAttribute('href');
      link.setAttribute('aria-disabled', 'true');
      link.textContent += ' 暂缺';
      link.title = '最新正式版暂未提供此安装包';
    } else if (file !== 'dmg') {
      link.title = '暂时无法确认安装包，请在下载与安装区查看 GitHub 发布页';
    }
  }
}
syncDownloads();

// 展示站首页（index.html）交互引擎：
// 1. 首屏点阵时间流逝特写（复用应用真实 engines.ts + 5×7 LED 点阵计时）
// 2. 项目视图预览
// 3. 多章节镜头聚焦放大舞台（支持任意数量的 [data-spotlight] 独立舞台，1600×1000 坐标系）
// 4. 轻入场显现
(() => {
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const currentMotif = () => document.documentElement.dataset.motif || 'sandglass';

  /* ================================================================
   * 1. 首屏实时点阵引擎 + 5×7 LED 计时器（时间流逝特写）
   * ================================================================ */
  const GLYPHS = {
    '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
    '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
    '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
    '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
    '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
    '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
    '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
    '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
    '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
    '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
    ':': ['00', '00', '11', '00', '11', '00', '00'],
  };

  const MOTIF_META = {
    sandglass: {
      kicker: '沉下来，一粒一粒落定',
      appearance: 'light',
      round: 0.12,
      sats: [
        { color: '#b8612a', weight: 1.0, activity: 0.85 },
        { color: '#5f7f2a', weight: 0.75, activity: 0.65 },
        { color: '#8e4f86', weight: 0.55, activity: 0.45 },
      ],
    },
    tide: {
      kicker: '慢慢涨起来，每一轮都在积蓄',
      appearance: 'light',
      round: 0.5,
      sats: [
        { color: '#13807d', weight: 1.0, activity: 0.85 },
        { color: '#3c6fb0', weight: 0.75, activity: 0.65 },
        { color: '#c2703f', weight: 0.55, activity: 0.45 },
      ],
    },
    forest: { kicker: '风过松梢，日光随着专注升起', appearance: 'light', round: 0.22, sats: [] },
    meridian: {
      kicker: '每条轨道各自运转，互不打扰',
      appearance: 'dark',
      round: 0.5,
      sats: [
        { color: '#aab6ff', weight: 1.1, activity: 0.9 },
        { color: '#f3cf86', weight: 0.85, activity: 0.7 },
        { color: '#7fe0c4', weight: 0.65, activity: 0.55 },
        { color: '#ff9aa8', weight: 0.45, activity: 0.35 },
      ],
    },
  };

  function renderPixelClock(svg, value, round, blinkOff) {
    if (!svg) return;
    const dot = 5;
    const gap = 1.6;
    const step = dot + gap;
    const charGap = step * 1.12;
    let x = 0;
    const parts = [];
    for (const ch of value) {
      const grid = GLYPHS[ch] || GLYPHS['0'];
      const cols = grid[0].length;
      const isColon = ch === ':';
      for (let r = 0; r < grid.length; r++) {
        for (let c = 0; c < cols; c++) {
          const on = grid[r][c] === '1';
          if (!on && isColon) continue;
          const fill = on ? (isColon ? 'var(--accent)' : 'var(--ink)') : 'var(--dot-off)';
          const op = isColon && blinkOff ? '0.32' : '1';
          parts.push(
            `<rect x="${(x + c * step).toFixed(1)}" y="${(r * step).toFixed(1)}" width="${dot}" height="${dot}" rx="${(dot * round).toFixed(2)}" fill="${fill}" opacity="${op}"/>`
          );
        }
      }
      x += cols * step + charGap;
    }
    const w = Math.max(10, x - charGap);
    const h = 7 * step - gap;
    svg.setAttribute('viewBox', `0 0 ${w.toFixed(1)} ${h.toFixed(1)}`);
    svg.setAttribute('width', String(Math.round(w)));
    svg.setAttribute('height', String(Math.round(h)));
    svg.setAttribute('aria-label', value);
    svg.innerHTML = parts.join('');
  }

  function initHeroEngine() {
    const canvas = document.getElementById('hero-canvas');
    const wrap = document.getElementById('hero-canvas-wrap');
    const clockSvg = document.getElementById('hero-clock');
    const kickerEl = document.getElementById('hero-kicker');
    const toggleBtn = document.getElementById('hero-macro-toggle');
    const stageEl = document.getElementById('hero-stage');
    if (!canvas || !wrap || !window.SandglassHero) return;

    const { createEngine, DotCanvas, HERO_PALETTES } = window.SandglassHero;
    const dc = new DotCanvas(canvas);
    const engines = {
      sandglass: createEngine('sandglass'),
      tide: createEngine('tide'),
      meridian: createEngine('meridian'),
      forest: createEngine('forest'),
    };

    let motif = currentMotif();
    let visible = true;
    let css = 0;
    let macro = true;
    let remainingSec = 24 * 60 + 52;
    let lastTick = performance.now();
    let lastFrame = -Infinity;

    const syncMeta = () => {
      const m = MOTIF_META[motif] || MOTIF_META.sandglass;
      if (kickerEl) kickerEl.textContent = m.kicker;
      const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
      const ss = String(remainingSec % 60).padStart(2, '0');
      renderPixelClock(clockSvg, `${mm}:${ss}`, m.round, false);
    };

    const measure = () => {
      const rect = wrap.getBoundingClientRect();
      css = Math.max(160, Math.min(rect.width || 300, rect.height || 300));
      dc.resize(css, Math.min(2, window.devicePixelRatio || 1));
      lastFrame = -Infinity;
      canvas.style.width = `${css}px`;
      canvas.style.height = `${css}px`;
    };

    measure();
    if ('ResizeObserver' in window) new ResizeObserver(measure).observe(wrap);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        visible = entries.some((e) => e.isIntersecting);
      }).observe(wrap);
    }

    syncMeta();

    window.addEventListener('sandglass:motif', (e) => {
      motif = e.detail || 'sandglass';
      lastFrame = -Infinity;
      syncMeta();
      engines[motif]?.burst();
    });

    const flipMacro = () => {
      macro = !macro;
      stageEl?.classList.toggle('is-macro', macro);
      if (toggleBtn) toggleBtn.textContent = macro ? '拉远看全景' : '放大看细节';
      engines[motif]?.burst();
    };

    wrap.addEventListener('click', flipMacro);
    toggleBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      flipMacro();
    });

    const render = (now) => {
      requestAnimationFrame(render);
      const interval = reduceMotion ? 1000 : 33;
      if (!visible || css < 8 || now - lastFrame < interval) return;
      lastFrame = now;

      if (!reduceMotion && now - lastTick >= 1000) {
        const steps = Math.floor((now - lastTick) / 1000);
        lastTick += steps * 1000;
        remainingSec -= steps;
        if (remainingSec < 22 * 60) remainingSec = 24 * 60 + 58;
        const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
        const ss = String(remainingSec % 60).padStart(2, '0');
        const m = MOTIF_META[motif] || MOTIF_META.sandglass;
        renderPixelClock(clockSvg, `${mm}:${ss}`, m.round, remainingSec % 2 === 0);
      }

      const cycle = ((now / 1000) % 48) / 48;
      const progress = reduceMotion ? 0.52 : 0.34 + cycle * 0.38;
      const m = MOTIF_META[motif] || MOTIF_META.sandglass;
      const palette = HERO_PALETTES[motif][m.appearance];
      engines[motif].draw(dc, reduceMotion ? 12.3 : now / 1000, {
        running: !reduceMotion,
        paused: false,
        reducedMotion: reduceMotion,
        progress,
        palette,
        satellites: m.sats,
      });
    };

    requestAnimationFrame(render);
  }

  /* ================================================================
   * 2. 新功能与项目视图的实际界面
   * ================================================================ */
  function initHighlights() {
    const buttons = document.querySelectorAll('[data-feature]');
    const link = document.querySelector('.feature-shot');
    const image = link.querySelector('img');
    const title = link.querySelector('.mac-bar-title');
    const example = document.getElementById('report-example');
    let selected = buttons[0];

    function refreshImage() {
      const motif = currentMotif();
      link.href = image.src = `img/shots/${selected.dataset.feature}-${motif}.webp`;
      example.href = `img/shots/sample-${motif}.webp`;
    }

    buttons.forEach(button => button.addEventListener('click', () => {
      if (button === selected) return;
      selected = button;
      buttons.forEach(item => {
        item.setAttribute('aria-pressed', String(item === selected));
        document.getElementById('feature-' + item.dataset.feature).hidden = item !== selected;
      });
      title.textContent = selected.textContent;
      image.alt = '流沙' + selected.textContent + '界面';
      refreshImage();
    }));
    window.addEventListener('sandglass:motif', refreshImage);
    refreshImage();
  }

  function initPrelude() {
    const buttons = document.querySelectorAll('[data-preview]');
    const image = document.getElementById('view-shot');
    const intro = document.getElementById('view-intro');
    const title = document.getElementById('view-title');
    const first = intro.textContent;
    function show(button) {
      buttons.forEach(b => b.setAttribute('aria-pressed', String(b === button)));
      image.src = `img/shots/${button.dataset.preview}-${currentMotif()}.webp`;
      image.alt = title.textContent = '项目工作台 · ' + button.textContent;
      intro.textContent = button.dataset.intro || first;
    }
    buttons.forEach(b => b.addEventListener('click', () => show(b)));
    window.addEventListener('sandglass:motif', () => show(document.querySelector('[data-preview][aria-pressed="true"]')));
    show(buttons[0]);
  }

  /* ================================================================
   * 3. 镜头聚焦放大舞台（支持多章节独立实例）
   * ================================================================ */
  const SCREEN_NAMES = {
    today: '首页 · 推进态',
    due: '到期事项 · 未来两周',
    panorama: '项目工作台 · 阶段全景',
    projects: '项目工作台 · 任务板',
    phases: '项目工作台 · 阶段与交付',
    gantt: '甘特时间轴 · 计划与投入',
    telemetry: '复盘与档案 · 实时遥测',
    weekly: '复盘与档案 · 自然周周报',
    notes: '笔记 · 分屏 Markdown 与关联',
    tasks: '任务 · 跨项目筛选与排序',
    cmdk: '效率 · 应用内命令面板',
    settings: '设置 · 主题、专注音景与模板',
  };

  function mountSpotlight(root) {
    const stage = root.querySelector('[data-cam-stage]');
    const img = root.querySelector('[data-cam-img]');
    const maskRect = root.querySelector('[data-cam-mask-rect]');
    const focusRing = root.querySelector('[data-cam-ring]');
    const dimRect = root.querySelector('[data-cam-dim]');
    const screenBadge = root.querySelector('[data-cam-screen]');
    const zoomBadge = root.querySelector('[data-cam-zoom]');
    const callout = root.querySelector('[data-cam-callout]');
    const calloutTitle = root.querySelector('[data-cam-title]');
    const calloutDesc = root.querySelector('[data-cam-desc]');
    const beats = Array.from(root.querySelectorAll('.beat'));
    const tabs = Array.from(root.querySelectorAll('.cam-tab'));
    if (!stage || !img || beats.length === 0) return;

    const totalStr = String(beats.length).padStart(2, '0');
    let activeIndex = 0;
    let activeShot = beats[0].dataset.shot || 'today';
    let manualLockUntil = 0;

    function swapShot(shot) {
      const motif = currentMotif();
      const targetSrc = `img/shots/${shot}-${motif}.webp`;
      if (img.getAttribute('src') === targetSrc) {
        img.classList.remove('is-swapping');
        return;
      }
      img.classList.add('is-swapping');
      const loader = new Image();
      loader.onerror = () => img.classList.remove('is-swapping');
      loader.onload = () => {
        if (activeShot !== shot || currentMotif() !== motif) return;
        img.src = targetSrc;
        img.classList.remove('is-swapping');
      };
      loader.src = targetSrc;
    }

    function applyBeat(idx, fromClick) {
      const beat = beats[idx];
      if (!beat) return;
      activeIndex = idx;

      const shot = beat.dataset.shot || 'today';
      const x = Number(beat.dataset.x || 0);
      const y = Number(beat.dataset.y || 0);
      const w = Number(beat.dataset.w || 1600);
      const h = Number(beat.dataset.h || 1000);
      const scale = Number(beat.dataset.scale || 1);
      const dim = Number(beat.dataset.dim ?? 0.44);
      const title = beat.dataset.calloutTitle || '';
      const desc = beat.dataset.calloutDesc || '';

      beats.forEach((b, i) => {
        b.classList.toggle('is-active', i === idx);
        b.setAttribute('aria-current', i === idx ? 'step' : 'false');
      });

      tabs.forEach((t) => {
        t.setAttribute('aria-pressed', String(t.dataset.chapter === beat.dataset.chapter));
      });

      activeShot = shot;
      swapShot(shot);

      if (screenBadge) screenBadge.textContent = SCREEN_NAMES[shot] || shot;
      if (zoomBadge) {
        const idxStr = String(idx + 1).padStart(2, '0');
        zoomBadge.textContent = `${idxStr} / ${totalStr}`;
      }

      // 精确平移 + 缩放并钳制边界，防止露出画布底边
      const cx = (x + w / 2) / 1600;
      const cy = (y + h / 2) / 1000;
      const minT = 100 - 100 * scale;
      let tx = 50 - cx * 100 * scale;
      let ty = 50 - cy * 100 * scale;
      tx = Math.max(minT, Math.min(0, tx));
      ty = Math.max(minT, Math.min(0, ty));

      if (reduceMotion) stage.style.transition = 'none';
      stage.style.transform = `translate3d(${tx.toFixed(3)}%, ${ty.toFixed(3)}%, 0) scale(${scale})`;

      const pad = scale > 1.05 ? 8 : 0;
      const rx = Math.max(0, x - pad);
      const ry = Math.max(0, y - pad);
      const rw = Math.min(1600 - rx, w + pad * 2);
      const rh = Math.min(1000 - ry, h + pad * 2);
      const showSpot = scale > 1.05 && dim > 0;

      if (maskRect) {
        maskRect.setAttribute('x', String(rx));
        maskRect.setAttribute('y', String(ry));
        maskRect.setAttribute('width', String(rw));
        maskRect.setAttribute('height', String(rh));
      }
      if (focusRing) {
        focusRing.setAttribute('x', String(rx));
        focusRing.setAttribute('y', String(ry));
        focusRing.setAttribute('width', String(rw));
        focusRing.setAttribute('height', String(rh));
        focusRing.style.opacity = showSpot ? '1' : '0';
      }
      if (dimRect) {
        dimRect.style.opacity = showSpot ? String(dim) : '0';
      }

      if (callout && calloutTitle && calloutDesc) {
        calloutTitle.textContent = title;
        calloutDesc.textContent = desc;
        callout.classList.remove('is-pop');
        void callout.offsetWidth;
        callout.classList.add('is-pop');
      }

      if (fromClick) manualLockUntil = Date.now() + 750;
    }

    beats.forEach((beat, idx) => {
      beat.addEventListener('click', () => applyBeat(idx, true));
    });

    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        const ch = tab.dataset.chapter;
        const firstIdx = beats.findIndex((b) => b.dataset.chapter === ch);
        if (firstIdx >= 0) {
          applyBeat(firstIdx, true);
          beats[firstIdx].scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
        }
      });
    });

    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver(
        (entries) => {
          if (Date.now() < manualLockUntil) return;
          let best = null;
          for (const en of entries) {
            if (!en.isIntersecting) continue;
            if (!best || en.intersectionRatio > best.intersectionRatio) best = en;
          }
          if (best) {
            const idx = beats.indexOf(best.target);
            if (idx >= 0 && idx !== activeIndex) applyBeat(idx, false);
          }
        },
        { rootMargin: '-34% 0px -38% 0px', threshold: [0.1, 0.35, 0.6, 0.85] }
      );
      beats.forEach((b) => io.observe(b));
    }

    const usedShots = [...new Set(beats.map((b) => b.dataset.shot).filter(Boolean))];
    const preload = () => {
      const m = currentMotif();
      for (const s of usedShots) {
        const i = new Image();
        i.src = `img/shots/${s}-${m}.webp`;
      }
    };

    window.addEventListener('sandglass:motif', () => {
      swapShot(activeShot);
      preload();
    });

    if ('requestIdleCallback' in window) requestIdleCallback(preload);
    else setTimeout(preload, 700);

    applyBeat(0, false);
  }

  /* ================================================================
   * 4. 页面轻入场（Reveal）
   * ================================================================ */
  function initReveals() {
    const els = document.querySelectorAll('[data-reveal]');
    if (reduceMotion || !('IntersectionObserver' in window)) {
      els.forEach((el) => el.classList.add('is-in'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (en.isIntersecting) {
            en.target.classList.add('is-in');
            io.unobserve(en.target);
          }
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -40px 0px' }
    );
    els.forEach((el) => io.observe(el));
  }

  initHeroEngine();
  initHighlights();
  initPrelude();
  document.querySelectorAll('[data-spotlight]').forEach(mountSpotlight);
  initReveals();
})();
