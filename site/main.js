/* URE Engine — landing behaviour. No dependencies, no framework. */
(() => {
  const doc = document;
  const root = doc.documentElement;
  root.classList.add('js');

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const raf = window.requestAnimationFrame.bind(window);

  /* --------------------------------------------------------------- language */
  const META = {
    'zh-CN': {
      title: 'URE / Seven Engine — 浏览器实时 3D 引擎与独立图形库',
      description:
        'URE（Universal Realtime Engine / Seven Engine）是使用 TypeScript 开发的浏览器实时 3D 引擎，提供 WebGL2 与 WebGPU 双后端、22 个核心模块包、@ure/graphics 独立轻量化 JS/TS 图形库与可复现的图形数学契约测试。',
    },
    en: {
      title: 'URE / Seven Engine — Browser Realtime 3D Engine & Graphics SDK',
      description:
        'URE (Universal Realtime Engine / Seven Engine) is a TypeScript realtime 3D engine for the browser with WebGL2 and WebGPU backends, 22 packages, the standalone @ure/graphics JS/TS library, and reproducible graphics math contract tests.',
    },
  };
  const langButtons = Array.from(doc.querySelectorAll('[data-set-lang]'));

  const applyLang = (lang, persist) => {
    const next = lang === 'en' ? 'en' : 'zh-CN';
    const meta = META[next];
    root.dataset.lang = next;
    root.lang = next;
    langButtons.forEach((btn) =>
      btn.setAttribute('aria-pressed', String(btn.dataset.setLang === next)),
    );
    doc.title = meta.title;
    for (const [selector, value] of [
      ['meta[name="description"]', meta.description],
      ['meta[property="og:title"]', meta.title],
      ['meta[property="og:description"]', meta.description],
    ]) {
      doc.querySelector(selector)?.setAttribute('content', value);
    }
    if (persist) {
      root.classList.add('lang-switched');
      try {
        localStorage.setItem('ure-site-lang', next);
      } catch {}
    }
  };

  langButtons.forEach((btn) => {
    btn.addEventListener('click', () => applyLang(btn.dataset.setLang || 'zh-CN', true));
  });
  applyLang(root.dataset.lang || 'zh-CN', false);

  /* ------------------------------------------------------ masthead + progress */
  const masthead = doc.getElementById('masthead');
  const progress = doc.getElementById('progress');
  const links = Array.from(doc.querySelectorAll('.nav a[href^="#"]'));
  const sections = links
    .map((link) => ({ link, el: doc.querySelector(link.getAttribute('href')) }))
    .filter((entry) => Boolean(entry.el));
  let queued = false;

  const updateActiveNav = (y, max) => {
    if (!sections.length) return;
    let activeLink = null;
    if (max > 0 && y >= max - 36) {
      activeLink = sections[sections.length - 1].link;
    } else {
      const marker = 140;
      for (const item of sections) {
        if (item.el.getBoundingClientRect().top <= marker) activeLink = item.link;
      }
    }
    for (const item of sections) {
      item.link.classList.toggle('is-active', item.link === activeLink);
    }
  };

  const onScroll = () => {
    if (queued) return;
    queued = true;
    raf(() => {
      queued = false;
      const y = window.scrollY;
      const max = doc.body.scrollHeight - window.innerHeight;
      masthead?.classList.toggle('is-stuck', y > 18);
      if (progress) progress.style.transform = `scaleX(${max > 0 ? Math.min(1, y / max) : 0})`;
      updateActiveNav(y, max);
    });
  };

  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });

  doc.querySelectorAll('a[href="#top"]').forEach((el) => {
    el.addEventListener('click', (event) => {
      event.preventDefault();
      window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
      if (window.location.hash) {
        try {
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
        } catch {}
      }
    });
  });

  /* ------------------------------------------------------------------ reveal */
  const revealables = [
    '.sec-head',
    '.spotlight',
    '.sdk-code-card',
    '.sdk-spec',
    '.promises li',
    '.pillars li',
    '.tiles .tile',
    '.band',
    '.milestone',
    '.fact',
    '.facts-note',
  ];
  revealables.forEach((selector) => {
    doc.querySelectorAll(selector).forEach((el) => el.classList.add('reveal'));
  });

  const targets = Array.from(doc.querySelectorAll('.reveal'));

  if (!('IntersectionObserver' in window) || reduce) {
    targets.forEach((el) => el.classList.add('is-in'));
  } else {
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target;
          const siblings = el.parentElement ? Array.from(el.parentElement.children) : [];
          const index = Math.min(siblings.indexOf(el), 8);
          el.style.transitionDelay = `${Math.max(0, index) * 55}ms`;
          el.classList.add('is-in');
          io.unobserve(el);
        }
      },
      { rootMargin: '0px 0px -6% 0px', threshold: 0.05 },
    );
    targets.forEach((el) => io.observe(el));
  }

  /* ------------------------------------------------------------ code copy UI */
  const copyBtn = doc.getElementById('sdk-copy');
  const codeBlock = doc.getElementById('sdk-snippet');
  if (copyBtn && codeBlock && navigator.clipboard) {
    let timer = 0;
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(codeBlock.textContent || '');
        copyBtn.classList.add('is-copied');
        copyBtn.dataset.copied = '1';
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          copyBtn.classList.remove('is-copied');
          delete copyBtn.dataset.copied;
        }, 1600);
      } catch {}
    });
  }

  /* ------------------------------------------------------------- magnetic UI */
  if (fine && !reduce) {
    doc.querySelectorAll('[data-magnetic]').forEach((el) => {
      const strength = 5;
      el.addEventListener('pointermove', (event) => {
        const rect = el.getBoundingClientRect();
        const dx = (event.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
        const dy = (event.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
        el.style.transform = `translate(${(dx * strength).toFixed(2)}px, ${(
          dy *
          strength *
          0.6
        ).toFixed(2)}px)`;
      });
      el.addEventListener('pointerleave', () => {
        el.style.transform = '';
      });
    });
  }
})();
