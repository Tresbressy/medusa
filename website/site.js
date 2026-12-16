const guide = document.querySelector('#guide');
const mobileNav = document.querySelector('.mobile-nav');
document.addEventListener('click', event => {
  if (!mobileNav.contains(event.target)) mobileNav.open = false;
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && mobileNav.open) {
    mobileNav.open = false;
    mobileNav.querySelector('summary').focus();
  }
});
mobileNav.querySelector('nav').addEventListener('click', (event) => {
  if (event.target.closest('a')) mobileNav.open = false;
});
const steps = [...guide.querySelectorAll('.guide-step')];
const previous = document.querySelector('#guide-prev');
const next = document.querySelector('#guide-next');
const count = document.querySelector('#guide-count');
let step = 0;

function showStep(index) {
  const direction = index < step ? -1 : 1;
  step = index;
  steps.forEach((panel, i) => { panel.hidden = i !== index; });
  count.textContent = `· ${index + 1} of ${steps.length}`;
  previous.hidden = index === 0;
  next.textContent = index === steps.length - 1 ? 'Done' : 'Next';
  if (guide.open && window.anime && !reducedMotion.matches) {
    window.anime.animate(steps[index], {
      x: [direction * 18, 0], opacity: [0.45, 1], duration: 300, ease: 'outCubic'
    });
  }
}

document.querySelector('#open-guide').addEventListener('click', () => {
  showStep(0);
  guide.showModal();
  if (window.anime && !reducedMotion.matches) {
    window.anime.animate(guide, {
      scale: [0.96, 1], opacity: [0.4, 1], duration: 320, ease: 'outQuart'
    });
  }
});
previous.addEventListener('click', () => {
  showStep(step - 1);
  if (step === 0) next.focus();
});
next.addEventListener('click', () => {
  if (step === steps.length - 1) guide.close();
  else showStep(step + 1);
});

const canvas = document.querySelector('#orbit');
const ctx = canvas?.getContext('2d');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const tau = Math.PI * 2;
const mint = '112,244,186';
const aqua = '54,214,200';
const brightMint = '202,255,228';
const coral = '238,110,98';
const palette = [mint, aqua, brightMint];
const RIBBONS = 4;
const STRANDS_PER_RIBBON = 7;
const STEPS = 96;
const CHUNKS = 12;
const CHUNK_STEPS = STEPS / CHUNKS;
const STRAND_LEN = STEPS + 1;
const points = new Float32Array(RIBBONS * STRANDS_PER_RIBBON * STRAND_LEN * 4);
const scratch = new Float32Array(4);
const dust = Array.from({length: 108}, (_, i) => ({
  angle: (i * 2.399963) % tau,
  ribbon: i % RIBBONS,
  sub: ((i % 19) / 18 - .5) * 1.25,
  speed: .24 + (i % 5) * .055,
  radius: .85 + (i % 4) * .42,
  coral: i % 9 === 0,
}));
let width = 0, height = 0, visible = false, frame = 0;

function ptIdx(r, s, i) {
  return ((r * STRANDS_PER_RIBBON + s) * STRAND_LEN + i) * 4;
}

