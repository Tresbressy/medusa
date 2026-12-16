(() => {
  const phone = document.querySelector('#phone');
  if (!phone) return;

  const paths = {
    menu: '<path d="M5 8h14M5 12h10M5 16h14"/>',
    chat: '<path d="M20 11.5a8 8 0 0 1-8 8 8 8 0 0 1-3.5-.8L4 20l1.3-4.5A8 8 0 1 1 20 11.5Z"/>',
    tasks: '<rect x="5" y="4" width="14" height="16" rx="2"/><path d="m8 10 1 1 2-2m2 1h3m-8 5h8"/>',
    outputs: '<path d="m4 8 8-4 8 4-8 4-8-4Zm0 0v8l8 4 8-4V8m-8 4v8"/>',
    desktop: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8m-4-4v4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    mic: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v3"/>',
    send: '<path d="M12 19V5m-5 5 5-5 5 5"/>',
    arrow: '<path d="m9 6 6 6-6 6"/>',
    back: '<path d="m14 6-6 6 6 6"/>',
    check: '<path d="m6 12 4 4 8-8"/>',
    pause: '<path d="M9 6v12M15 6v12"/>',
    play: '<path d="m8 6 10 6-10 6V6Z"/>',
    wifi: '<path d="M3 9a14 14 0 0 1 18 0m-15 4a9 9 0 0 1 12 0m-9 4a4 4 0 0 1 6 0m-3 3h.01"/>',
    battery: '<rect x="2" y="6" width="18" height="12" rx="3"/><path d="M23 10v4"/><rect x="5" y="9" width="12" height="6" rx="1" fill="currentColor" stroke="none"/>',
  };
  const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
  const tabs = ['Chat', 'Tasks', 'Outputs', 'Desktop'];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const buildSteps = () => [
    { title: 'Inspect repository state', agent: 'Claude', detail: 'Mapped active files, dependencies, and clean base branch.', artifact: 'git status · clean' },
    { title: 'Draft implementation plan', agent: 'Claude', detail: 'Outlined minimal file edits and acceptance checks for the goal.', artifact: 'plan · 5 steps' },
    { title: 'Apply workspace changes', agent: 'Claude', detail: 'Updated components and wired state updates in an isolated worktree.', artifact: 'worktree/medusa-run' },
    { title: 'Review diff and edge cases', agent: 'Claude', detail: 'Checked accessibility states, layout bounds, and error handling.', artifact: '3 files reviewed' },
    { title: 'Run verification checks', agent: 'Claude', detail: 'Executed local test suite and prepared branch summary for review.', artifact: 'checks · passed' },
  ];
  const runs = [
    {
      title: 'Build the dashboard',
      agent: 'Claude',
      status: 'In progress',
      tone: 'running',
      completed: 3,
      subStep: 0,
      progress: 60,
      detail: '3 of 5 steps done',
      expandedStep: 3,
      manualExpand: false,
      simulating: false,
      steps: [
        { title: 'Inspect workspace layout', agent: 'Claude', detail: 'Mapped existing routes, theme tokens, and data hooks across the shell.', artifact: 'src/app/layout.tsx' },
        { title: 'Define metrics schema', agent: 'Claude', detail: 'Added typed summary cards, time-window filters, and empty states.', artifact: 'src/types/metrics.ts' },
        { title: 'Build overview widgets', agent: 'Claude', detail: 'Implemented responsive KPI tiles and recent activity list components.', artifact: 'src/components/Overview.tsx' },
        { title: 'Wire live chart updates', agent: 'Claude', detail: 'Connecting series updates to local run events and keyboard tooltips.', artifact: 'src/components/RunChart.tsx' },
        { title: 'Verify build and checks', agent: 'Claude', detail: 'Run typecheck, unit tests, and production bundle verification.', artifact: 'npm test' },
      ],
    },
    {
      title: 'Polish the onboarding flow',
      agent: 'Codex',
      status: 'Ready to merge',
      tone: 'ready',
      completed: 4,
      subStep: 0,
      progress: 100,
      detail: '4 of 4 steps done',
      expandedStep: -1,
      manualExpand: false,
      simulating: false,
      steps: [
        { title: 'Audit setup friction', agent: 'Codex', detail: 'Reviewed pairing copy and trimmed two redundant confirmation prompts.', artifact: 'src/onboarding/steps.ts' },
        { title: 'Refine QR pairing card', agent: 'Codex', detail: 'Improved contrast and fallback instructions for manual code entry.', artifact: 'src/onboarding/PairCard.tsx' },
        { title: 'Add keyboard navigation', agent: 'Codex', detail: 'Verified focus order, Escape handling, and step announcements.', artifact: 'src/onboarding/Dialog.tsx' },
        { title: 'Run integration suite', agent: 'Codex', detail: 'All 14 onboarding and pairing assertions passed on clean checkout.', artifact: '14 passed · 0 failed' },
      ],
    },
    {
      title: 'Review accessibility',
      agent: 'Claude',
      status: 'Completed',
      tone: 'done',
      completed: 3,
      subStep: 0,
      progress: 100,
      detail: '3 of 3 steps done',
      expandedStep: -1,
      manualExpand: false,
      simulating: false,
      steps: [
        { title: 'Check landmark order', agent: 'Claude', detail: 'Confirmed single main landmark, sequential headings, and skip link.', artifact: 'index.html' },
        { title: 'Verify contrast & focus', agent: 'Claude', detail: 'Validated AA contrast on muted labels and 2px focus outlines.', artifact: 'site.css · phone.css' },
        { title: 'Test reduced motion', agent: 'Claude', detail: 'Confirmed transitions and scripted animations respect user preference.', artifact: 'motion.js' },
      ],
    },
  ];
  let current = 'Chat';
  let selected = null;
  let menu = false;
  let simTimer = null;

  phone.innerHTML = `
    <div class="mp-shell">
      <div class="mp-screen">
        <div class="mp-system"><span>9:41</span><span class="mp-island"></span><span class="mp-signals">${icon('wifi')}${icon('battery')}</span></div>
        <header class="mp-header">
          <button class="mp-round mp-menu" type="button" aria-label="Open menu">${icon('menu')}</button>
          <div class="mp-project"><strong>Medusa</strong><span><i></i> Desktop connected</span></div>
          <button class="mp-round mp-new" type="button" aria-label="New run">${icon('plus')}</button>
        </header>
        <div class="mp-content"></div>
        <form class="mp-composer">
          <button type="button" aria-label="Suggest a goal" class="mp-suggest">${icon('plus')}</button>
          <input aria-label="Run goal" maxlength="80" placeholder="Ask Medusa to build something">
          <button type="submit" aria-label="Start demo run" class="mp-send">${icon('send')}</button>
        </form>
        <nav class="mp-nav" aria-label="Phone preview">
          ${tabs.map(tab => `<button type="button" data-tab="${tab}">${icon(tab.toLowerCase())}<span>${tab}</span></button>`).join('')}
        </nav>
        <div class="mp-home-bar"></div>
      </div>
    </div>`;

  const content = phone.querySelector('.mp-content');
  const form = phone.querySelector('form');
  const input = form.querySelector('input');
  const menuButton = phone.querySelector('.mp-menu');

  function stepState(run, index) {
    const isDone = index < run.completed;
    const isCurrent = index === run.completed && (run.tone === 'running' || run.tone === 'paused');
    const tone = isDone ? 'done' : isCurrent ? (run.tone === 'paused' ? 'paused' : 'running') : 'queued';
    const label = isDone ? 'Done' : isCurrent ? (run.tone === 'paused' ? 'Paused' : 'In progress') : 'Queued';
    return { tone, label };
  }

  function stepIcon(tone) {
    if (tone === 'done') return icon('check');
    if (tone === 'paused') return icon('pause');
    if (tone === 'running') return '<span class="mp-step-dot" aria-hidden="true"></span>';
    return '<span class="mp-step-ring" aria-hidden="true"></span>';
  }

  function renderStep(run, step, index) {
    const { tone, label } = stepState(run, index);
    const expanded = run.expandedStep === index;
    return `<div class="mp-step mp-step-${tone}" data-step-index="${index}">
      <button type="button" class="mp-step-btn" data-step="${index}" aria-expanded="${expanded}" aria-controls="mp-step-panel-${index}">
        <span class="mp-step-icon">${stepIcon(tone)}</span>
        <span class="mp-step-main">
          <span class="mp-step-title">${step.title}</span>
          <span class="mp-step-sub">${step.agent} · ${label}</span>
        </span>
        <span class="mp-step-chevron" aria-hidden="true">${icon('arrow')}</span>
      </button>
      <div class="mp-step-detail" id="mp-step-panel-${index}"${expanded ? '' : ' hidden'}>
        <p class="mp-step-summary">${step.detail}</p>
        ${step.artifact ? `<code class="mp-step-artifact">${step.artifact}</code>` : ''}
      </div>
    </div>`;
  }

  function cards(items) {
    return items.map(run => `<button type="button" class="mp-run" data-run="${runs.indexOf(run)}">
      <span class="mp-run-icon mp-${run.tone}">${icon(run.tone === 'done' ? 'check' : run.tone === 'paused' ? 'pause' : 'tasks')}</span>
      <span class="mp-run-text"><strong class="mp-run-title"></strong><small>${run.agent} <span>·</span> ${run.detail}</small></span>
      <span class="mp-run-state mp-${run.tone}"><i></i>${run.status}</span>${icon('arrow')}
    </button>`).join('');
  }

  function announce(message) {
    const region = content.querySelector('.mp-sr-only');
    if (!region) return;
    region.textContent = '';
    requestAnimationFrame(() => {
      if (region.isConnected) region.textContent = message;
    });
  }

  function syncChecklistDOM(run) {
    content.querySelectorAll('.mp-step').forEach((row, index) => {
      const { tone, label } = stepState(run, index);
      const step = run.steps[index];
      const expanded = run.expandedStep === index;
      row.className = `mp-step mp-step-${tone}`;
      const iconEl = row.querySelector('.mp-step-icon');
      const subEl = row.querySelector('.mp-step-sub');
      const btn = row.querySelector('.mp-step-btn');
      const panel = row.querySelector('.mp-step-detail');
      if (iconEl) iconEl.innerHTML = stepIcon(tone);
      if (subEl) subEl.textContent = `${step.agent} · ${label}`;
      if (btn) btn.setAttribute('aria-expanded', String(expanded));
      if (panel) panel.hidden = !expanded;
    });
  }

  function updateDetailControls(run) {
    const page = content.querySelector('.mp-page');
    if (!page) return;
    page.dataset.tone = run.tone;
    const badge = page.querySelector('.mp-detail-bar .mp-run-state');
    if (badge) {
      badge.className = `mp-run-state mp-${run.tone}`;
      const label = badge.querySelector('.mp-state-label');
      if (label) label.textContent = run.status;
    }
    const control = page.querySelector('[data-action="toggle-run"]');
    if (control) {
      if (run.tone === 'running' || run.tone === 'paused') {
        const paused = run.tone === 'paused';
        control.setAttribute('aria-label', paused ? 'Resume run' : 'Pause run');
        control.innerHTML = `${icon(paused ? 'play' : 'pause')}<span>${paused ? 'Resume' : 'Pause'}</span>`;
      } else {
        const hadFocus = document.activeElement === control;
        control.remove();
        if (hadFocus) menuButton.focus({ preventScroll: true });
      }
    }
  }

  function updateRunUI(run, { stepChanged = false } = {}) {
    if (selected === run && !menu) {
      const bar = content.querySelector('progress');
      const pct = content.querySelector('.mp-progress-pct');
      if (bar) {
        bar.value = run.progress;
        bar.setAttribute('aria-valuetext', `${run.progress}% · ${run.detail}`);
      }
      if (pct) pct.textContent = `${run.progress}%`;
      if (stepChanged) {
        const count = content.querySelector('.mp-detail-count');
        if (count) count.textContent = run.detail;
        updateDetailControls(run);
        syncChecklistDOM(run);
        if (run.tone === 'ready') announce(`${run.title} is ready to merge.`);
      }
      return;
    }
    if (!selected && !menu) {
      if (current === 'Outputs' && run.tone === 'ready' && stepChanged) {
        const scroll = content.scrollTop;
        render({ animate: false });
        content.scrollTop = scroll;
        return;
      }
      const card = content.querySelector(`[data-run="${runs.indexOf(run)}"]`);
      if (!card) return;
      const small = card.querySelector('.mp-run-text small');
      const state = card.querySelector('.mp-run-state');
      const runIcon = card.querySelector('.mp-run-icon');
      if (small) small.innerHTML = `${run.agent} <span>·</span> ${run.detail}`;
      if (state) {
        state.className = `mp-run-state mp-${run.tone}`;
        state.innerHTML = `<i></i>${run.status}`;
      }
      if (runIcon) {
        runIcon.className = `mp-run-icon mp-${run.tone}`;
        runIcon.innerHTML = icon(run.tone === 'done' ? 'check' : run.tone === 'paused' ? 'pause' : 'tasks');
      }
    }
  }

  function tickSimulation() {
    for (const run of runs) {
      if (run.tone !== 'running' || !run.simulating) continue;
      const total = run.steps.length;
      if (run.completed >= total) {
        run.simulating = false;
        continue;
      }
      run.subStep = (run.subStep || 0) + 1;
      if (run.subStep >= 3) {
        run.subStep = 0;
        run.completed += 1;
        run.detail = `${run.completed} of ${total} steps done`;
        if (run.completed >= total) {
          run.progress = 100;
          run.tone = 'ready';
          run.status = 'Ready to merge';
          run.simulating = false;
        } else {
          run.progress = Math.round((run.completed / total) * 100);
          if (!run.manualExpand) run.expandedStep = run.completed;
        }
        updateRunUI(run, { stepChanged: true });
      } else {
        run.progress = Math.min(99, Math.round(((run.completed + run.subStep / 3) / total) * 100));
        updateRunUI(run, { stepChanged: false });
      }
    }
    syncTimer();
  }

  function syncTimer() {
    const active = runs.some(run => run.tone === 'running' && run.simulating);
    if (active && !simTimer) simTimer = setInterval(tickSimulation, 1100);
    else if (!active && simTimer) {
      clearInterval(simTimer);
      simTimer = null;
    }
  }

  function toggleRun(run) {
    if (run.tone !== 'running' && run.tone !== 'paused') return;
    if (run.tone === 'running') {
      run.tone = 'paused';
      run.status = 'Paused';
      run.simulating = false;
      announce(`Run paused. ${run.detail}.`);
    } else {
      run.tone = 'running';
      run.status = 'In progress';
      run.simulating = true;
      announce('Run resumed.');
    }
    updateDetailControls(run);
    syncChecklistDOM(run);
    syncTimer();
  }

  function toggleStep(run, index) {
    run.manualExpand = true;
    run.expandedStep = run.expandedStep === index ? -1 : index;
    content.querySelectorAll('.mp-step').forEach((row, i) => {
      const expanded = run.expandedStep === i;
      const btn = row.querySelector('.mp-step-btn');
      const panel = row.querySelector('.mp-step-detail');
      if (btn) btn.setAttribute('aria-expanded', String(expanded));
      if (panel) {
        const wasHidden = panel.hidden;
        panel.hidden = !expanded;
        if (expanded && wasHidden && window.anime && !reducedMotion.matches) {
          window.anime.animate(panel, { opacity: [0, 1], y: [-4, 0], duration: 180, ease: 'outCubic' });
        }
      }
    });
  }

  function render({ animate = true } = {}) {
    menuButton.innerHTML = icon(selected || menu ? 'back' : 'menu');
    menuButton.setAttribute('aria-label', selected || menu ? 'Back' : 'Open menu');
    form.hidden = current !== 'Chat' || Boolean(selected) || menu;
    phone.querySelectorAll('[data-tab]').forEach(button => {
      if (button.dataset.tab === current) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    if (menu) {
      content.innerHTML = `<div class="mp-page"><h2>Medusa</h2><div class="mp-list">${tabs.map(tab => `<button class="mp-link" type="button" data-tab="${tab}">${icon(tab.toLowerCase())}${tab}${icon('arrow')}</button>`).join('')}</div></div>`;
    } else if (selected) {
      const controllable = selected.tone === 'running' || selected.tone === 'paused';
      const paused = selected.tone === 'paused';
      content.innerHTML = `<div class="mp-page" data-tone="${selected.tone}">
        <div class="mp-detail-bar">
          <span class="mp-run-state mp-${selected.tone}"><i></i><span class="mp-state-label">${selected.status}</span></span>
          ${controllable ? `<button type="button" class="mp-control-btn" data-action="toggle-run" aria-label="${paused ? 'Resume run' : 'Pause run'}">${icon(paused ? 'play' : 'pause')}<span>${paused ? 'Resume' : 'Pause'}</span></button>` : ''}
        </div>
        <h2 class="mp-detail-title" tabindex="-1"></h2>
        <p class="mp-detail-meta"><span>${selected.agent}</span><span aria-hidden="true">·</span><span class="mp-detail-count">${selected.detail}</span></p>
        <div class="mp-progress-wrap">
          <div class="mp-progress-head"><span>Progress</span><strong class="mp-progress-pct">${selected.progress}%</strong></div>
          <progress value="${selected.progress}" max="100" aria-label="Run progress" aria-valuetext="${selected.progress}% · ${selected.detail}"></progress>
        </div>
        <h3 class="mp-list-heading">Run checklist</h3>
        <div class="mp-checklist">${selected.steps.map((step, index) => renderStep(selected, step, index)).join('')}</div>
        <p class="mp-sr-only" aria-live="polite" aria-atomic="true"></p>
      </div>`;
      content.querySelector('.mp-detail-title').textContent = selected.title;
      if (selected.tone === 'running') {
        selected.simulating = true;
        syncTimer();
      }
    } else if (current === 'Chat') {
      content.innerHTML = `<div class="mp-home">
        <div class="mp-brand"><img src="./assets/mark.svg" alt=""></div>
        <h2>Good evening</h2><p>What should your agents build?</p>
      </div><div class="mp-list-heading">Recent runs</div><div class="mp-list">${cards(runs.slice(0, 3))}</div>`;
    } else if (current === 'Desktop') {
      content.innerHTML = `<div class="mp-page"><h2>Desktop</h2><p class="mp-connected"><i></i> Connected on your local network</p><div class="mp-list-heading">Agents</div><div class="mp-list">
        ${[['Claude', 42, 71], ['Codex', 26, 53]].map(([agent, session, week]) => `<div class="mp-agent"><strong>${agent}</strong><div><label>5-hour<progress value="${session}" max="100"></progress></label><label>Weekly<progress value="${week}" max="100"></progress></label></div></div>`).join('')}
      </div></div>`;
    } else {
      content.innerHTML = `<div class="mp-page"><h2>${current}</h2><div class="mp-list-heading">${current === 'Tasks' ? 'All runs' : 'Made here'}</div><div class="mp-list">${cards(current === 'Tasks' ? runs : runs.filter(run => run.progress === 100))}</div></div>`;
    }
    content.querySelectorAll('[data-run]').forEach(button => {
      button.querySelector('.mp-run-title').textContent = runs[Number(button.dataset.run)].title;
    });
    content.scrollTop = 0;
    if (animate && window.anime && !reducedMotion.matches) {
      const { animate: runAnime, stagger } = window.anime;
      runAnime(content.firstElementChild, {
        opacity: [0.3, 1], y: [12, 0], duration: 340, ease: 'outQuart'
      });
      const rows = content.querySelectorAll('.mp-list > *, .mp-checklist > .mp-step');
      if (rows.length) {
        runAnime(rows, {
          opacity: [0.4, 1], y: [9, 0], delay: stagger(32, { limit: 6 }),
          duration: 300, ease: 'outCubic'
        });
      }
      const progress = content.querySelector('progress');
      if (progress) {
        progress.style.transformOrigin = 'left';
        runAnime(progress, { scaleX: [0, 1], duration: 480, ease: 'outQuart' });
      }
    }
  }

  phone.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.tab) {
      current = button.dataset.tab;
      selected = null;
      menu = false;
    } else if (button.dataset.run !== undefined) {
      selected = runs[Number(button.dataset.run)];
    } else if (button.dataset.action === 'toggle-run' && selected) {
      toggleRun(selected);
      return;
    } else if (button.dataset.step !== undefined && selected) {
      toggleStep(selected, Number(button.dataset.step));
      return;
    } else if (button === menuButton) {
      if (selected) selected = null;
      else menu = !menu;
    } else if (button.classList.contains('mp-new') || button.classList.contains('mp-suggest')) {
      current = 'Chat';
      selected = null;
      menu = false;
      render();
      if (button.classList.contains('mp-suggest')) input.value = 'Improve the dashboard';
      input.focus();
      return;
    } else {
      return;
    }
    render();
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    const title = input.value.trim();
    if (!title) return;
    selected = {
      title,
      agent: 'Claude',
      status: 'In progress',
      tone: 'running',
      completed: 0,
      subStep: 0,
      progress: 0,
      detail: '0 of 5 steps done',
      expandedStep: 0,
      manualExpand: false,
      simulating: true,
      steps: buildSteps(),
    };
    runs.unshift(selected);
    input.value = '';
    render();
    menuButton.focus();
  });

  render();
})();
