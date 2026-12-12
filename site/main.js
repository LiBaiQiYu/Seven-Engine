/* URE Engine — landing behaviour. No dependencies, no framework. */
(() => {
  const doc = document;
  const root = doc.documentElement;
  root.classList.add('js');

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const raf = window.requestAnimationFrame.bind(window);

  /* ------------------------------------------------------ masthead + progress */
  const masthead = doc.getElementById('masthead');
  const progress = doc.getElementById('progress');
  let queued = false;

  const onScroll = () => {
    if (queued) return;
    queued = true;
    raf(() => {
      queued = false;
      const y = window.scrollY;
      const max = doc.body.scrollHeight - window.innerHeight;
      masthead?.classList.toggle('is-stuck', y > 18);
      if (progress) progress.style.transform = `scaleX(${max > 0 ? Math.min(1, y / max) : 0})`;
    });
  };

  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  /* ------------------------------------------------------------- hero stage */
  // Four engine captures rotate every 9s with a 1s crossfade. Pure CSS transforms;
  // the animation pauses the moment the hero leaves the viewport.
  const stage = doc.querySelector('.stage');
  const hero = doc.querySelector('.hero');

  if (stage && hero && !reduce) {
    stage.classList.add('is-live');

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(
        (entries) => {
          for (const entry of entries) stage.classList.toggle('is-paused', !entry.isIntersecting);
        },
        { threshold: [0, 0.04] },
      ).observe(hero);
    }

    // pointer parallax: the scene drifts a few pixels against the cursor
    if (fine) {
      hero.addEventListener('pointermove', (event) => {
        const rect = hero.getBoundingClientRect();
        const dx = (event.clientX - rect.left) / rect.width - 0.5;
        const dy = (event.clientY - rect.top) / rect.height - 0.5;
        stage.style.transform = `translate3d(${(-dx * 16).toFixed(2)}px, ${(-dy * 10).toFixed(
          2,
        )}px, 0) scale(1.02)`;
      });
      hero.addEventListener('pointerleave', () => {
        stage.style.transform = '';
      });
    }
  }

  /* ------------------------------------------------------------------ reveal */
  const revealables = ['.sec-head', '.promises li', '.tiles .tile', '.band', '.fact', '.facts-note'];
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

  /* -------------------------------------------------------------- active nav */
  const links = Array.from(doc.querySelectorAll('.nav a[href^="#"]'));
  const sections = links.map((link) => doc.querySelector(link.getAttribute('href'))).filter(Boolean);

  if (sections.length && 'IntersectionObserver' in window) {
    const spy = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const id = `#${entry.target.id}`;
          links.forEach((link) => link.classList.toggle('is-active', link.getAttribute('href') === id));
        }
      },
      { rootMargin: '-45% 0px -50% 0px' },
    );
    sections.forEach((section) => spy.observe(section));
  }
})();