function projectOrbit(angle, r, sub, shift, out, offset) {
  const baseScale = .84 + r * .085;
  const rx = Math.min(width * .41, Math.max(width * .34, height * .46)) * baseScale;
  const ry = Math.min(height * .26, Math.max(height * .2, width * .29)) * baseScale;
  const wave = Math.sin(angle * 3 - shift * 1.3 + r * 1.2) * (13 + sub * 11);
  const twist = angle * 2 + shift * 1.15 + r * 1.55;
  const spread = sub * (34 + r * 5);
  const lx = Math.cos(angle) * (rx + wave + Math.cos(twist) * spread);
  const ly = Math.sin(angle) * (ry + wave * .72 + Math.sin(twist) * spread * .42);
  const lz = Math.sin(angle * 2 + r * 1.65 + shift * .7) * 58 + Math.sin(twist) * spread * .88;

  const px = .54 + (r - 1.5) * .19;
  const rz = -.58 + (r - 1.5) * .12 + Math.sin(shift * .45 + r) * .04;
  const cosPx = Math.cos(px), sinPx = Math.sin(px);
  const cosRz = Math.cos(rz), sinRz = Math.sin(rz);

  const y1 = ly * cosPx - lz * sinPx;
  const z1 = ly * sinPx + lz * cosPx;
  const x2 = lx * cosRz - y1 * sinRz;
  const y2 = lx * sinRz + y1 * cosRz;

  const fov = Math.max(420, Math.min(width, height) * 1.18);
  const persp = Math.max(.45, Math.min(1.65, fov / (fov - z1)));
  out[offset] = width * .5 + x2 * persp;
  out[offset + 1] = height * .52 + y2 * persp;
  out[offset + 2] = z1;
  out[offset + 3] = persp;
}

function strokeChunk(r, s, start, end) {
  ctx.beginPath();
  for (let i = start; i <= end; i++) {
    const idx = ptIdx(r, s, i);
    if (i === start) ctx.moveTo(points[idx], points[idx + 1]);
    else ctx.lineTo(points[idx], points[idx + 1]);
  }
  ctx.stroke();
}

