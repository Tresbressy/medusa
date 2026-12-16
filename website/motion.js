(() => {
  const anime = window.anime;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  if (!anime?.animate || !anime?.stagger || reducedMotion.matches) return;

  const { animate, stagger, createSpring } = anime;

  function splitHeadingWords(heading) {
    if (!heading) return [];
    const label = heading.textContent.replace(/\s+/g, ' ').trim();
    if (label) heading.setAttribute('aria-label', label);

    const words = [];
    const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    let node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue && node.nodeValue.trim()) textNodes.push(node);
    }

    for (const textNode of textNodes) {
      const frag = document.createDocumentFragment();
      for (const part of textNode.nodeValue.split(/(\s+)/)) {
        if (!part) continue;
        if (/^\s+$/.test(part)) {
          frag.appendChild(document.createTextNode(part));
        } else {
          const span = document.createElement('span');
          span.textContent = part;
          span.style.display = 'inline-block';
          span.setAttribute('aria-hidden', 'true');
          frag.appendChild(span);
          words.push(span);
        }
      }
      textNode.parentNode.replaceChild(frag, textNode);
    }
    return words;
  }


  function createNavReveal(targets, { duration, step, start = 0 }) {
    let anim = null;
    let token = 0;

    function clear() {
      token += 1;
      anim = null;
      for (const el of targets) {
        el.style.opacity = '';
        el.style.clipPath = '';
      }
    }

    function stop() {
      anim?.cancel?.();
      clear();
    }

    function play() {
      stop();
      if (!targets.length || reducedMotion.matches) return;
      const current = token;
      anim = animate(targets, {
        opacity: [0, 1],
        clipPath: ['inset(0% 0% 100% 0%)', 'inset(0% 0% 0% 0%)'],
        duration,
        ease: 'outCubic',
        delay: stagger(step, { start }),
        onComplete: () => {
          if (current !== token) return;
          clear();
        },
      });
    }

    return { play, stop };
  }

  // Hero entrance choreography
  const desktopNav = createNavReveal(
    [...document.querySelectorAll('.site-head > nav a')],
    { duration: 460, step: 55, start: 80 },
  );
  desktopNav.play();

  const mobileNav = document.querySelector('.mobile-nav');
  const mobileNavReveal = createNavReveal(
    [...document.querySelectorAll('.mobile-nav nav a[href^="#"]')],
    { duration: 360, step: 45, start: 30 },
  );
  if (mobileNav) {
    mobileNav.addEventListener('toggle', () => {
      if (mobileNav.open) mobileNavReveal.play();
      else mobileNavReveal.stop();
    });
  }

  const eyebrow = document.querySelector('.hero-copy .eyebrow');
  const headingWords = splitHeadingWords(document.querySelector('.hero-copy h1'));
  const subtitle = document.querySelector('.hero-copy > p');
  const actions = document.querySelector('.hero-copy .actions');
  const platforms = document.querySelector('.hero-copy .platforms');
  const orbit = document.querySelector('#orbit');
  const phoneStage = document.querySelector('.phone-stage');
  const demoLabel = document.querySelector('.demo-label');


  if (eyebrow) {
    animate(eyebrow, { y: [12, 0], opacity: [0, 1], duration: 480, ease: 'outCubic', delay: 30 });
  }
  if (headingWords.length) {
    animate(headingWords, {
      y: [20, 0],
      opacity: [0, 1],
      duration: 620,
      ease: 'outExpo',
      delay: stagger(65, { start: 90 }),
    });
  }
  if (subtitle) {
    animate(subtitle, { y: [14, 0], opacity: [0, 1], duration: 520, ease: 'outCubic', delay: 250 });
  }
  if (actions) {
    animate(actions, { y: [12, 0], opacity: [0, 1], duration: 480, ease: 'outCubic', delay: 330 });
  }
  if (platforms) {
    animate(platforms, { opacity: [0, 1], duration: 450, ease: 'outCubic', delay: 420 });
  }
  if (orbit) {
    animate(orbit, { opacity: [0, 1], duration: 800, ease: 'outQuad', delay: 60 });
  }
  if (phoneStage) {
    // Animate .phone-stage so .phone-angle keeps its CSS rotate(8deg) transform.
    const phoneEase = typeof createSpring === 'function'
      ? createSpring({ stiffness: 110, damping: 16, mass: 1 })
      : 'outBack(1.15)';
    animate(phoneStage, {
      y: [30, 0],
      scale: [0.94, 1],
      opacity: [0, 1],
      duration: 780,
      ease: phoneEase,
      delay: 150,
    });
  }
  if (demoLabel) {
    animate(demoLabel, { y: [8, 0], opacity: [0, 1], duration: 450, ease: 'outCubic', delay: 500 });
  }

  // Restrained viewport reveals for lower sections
  const revealSingles = [...document.querySelectorAll(
    'main > section:not(.hero) .section-intro, #desktop, .pair-panel, .download-section'
  )];
  const revealGroups = [
    { container: document.querySelector('.feature-grid'), selector: 'article', step: 75, y: 16 },
    { container: document.querySelector('.faq-list'), selector: 'details', step: 55, y: 12 },
  ].filter(g => g.container);

  const pending = new Set();
  let observer = null;

  reducedMotion.addEventListener('change', () => {
    if (!reducedMotion.matches) return;
    desktopNav.stop();
    mobileNavReveal.stop();
    observer?.disconnect();
    pending.clear();
  });

  const isBelowFold = el => el.getBoundingClientRect().top >= window.innerHeight * 0.95;

  for (const el of revealSingles) {
    if (isBelowFold(el)) {
      pending.add(el);
    }
  }
  for (const group of revealGroups) {
    if (isBelowFold(group.container)) {
      pending.add(group.container);
    }
  }

  if (!pending.size || typeof IntersectionObserver !== 'function') {
    return;
  }

  const groupMap = new Map(revealGroups.map(g => [g.container, g]));
  observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const target = entry.target;
      observer.unobserve(target);
      pending.delete(target);

      const group = groupMap.get(target);
      if (group) {
        const items = [...target.querySelectorAll(group.selector)];
        if (items.length) {
          animate(items, {
            y: [group.y, 0],
            opacity: [0, 1],
            duration: 500,
            ease: 'outCubic',
            delay: stagger(group.step),
          });
        }
      } else {
        animate(target, { y: [18, 0], opacity: [0, 1], duration: 560, ease: 'outCubic' });
      }
    }
  }, { rootMargin: '0px 0px 48px 0px' });

  for (const el of pending) observer.observe(el);
})();
