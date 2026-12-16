(() => {
  const demo = document.getElementById('desktop');
  if (!demo) return;

  const pages = ['Tasks', 'Team workspace', 'Agents', 'Accounts', 'Review', 'History', 'Intelligence'];
  const icons = {
    Tasks: 'M4 4h16v12H9l-5 4zM8 8h8m-8 4h5',
    'Team workspace': 'M3 6h7l2 2h9v12H3z',
    Agents: 'M5 7l7-4 7 4v10l-7 4-7-4zM5 7l7 4 7-4m-7 4v10',
    Accounts: 'M4 20v-2a4 4 0 014-4h8a4 4 0 014 4v2M12 10a3 3 0 100-6 3 3 0 000 6z',
    Review: 'M6 5v10m0 6v-2m12-12v4a4 4 0 01-4 4H6M6 5a2 2 0 100-4 2 2 0 000 4zm12 2a2 2 0 100-4 2 2 0 000 4z',
    History: 'M3 12a9 9 0 119 9m-9-9V6m0 6h6m3-5v5l4 2',
    Intelligence: 'M5 19v-5m7 5V5m7 14V9',
  };
  const icon = (page) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[page]}"/></svg>`;
  const tasks = [
    ['Map the settings architecture', 'Codex', 'Mapped the preference store and catalogued existing settings routes.'],
    ['Build the shared preferences model', 'Codex', 'Added typed defaults and migration coverage.'],
    ['Refactor the settings interface', 'Claude Code', 'Moving account and notification settings onto the shared model.'],
    ['Verify changes and prepare review', 'Codex', 'Integration checks run after the interface changes are ready.'],
  ];
  const providers = [
    ['C', 'Codex', 'Lead · Integration', 'Watching'],
    ['✳', 'Claude Code', 'Worker · Settings UI', 'Working'],
  ];
  const reviewChecks = [
    ['Integration suite', 'npm test', '14 passed · 0.82s', 'All cache key, atomic write, and fallback assertions passed.'],
    ['Type check', 'tsc --noEmit', '0 errors · 1.10s', 'Verified strict types across src/cache.ts and src/build.ts.'],
    ['Cache benchmark', 'bench:cache', '-64% warm build', 'Warm cache hit restored artifacts in 410ms (down from 1.14s).'],
  ];
  const reviewFiles = [
    {
      path: 'src/cache.ts',
      status: 'Modified',
      summary: 'Include lockfile hash in key and write manifest atomically.',
      hunks: [{
        header: '@@ -18,9 +18,13 @@ export function resolveCacheKey(input: CacheInput)',
        oldStart: 18,
        newStart: 18,
        lines: [
          [' ', 'export function resolveCacheKey(input: CacheInput): string {'],
          ['-', '  const base = `${input.target}:${input.nodeVersion}`;'],
          ['-', '  return sha256(base);'],
          ['+', '  const lock = input.lockfileHash ?? "none";'],
          ['+', '  const base = `${input.target}:${input.nodeVersion}:${lock}`;'],
          ['+', '  return sha256(base).slice(0, 16);'],
          [' ', '}'],
          [' ', ''],
          [' ', 'export async function writeManifest(dir: string, data: Manifest) {'],
          ['-', '  await writeFile(join(dir, "manifest.json"), JSON.stringify(data));'],
          ['+', '  const tmp = join(dir, `.manifest-${process.pid}.tmp`);'],
          ['+', '  await writeFile(tmp, JSON.stringify(data, null, 2));'],
          ['+', '  await rename(tmp, join(dir, "manifest.json"));'],
          [' ', '}'],
        ],
      }],
    },
    {
      path: 'src/build.ts',
      status: 'Modified',
      summary: 'Pass lockfile digest and short-circuit verified cache hits.',
      hunks: [{
        header: '@@ -42,8 +42,11 @@ export async function runBuild(ctx: BuildContext)',
        oldStart: 42,
        newStart: 42,
        lines: [
          [' ', 'export async function runBuild(ctx: BuildContext) {'],
          ['-', '  const key = resolveCacheKey({ target: ctx.target, nodeVersion: process.version });'],
          ['+', '  const lockfileHash = await hashFile(ctx.lockfilePath);'],
          ['+', '  const key = resolveCacheKey({'],
          ['+', '    target: ctx.target,'],
          ['+', '    nodeVersion: process.version,'],
          ['+', '    lockfileHash,'],
          ['+', '  });'],
          [' ', '  const hit = await readManifest(ctx.cacheDir, key);'],
          ['-', '  if (hit) return hit;'],
          ['+', '  if (hit?.integrity === "verified") return { ...hit, cached: true };'],
          [' ', '  return executeBundle(ctx, key);'],
        ],
      }],
    },
    {
      path: 'tests/cache.test.ts',
      status: 'Modified',
      summary: 'Cover lockfile invalidation and boolean cache flag.',
      hunks: [{
        header: '@@ -27,5 +27,10 @@ describe("build cache", () => {',
        oldStart: 27,
        newStart: 27,
        lines: [
          [' ', '  it("reuses cache when lockfile is unchanged", async () => {'],
          [' ', '    const first = await runBuild(ctx);'],
          ['-', '    expect(first.cached).toBeFalsy();'],
          ['+', '    expect(first.cached).toBe(false);'],
          ['+', '  });'],
          ['+', ''],
          ['+', '  it("invalidates key when lockfile hash changes", () => {'],
          ['+', '    const a = resolveCacheKey({ target: "win", nodeVersion: "v22", lockfileHash: "aaa" });'],
          ['+', '    const b = resolveCacheKey({ target: "win", nodeVersion: "v22", lockfileHash: "bbb" });'],
          ['+', '    expect(a).not.toBe(b);'],
          [' ', '  });'],
          [' ', '});'],
        ],
      }],
    },
  ];
  const escapeHtml = (value) => value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
  const fileStats = (file) => {
    let added = 0;
    let removed = 0;
    for (const hunk of file.hunks) {
      for (const [kind] of hunk.lines) {
        if (kind === '+') added += 1;
        else if (kind === '-') removed += 1;
      }
    }
    return { added, removed };
  };
  let page = 'Tasks';
  let phase = 'Running';
  let selectedTask = -1;
  let selectedFile = 0;
  let selectedCheck = -1;
  let reviewApproved = false;

  demo.innerHTML = `
    <div class="md-window">
      <header class="md-chrome"><span class="md-mark"><img src="assets/medusa.svg" alt=""> Medusa</span><span class="md-chrome-center">Local workspace</span><span class="md-preview">Interactive demo</span></header>
      <div class="md-layout">
        <aside class="md-sidebar">
          <button type="button" class="md-new" data-action="new"><span aria-hidden="true">＋</span> New task</button>
          <nav aria-label="Desktop demo navigation">${pages.map(name => `<button type="button" data-page="${name}">${icon(name)}<span>${name}</span></button>`).join('')}</nav>
          <div class="md-recent"><span class="md-label">Recent runs</span><button type="button" data-action="run"><i></i> Refactor settings</button></div>
          <div class="md-local"><i></i> Local workspace</div>
        </aside>
        <section class="md-content" aria-label="Desktop demo panel" tabindex="-1"></section>
      </div>
    </div>`;

  const content = demo.querySelector('.md-content');
  const tag = (label) => `<span class="md-tag ${label === 'Running' || label === 'Working' || label === 'Connected' || label === 'Ready to merge' || label === 'Approved (demo)' || label === '3/3 passed' ? 'md-green' : ''}">${label}</span>`;
  const agentCards = (showConnection = false) => providers.map(([glyph, name, role, status]) => `
    <div class="md-agent"><span class="md-avatar" aria-hidden="true">${glyph}</span><div><b>${name}</b><small>${role}</small></div>${tag(showConnection ? 'Connected' : phase === 'Paused' ? 'Paused' : status)}</div>`).join('');
  const run = () => `
    <div class="md-crumb">Tasks <span>/</span> Current run</div>
    <div class="md-title"><div><h3>Refactor the settings experience</h3><p>Unify preferences and simplify account management.</p></div>${tag(phase)}</div>
    <div class="md-meta"><span>◈ &nbsp; atlas-app</span><span>⑂ &nbsp; main</span><button type="button" class="md-control" data-action="pause">${phase === 'Paused' ? 'Resume' : 'Pause'}</button></div>
    <div class="md-progress"><span>Run progress</span><b>2 of 4 complete</b><progress max="4" value="2">2 of 4</progress></div>
    <div class="md-columns">
      <section aria-labelledby="md-checklist"><h4 id="md-checklist">Run checklist</h4><div class="md-card">${tasks.map(([title, agent, details], index) => {
        const taskStatus = ['Done', 'Done', phase === 'Paused' ? 'Paused' : 'In progress', 'Queued'][index];
        return `<div class="md-task"><button type="button" data-task="${index}" aria-expanded="${selectedTask === index}"><span class="md-task-icon ${index < 2 ? 'md-done' : ''}" aria-hidden="true">${['✓', '✓', '◐', '○'][index]}</span><span><b>${title}</b><small>${agent}</small></span><span class="md-task-status">${taskStatus}</span></button>${selectedTask === index ? `<p>${details}</p>` : ''}</div>`;
      }).join('')}</div></section>
      <section aria-labelledby="md-live"><h4 id="md-live">Agent activity</h4><div class="md-card">${agentCards()}</div><div class="md-observation"><i></i> ${phase === 'Paused' ? 'Run paused at a batch boundary.' : 'Waiting for settings UI changes.'}</div></section>
    </div>`;
  const renderDiffPane = (fileIndex) => {
    const file = reviewFiles[fileIndex] || reviewFiles[0];
    const { added, removed } = fileStats(file);
    const hunksHtml = file.hunks.map(hunk => {
      let oldLine = hunk.oldStart;
      let newLine = hunk.newStart;
      const linesHtml = hunk.lines.map(([kind, text]) => {
        const oldNum = kind === '+' ? '' : String(oldLine++);
        const newNum = kind === '-' ? '' : String(newLine++);
        const rowClass = kind === '+' ? 'md-line-add' : kind === '-' ? 'md-line-del' : 'md-line-ctx';
        return `<div class="md-diff-line ${rowClass}"><span class="md-ln md-ln-old" aria-hidden="true">${oldNum}</span><span class="md-ln md-ln-new" aria-hidden="true">${newNum}</span><span class="md-diff-sign">${kind}</span><code class="md-diff-code">${escapeHtml(text) || ' '}</code></div>`;
      }).join('');
      return `<div class="md-diff-hunk">${escapeHtml(hunk.header)}</div><div class="md-diff-lines">${linesHtml}</div>`;
    }).join('');
    return `
      <div class="md-diff-head">
        <code class="md-diff-path">${escapeHtml(file.path)}</code>
        <span class="md-diff-stats"><b class="md-add">+${added}</b><b class="md-del">-${removed}</b>${tag(file.status)}</span>
      </div>
      <p class="md-diff-summary">${escapeHtml(file.summary)}</p>
      <div class="md-diff-body">${hunksHtml}</div>`;
  };
  const renderReview = () => {
    const totals = reviewFiles.reduce((acc, file) => {
      const { added, removed } = fileStats(file);
      return { added: acc.added + added, removed: acc.removed + removed };
    }, { added: 0, removed: 0 });
    return `
      <div class="md-meta md-review-meta">
        <span>◈ &nbsp; Improve build cache</span>
        <span>⑂ &nbsp; feat/build-cache → main</span>
        <span class="md-diff-stats"><b class="md-add">+${totals.added}</b><b class="md-del">-${totals.removed}</b></span>
        <span class="md-review-badge">${tag(reviewApproved ? 'Approved (demo)' : 'Ready to merge')}</span>
        <button type="button" class="md-control" data-action="review" aria-pressed="${reviewApproved}">${reviewApproved ? 'Approved' : 'Approve merge'}</button>
      </div>
      <p class="md-feedback md-review-feedback" aria-live="polite">${reviewApproved ? 'Simulated approval recorded for feat/build-cache (no real repo modified).' : ''}</p>
      <section class="md-review-checks" aria-labelledby="md-checks-heading">
        <div class="md-section-head"><h4 id="md-checks-heading">Checks</h4>${tag('3/3 passed')}</div>
        <div class="md-card">${reviewChecks.map(([name, cmd, result, detail], index) => `
          <div class="md-check-row"><button type="button" data-check="${index}" aria-expanded="${selectedCheck === index}"><span class="md-task-icon md-done" aria-hidden="true">✓</span><span><b>${name}</b><small>${cmd}</small></span><span class="md-task-status">${result}</span></button>${selectedCheck === index ? `<p>${detail}</p>` : ''}</div>`).join('')}
        </div>
      </section>
      <div class="md-review-viewer">
        <aside class="md-card md-file-list" aria-label="Changed files">
          <div class="md-file-head">Changed files <span>${reviewFiles.length}</span></div>
          <div class="md-file-items">${reviewFiles.map((file, index) => {
            const { added, removed } = fileStats(file);
            return `<button type="button" class="md-file-btn" data-file="${index}" aria-pressed="${selectedFile === index}"><span class="md-file-name">${escapeHtml(file.path)}</span><span class="md-diff-stats"><b class="md-add">+${added}</b><b class="md-del">-${removed}</b></span></button>`;
          }).join('')}</div>
        </aside>
        <section class="md-card md-diff-pane" aria-label="Simulated diff viewer">${renderDiffPane(selectedFile)}</section>
      </div>`;
  };
  const panels = {
    'Team workspace': ['Share plans with your team.', '<div class="md-card md-pad"><b>Atlas team</b><p>2 completed plans · 1 awaiting owner review</p><button type="button" class="md-control" data-action="team">View pending plan</button><p class="md-feedback" aria-live="polite"></p></div>'],
    Agents: ['See current assignments across your coding agents.', () => `<div class="md-card">${agentCards()}</div>`],
    Accounts: ['Inspect native provider connections.', () => `<div class="md-card">${agentCards(true)}</div>`],
    Review: ['Inspect simulated changes and check results before merging.', renderReview],
    History: ['Browse completed runs and agent calls.', '<div class="md-card md-pad"><b>Improve build cache</b><p>Completed · 12 minutes · 8 calls</p><button type="button" class="md-control" data-page="Review">Open review</button></div>'],
    Intelligence: ['Performance measured from your local runs.', '<div class="md-card md-pad"><b>8 completed runs</b><p>92% task success · 34 native agent calls</p></div>'],
  };

  const anime = window.anime;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const canAnimate = () => Boolean(anime && typeof anime.animate === 'function' && !reducedMotion.matches);
  let progressAnim = null;
  let diffAnim = null;

  function animateNode(node, props) {
    if (!node || !canAnimate()) return null;
    return anime.animate(node, props);
  }

  function animateEntrance() {
    if (!canAnimate()) return;
    const stagger = typeof anime.stagger === 'function' ? anime.stagger : null;
    const blocks = content.querySelectorAll(':scope > .md-crumb, :scope > .md-title, :scope > .md-meta, :scope > .md-progress, :scope > .md-columns > section, :scope > .md-card, :scope > .md-review-checks, :scope > .md-review-viewer');
    if (blocks.length) {
      anime.animate(blocks, {
        opacity: [0, 1],
        y: [8, 0],
        duration: 280,
        ease: 'outCubic',
        delay: stagger ? stagger(35) : 0,
      });
    }
    const items = content.querySelectorAll('.md-task, .md-agent, .md-check-row, .md-file-btn');
    if (items.length) {
      anime.animate(items, {
        opacity: [0, 1],
        y: [6, 0],
        duration: 240,
        ease: 'outCubic',
        delay: stagger ? stagger(30, { start: 80 }) : 80,
      });
    }
    const bar = content.querySelector('progress');
    if (bar) {
      if (progressAnim && typeof progressAnim.pause === 'function') progressAnim.pause();
      const target = Number(bar.getAttribute('value')) || 0;
      progressAnim = anime.animate(bar, {
        value: [0, target],
        duration: 520,
        ease: 'outCubic',
      });
    }
  }

  function render({ animate = false } = {}) {
    demo.querySelectorAll('nav [data-page]').forEach(button => {
      if (button.dataset.page === page) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    if (page === 'Tasks') content.innerHTML = run();
    else if (page === 'New task') content.innerHTML = `<div class="md-crumb">Tasks <span>/</span> New task</div><div class="md-title"><div><h3>What can I help with?</h3><p>Describe the outcome you want from your coding agents.</p></div></div><form class="md-card md-pad"><label for="md-objective">Objective</label><textarea id="md-objective" placeholder="Ask Medusa" required maxlength="160"></textarea><button class="md-control">Preview objective</button><p class="md-feedback" aria-live="polite"></p></form>`;
    else {
      const [summary, panel] = panels[page];
      content.innerHTML = `<div class="md-crumb">Workspace <span>/</span> ${page}</div><div class="md-title"><div><h3>${page}</h3><p>${summary}</p></div></div>${typeof panel === 'function' ? panel() : panel}`;
    }
    if (animate) animateEntrance();
  }

  function toggleRow(rowSelector, attrName, list, detailIndex, selectedIndex) {
    const next = selectedIndex === detailIndex ? -1 : detailIndex;
    content.querySelectorAll(rowSelector).forEach((row, i) => {
      const btn = row.querySelector(`[${attrName}]`);
      const existing = row.querySelector('p');
      const expanded = next === i;
      if (btn) btn.setAttribute('aria-expanded', String(expanded));
      if (existing) existing.remove();
      if (expanded) {
        const detail = document.createElement('p');
        detail.textContent = list[i];
        row.appendChild(detail);
        animateNode(detail, { opacity: [0, 1], y: [-4, 0], duration: 180, ease: 'outCubic' });
      }
    });
    return next;
  }

  function updateReviewFile() {
    content.querySelectorAll('.md-file-btn').forEach(btn => {
      btn.setAttribute('aria-pressed', String(Number(btn.dataset.file) === selectedFile));
    });
    const pane = content.querySelector('.md-diff-pane');
    if (!pane) return;
    pane.innerHTML = renderDiffPane(selectedFile);
    const body = pane.querySelector('.md-diff-body');
    if (diffAnim && typeof diffAnim.pause === 'function') diffAnim.pause();
    diffAnim = animateNode(body, { opacity: [0.35, 1], y: [4, 0], duration: 180, ease: 'outCubic' });
  }

  demo.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const { action, page: nextPage, task, file, check } = button.dataset;
    if (nextPage || action === 'new' || action === 'run') {
      const targetPage = nextPage || (action === 'new' ? 'New task' : 'Tasks');
      if (targetPage === page && action !== 'new') {
        content.focus({ preventScroll: true });
        return;
      }
      page = targetPage;
      content.scrollTop = 0;
      render({ animate: true });
      if (action === 'new') content.querySelector('textarea')?.focus();
      else content.focus({ preventScroll: true });
    } else if (task !== undefined) {
      selectedTask = toggleRow('.md-task', 'data-task', tasks.map(item => item[2]), Number(task), selectedTask);
    } else if (check !== undefined) {
      selectedCheck = toggleRow('.md-check-row', 'data-check', reviewChecks.map(item => item[3]), Number(check), selectedCheck);
    } else if (file !== undefined) {
      const index = Number(file);
      if (Number.isNaN(index) || index === selectedFile || !reviewFiles[index]) return;
      selectedFile = index;
      updateReviewFile();
      content.querySelector(`[data-file="${selectedFile}"]`)?.focus({ preventScroll: true });
    } else if (action === 'pause') {
      const scroll = content.scrollTop;
      phase = phase === 'Paused' ? 'Running' : 'Paused';
      render({ animate: false });
      content.scrollTop = scroll;
      content.querySelector('[data-action="pause"]')?.focus({ preventScroll: true });
    } else if (action === 'review') {
      reviewApproved = !reviewApproved;
      button.setAttribute('aria-pressed', String(reviewApproved));
      button.textContent = reviewApproved ? 'Approved' : 'Approve merge';
      const badge = content.querySelector('.md-review-badge');
      if (badge) badge.innerHTML = tag(reviewApproved ? 'Approved (demo)' : 'Ready to merge');
      const feedback = content.querySelector('.md-feedback');
      if (feedback) {
        feedback.textContent = reviewApproved
          ? 'Simulated approval recorded for feat/build-cache (no real repo modified).'
          : 'Approval cleared — ready for further diff inspection.';
        animateNode(feedback, { opacity: [0, 1], y: [4, 0], duration: 200, ease: 'outCubic' });
      }
    } else if (action === 'team') {
      const feedback = content.querySelector('.md-feedback');
      if (feedback) {
        feedback.textContent = 'Standardize release configuration · Waiting for owner approval.';
        animateNode(feedback, { opacity: [0, 1], y: [4, 0], duration: 200, ease: 'outCubic' });
      }
    }
  });

  demo.addEventListener('submit', event => {
    event.preventDefault();
    const textarea = content.querySelector('textarea');
    const feedback = content.querySelector('.md-feedback');
    if (!textarea || !feedback) return;
    const objective = textarea.value.trim();
    feedback.textContent = objective ? `Draft objective: ${objective}` : 'Enter an objective.';
    animateNode(feedback, { opacity: [0, 1], y: [4, 0], duration: 200, ease: 'outCubic' });
  });

  render({ animate: true });
})();