function draw(time = 0) {
  frame = 0;
  if (!ctx || !width || !height) return;
  const shift = reducedMotion.matches ? .65 : time / 4200;
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, width, height);

  const glow = ctx.createRadialGradient(width * .5, height * .52, 0, width * .5, height * .52, Math.min(width, height) * .6);
  glow.addColorStop(0, '#1c634433');
  glow.addColorStop(.48, '#0f3d2d22');
  glow.addColorStop(1, '#080e0b00');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  for (let r = 0; r < RIBBONS; r++) {
    for (let s = 0; s < STRANDS_PER_RIBBON; s++) {
      const sub = s / (STRANDS_PER_RIBBON - 1) - .5;
      for (let i = 0; i <= STEPS; i++) {
        const angle = (i / STEPS) * tau;
        projectOrbit(angle, r, sub, shift, points, ptIdx(r, s, i));
      }
    }
  }

  for (const frontPass of [false, true]) {
    for (let r = 0; r < RIBBONS; r++) {
      const ribbonTone = r % 2 === 0 ? mint : aqua;
      for (let c = 0; c < CHUNKS; c++) {
        const start = c * CHUNK_STEPS;
        const end = start + CHUNK_STEPS;
        const midIdx = ptIdx(r, 3, start + (CHUNK_STEPS >> 1));
        const zMid = points[midIdx + 2];
        if ((zMid > 0) !== frontPass) continue;

        ctx.beginPath();
        for (let i = start; i <= end; i++) {
          const idx = ptIdx(r, 0, i);
          if (i === start) ctx.moveTo(points[idx], points[idx + 1]);
          else ctx.lineTo(points[idx], points[idx + 1]);
        }
        for (let i = end; i >= start; i--) {
          const idx = ptIdx(r, STRANDS_PER_RIBBON - 1, i);
          ctx.lineTo(points[idx], points[idx + 1]);
        }
        ctx.closePath();
        const depthFade = frontPass ? .075 + Math.min(.06, zMid * .00045) : .032;
        ctx.fillStyle = `rgba(${ribbonTone},${depthFade})`;
        ctx.fill();
      }
    }

    if (frontPass) {
      ctx.globalCompositeOperation = 'lighter';
      for (let r = 0; r < RIBBONS; r++) {
        const glowTone = r % 2 === 0 ? mint : aqua;
        for (const s of [0, 3, 6]) {
          for (let c = 0; c < CHUNKS; c++) {
            const start = c * CHUNK_STEPS;
            const end = start + CHUNK_STEPS;
            const midIdx = ptIdx(r, s, start + (CHUNK_STEPS >> 1));
            const zMid = points[midIdx + 2];
            if (zMid <= 0) continue;
            const pMid = points[midIdx + 3];
            ctx.strokeStyle = `rgba(${glowTone},${s === 3 ? .14 : .11})`;
            ctx.lineWidth = (s === 3 ? 6.5 : 4.2) * pMid;
            strokeChunk(r, s, start, end);
          }
        }
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    for (let r = 0; r < RIBBONS; r++) {
      for (let s = 0; s < STRANDS_PER_RIBBON; s++) {
        const isEdge = s === 0 || s === STRANDS_PER_RIBBON - 1;
        const isCore = s === 3;
        const color = isEdge ? brightMint : palette[(r + s) % palette.length];
        for (let c = 0; c < CHUNKS; c++) {
          const start = c * CHUNK_STEPS;
          const end = start + CHUNK_STEPS;
          const midIdx = ptIdx(r, s, start + (CHUNK_STEPS >> 1));
          const zMid = points[midIdx + 2];
          if ((zMid > 0) !== frontPass) continue;
          const pMid = points[midIdx + 3];
          const depthRatio = Math.max(0, Math.min(1, (zMid + 140) / 280));
          const alpha = frontPass
            ? (isEdge ? .52 : isCore ? .64 : .32) + depthRatio * .28
            : (isEdge ? .22 : isCore ? .26 : .13) + depthRatio * .1;
          ctx.strokeStyle = `rgba(${color},${alpha})`;
          ctx.lineWidth = (isEdge ? 1.55 : isCore ? 1.85 : .78) * pMid;
          strokeChunk(r, s, start, end);

          if (frontPass && isEdge && (r === 0 || r === 2) && c % 6 === 2) {
            ctx.strokeStyle = `rgba(${coral},.52)`;
            ctx.lineWidth = 1.65 * pMid;
            strokeChunk(r, s, start, end);
          }
        }
      }
    }
  }

  for (const [i, particle] of dust.entries()) {
    const headAngle = particle.angle + shift * particle.speed;
    projectOrbit(headAngle, particle.ribbon, particle.sub, shift, scratch, 0);
    const hx = scratch[0], hy = scratch[1], hz = scratch[2], hp = scratch[3];
    const inFront = hz > 0;
    const pulse = .55 + .45 * Math.sin(headAngle * 2 + i);
    const tone = particle.coral ? coral : palette[i % palette.length];
    const headAlpha = (inFront ? .58 : .22) * pulse + (particle.coral && inFront ? .22 : 0);

    ctx.globalCompositeOperation = inFront ? 'lighter' : 'source-over';
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    for (let t = 1; t <= 3; t++) {
      projectOrbit(headAngle - t * .052, particle.ribbon, particle.sub, shift, scratch, 0);
      ctx.lineTo(scratch[0], scratch[1]);
    }
    ctx.strokeStyle = `rgba(${tone},${headAlpha * .42})`;
    ctx.lineWidth = particle.radius * hp * (inFront ? 1.35 : .85);
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.fillStyle = `rgba(${tone},${Math.min(.95, headAlpha)})`;
    ctx.beginPath();
    ctx.arc(hx, hy, particle.radius * hp * (particle.coral ? 1.15 : .95), 0, tau);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';

  if (visible && !document.hidden && !reducedMotion.matches) frame = requestAnimationFrame(draw);
}

function refresh() {
  cancelAnimationFrame(frame);
  frame = 0;
  if (!visible || document.hidden) return;
  if (reducedMotion.matches) draw(0);
  else frame = requestAnimationFrame(draw);
}

if (ctx) {
  new ResizeObserver(([{contentRect}]) => {
    ({width, height} = contentRect);
    const density = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    ctx.setTransform(density, 0, 0, density, 0, 0);
    draw(performance.now());
    refresh();
  }).observe(canvas);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    refresh();
  }).observe(canvas);
  reducedMotion.addEventListener('change', refresh);
  document.addEventListener('visibilitychange', refresh);
}
