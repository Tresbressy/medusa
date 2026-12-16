(() => {
  const TOTAL_MS = 10000;
  const STEPS = [
    {
      title: 'Inspect git worktree',
      phoneTitle: 'Inspecting worktree',
      agent: 'Codex',
      start: 0,
      end: 24,
      logs: [
        { at: 0, tag: '[pc]', tone: 'info', text: 'Attached worktree feat/heartbeat' },
        { at: 12, tag: '[codex]', tone: 'info', text: 'Verified clean branch & 4 target files' },
      ],
    },
    {
      title: 'Wire LAN heartbeat',
      phoneTitle: 'Wiring heartbeat',
      agent: 'Claude Code',
      start: 24,
      end: 58,
      logs: [
        { at: 24, tag: '[claude]', tone: 'info', text: 'Updating src/remote/heartbeat.ts' },
        { at: 42, tag: '[claude]', tone: 'info', text: 'Added token check & state stream' },
      ],
    },
    {
      title: 'Run integration checks',
      phoneTitle: 'Running checks',
      agent: 'Codex',
      start: 58,
      end: 86,
      logs: [
        { at: 58, tag: '[codex]', tone: 'info', text: 'Executing remote sync test suite' },
        { at: 74, tag: '[codex]', tone: 'ok', text: '14/14 remote sync checks passing' },
      ],
    },
    {
      title: 'Stage branch for review',
      phoneTitle: 'Preparing review',
      agent: 'Medusa',
      start: 86,
      end: 100,
      logs: [
        { at: 86, tag: '[medusa]', tone: 'info', text: 'Packaging diff & check summary' },
        { at: 100, tag: '[ok]', tone: 'ok', text: 'Run finished · ready to review & merge' },
      ],
    },
  ];

  const ICONS = {
    play: '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2.8v10.4L13 8 4 2.8z"/></svg>',
    pause: '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3.5 2.5h3v11h-3zm6 0h3v11h-3z"/></svg>',
    reset: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8a5 5 0 1 0 1.4-3.5L3 6"/><path d="M3 2.5V6h3.5"/></svg>',
    wifi: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 9a14 14 0 0 1 18 0m-15 4a9 9 0 0 1 12 0m-9 4a4 4 0 0 1 6 0m-3 3h.01"/></svg>',
    battery: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-linejoin="round" aria-hidden="true"><rect x="2" y="6" width="18" height="12" rx="3"/><path d="M23 10v4"/><rect x="5" y="9" width="12" height="6" rx="1" fill="currentColor" stroke="none"/></svg>',
    mark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 17V7l7 6 7-6v10"/></svg>',
  };

  function mount(host) {
    if (!host || host.dataset.mrReady) return;
    host.dataset.mrReady = '1';
    host.dataset.state = 'idle';

    host.innerHTML = `
      <div class="mr-head">
        <p class="mr-eyebrow"><span class="mr-dot" aria-hidden="true"></span> Live Remote Control</p>
        <h2 class="mr-heading" id="mr-title">Steer desktop runs from your phone.</h2>
        <p class="mr-lead">Start, pause, resume, or reset a simulated Windows agent run from the Android remote and watch both screens stay in sync.</p>
      </div>
      <div class="mr-stage" role="region" aria-labelledby="mr-title">
        <div class="mr-desktop" aria-label="Windows desktop task panel">
          <div class="mr-win-bar">
            <div class="mr-win-left">
              <span class="mr-win-dots" aria-hidden="true"><i></i><i></i><i></i></span>
              <span class="mr-win-title">Medusa PC</span>
              <span class="mr-win-repo">atlas-app · feat/heartbeat</span>
            </div>
            <span class="mr-badge" data-mr-badge><i></i><span>Idle</span></span>
          </div>
          <div class="mr-desktop-body">
            <div class="mr-run-top">
              <div>
                <p class="mr-run-label">Active desktop run</p>
                <h3 class="mr-run-name">Add LAN remote heartbeat</h3>
              </div>
              <div class="mr-run-stats">
                <span class="mr-pct" data-mr-pct>0%</span>
                <span class="mr-step-count" data-mr-count>0 / ${STEPS.length} tasks</span>
              </div>
            </div>
            <div class="mr-progress-track" role="progressbar" aria-label="Desktop run progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" data-mr-bar>
              <div class="mr-progress-fill" data-mr-fill></div>
            </div>
            <div class="mr-tasks" data-mr-tasks>
              ${STEPS.map((step, i) => `
                <div class="mr-task" data-step="${i}" data-status="queued">
                  <span class="mr-task-glyph" aria-hidden="true">○</span>
                  <div class="mr-task-main">
                    <span class="mr-task-title">${step.title}</span>
                    <span class="mr-task-agent">${step.agent}</span>
                  </div>
                  <span class="mr-task-state">Queued</span>
                </div>`).join('')}
            </div>
          </div>
          <div class="mr-term" aria-label="Desktop task log">
            <div class="mr-term-cmd"><span>$</span> medusa run --remote --worktree feat/heartbeat<span class="mr-cursor" aria-hidden="true"></span></div>
            <div class="mr-term-lines" data-mr-logs></div>
          </div>
        </div>

        <div class="mr-bridge" aria-hidden="true">
          <svg class="mr-link-svg mr-link-svg--h" viewBox="0 0 140 44">
            <line class="mr-link-base" x1="8" y1="22" x2="132" y2="22"/>
            <line class="mr-link-flow" x1="8" y1="22" x2="132" y2="22"/>
            <circle class="mr-link-packet" cx="8" cy="22" r="3"/>
            <circle class="mr-link-node" cx="8" cy="22" r="4"/>
            <circle class="mr-link-node" cx="132" cy="22" r="4"/>
          </svg>
          <svg class="mr-link-svg mr-link-svg--v" viewBox="0 0 64 64">
            <line class="mr-link-base" x1="32" y1="8" x2="32" y2="56"/>
            <line class="mr-link-flow" x1="32" y1="8" x2="32" y2="56"/>
            <circle class="mr-link-packet" cx="32" cy="8" r="3"/>
            <circle class="mr-link-node" cx="32" cy="8" r="4"/>
            <circle class="mr-link-node" cx="32" cy="56" r="4"/>
          </svg>
          <span class="mr-bridge-pill" data-mr-link-label>LAN ready</span>
        </div>

        <div class="mr-phone" aria-label="Phone remote controls">
          <div class="mr-phone-screen">
            <div class="mr-phone-sys" aria-hidden="true">
              <span>9:41</span>
              <span class="mr-phone-island"></span>
              <span class="mr-phone-icons">${ICONS.wifi}${ICONS.battery}</span>
            </div>
            <div class="mr-phone-top">
              <span class="mr-phone-brand">
                <span class="mr-phone-mark">${ICONS.mark}</span>
                <span>Remote</span>
              </span>
              <span class="mr-phone-conn"><i></i><span data-mr-conn>Connected</span></span>
            </div>
            <div class="mr-remote-card">
              <div class="mr-remote-meta">
                <span class="mr-remote-status" data-mr-phone-status>Ready on PC</span>
                <span class="mr-remote-pct" data-mr-phone-pct>0%</span>
              </div>
              <div class="mr-remote-title" data-mr-phone-title>Ready to start</div>
              <div class="mr-remote-sub" data-mr-phone-sub>Tap Play to start the desktop run.</div>
              <div class="mr-segments" aria-hidden="true">
                ${STEPS.map((_, i) => `<div class="mr-seg"><div class="mr-seg-fill" data-mr-seg="${i}"></div></div>`).join('')}
              </div>
              <div class="mr-controls">
                <button type="button" class="mr-btn mr-btn-primary" data-mr-action="toggle">${ICONS.play}<span>Play</span></button>
                <button type="button" class="mr-btn mr-btn-reset" data-mr-action="reset" disabled>${ICONS.reset}<span>Reset</span></button>
              </div>
            </div>
            <p class="mr-phone-echo" data-mr-echo aria-live="polite">PC standby · 192.168.1.24</p>
            <div class="mr-home-bar" aria-hidden="true"></div>
          </div>
        </div>
      </div>`;

    const badgeText = host.querySelector('[data-mr-badge] span');
    const pctEl = host.querySelector('[data-mr-pct]');
    const countEl = host.querySelector('[data-mr-count]');
    const barEl = host.querySelector('[data-mr-bar]');
    const fillEl = host.querySelector('[data-mr-fill]');
    const taskEls = [...host.querySelectorAll('.mr-task')];
    const logsEl = host.querySelector('[data-mr-logs]');
    const linkLabel = host.querySelector('[data-mr-link-label]');
    const connEl = host.querySelector('[data-mr-conn]');
    const phoneStatus = host.querySelector('[data-mr-phone-status]');
    const phonePct = host.querySelector('[data-mr-phone-pct]');
    const phoneTitle = host.querySelector('[data-mr-phone-title]');
    const phoneSub = host.querySelector('[data-mr-phone-sub]');
    const segFills = [...host.querySelectorAll('[data-mr-seg]')];
    const toggleBtn = host.querySelector('[data-mr-action="toggle"]');
    const resetBtn = host.querySelector('[data-mr-action="reset"]');
    const echoEl = host.querySelector('[data-mr-echo]');

    let state = 'idle'; // 'idle' | 'running' | 'paused' | 'finished'
    let elapsedMs = 0;
    let rafId = 0;
    let lastTick = 0;
    let firedMarks = new Set();
    let logEntries = [];

    function pushLog(tag, tone, text) {
      logEntries.push({ tag, tone, text });
      if (logEntries.length > 4) logEntries = logEntries.slice(-4);
      logsEl.replaceChildren();
      for (const entry of logEntries) {
        const line = document.createElement('div');
        line.className = 'mr-term-line';
        line.dataset.tone = entry.tone;
        const b = document.createElement('b');
        b.textContent = entry.tag;
        line.append(b, ` ${entry.text}`);
        logsEl.appendChild(line);
      }
    }

    function resetLogs() {
      firedMarks = new Set();
      logEntries = [];
      pushLog('[pc]', 'info', 'Listening on LAN · waiting for Play command');
    }

    function computeProgress() {
      return Math.min(100, Math.max(0, (elapsedMs / TOTAL_MS) * 100));
    }

    function activeStepIndex(pct) {
      if (pct >= 100) return STEPS.length - 1;
      return Math.max(0, STEPS.findIndex(s => pct >= s.start && pct < s.end));
    }

    function emitStepLogs(pct) {
      for (const [stepIdx, step] of STEPS.entries()) {
        for (const [logIdx, item] of step.logs.entries()) {
          const key = `${stepIdx}:${logIdx}`;
          if (!firedMarks.has(key) && pct >= item.at) {
            firedMarks.add(key);
            pushLog(item.tag, item.tone, item.text);
          }
        }
      }
    }

    function render(echoMessage) {
      const pct = computeProgress();
      const rounded = Math.round(pct);
      const stepIdx = activeStepIndex(pct);
      const completedCount = state === 'finished'
        ? STEPS.length
        : STEPS.filter(s => pct >= s.end).length;

      host.dataset.state = state;
      pctEl.textContent = `${rounded}%`;
      phonePct.textContent = `${rounded}%`;
      countEl.textContent = `${completedCount} / ${STEPS.length} tasks`;
      fillEl.style.width = `${pct.toFixed(2)}%`;
      barEl.setAttribute('aria-valuenow', String(rounded));
      barEl.setAttribute('aria-valuetext', `${rounded}% · ${completedCount} of ${STEPS.length} tasks complete`);

      // Update task list and phone segments together
      taskEls.forEach((row, i) => {
        const step = STEPS[i];
        const glyph = row.querySelector('.mr-task-glyph');
        const label = row.querySelector('.mr-task-state');
        let status = 'queued';
        let segPct = 0;

        if (state === 'finished' || pct >= step.end) {
          status = 'done';
          segPct = 100;
          glyph.textContent = '✓';
          label.textContent = 'Done';
        } else if (state !== 'idle' && i === stepIdx) {
          status = state === 'paused' ? 'paused' : 'active';
          segPct = ((pct - step.start) / (step.end - step.start)) * 100;
          glyph.textContent = state === 'paused' ? '❚❚' : '◐';
          label.textContent = state === 'paused' ? 'Paused' : 'Running';
        } else {
          glyph.textContent = '○';
          label.textContent = 'Queued';
        }

        row.dataset.status = status;
        segFills[i].style.width = `${Math.max(0, Math.min(100, segPct)).toFixed(1)}%`;
      });

      const currentStep = STEPS[stepIdx];
      if (state === 'idle') {
        badgeText.textContent = 'Idle';
        linkLabel.textContent = 'LAN ready';
        connEl.textContent = 'Connected';
        phoneStatus.textContent = 'Ready on PC';
        phoneTitle.textContent = 'Ready to start';
        phoneSub.textContent = 'Tap Play to start the desktop run.';
        toggleBtn.innerHTML = `${ICONS.play}<span>Play</span>`;
        toggleBtn.setAttribute('aria-label', 'Play simulated remote run');
        resetBtn.disabled = true;
      } else if (state === 'running') {
        badgeText.textContent = 'Running';
        linkLabel.textContent = 'Live sync';
        connEl.textContent = 'Streaming';
        phoneStatus.textContent = `Step ${stepIdx + 1} of ${STEPS.length}`;
        phoneTitle.textContent = currentStep.phoneTitle;
        phoneSub.textContent = `${currentStep.agent} · running on Windows`;
        toggleBtn.innerHTML = `${ICONS.pause}<span>Pause</span>`;
        toggleBtn.setAttribute('aria-label', 'Pause simulated remote run');
        resetBtn.disabled = false;
      } else if (state === 'paused') {
        badgeText.textContent = 'Paused';
        linkLabel.textContent = 'Paused';
        connEl.textContent = 'Paused';
        phoneStatus.textContent = `Paused · Step ${stepIdx + 1}`;
        phoneTitle.textContent = currentStep.phoneTitle;
        phoneSub.textContent = `Held at ${rounded}% · tap Resume to continue.`;
        toggleBtn.innerHTML = `${ICONS.play}<span>Resume</span>`;
        toggleBtn.setAttribute('aria-label', 'Resume simulated remote run');
        resetBtn.disabled = false;
      } else {
        badgeText.textContent = 'Finished';
        linkLabel.textContent = 'Synced';
        connEl.textContent = 'Complete';
        phoneStatus.textContent = 'Run finished';
        phoneTitle.textContent = 'Ready to merge';
        phoneSub.textContent = 'All 4 checks passed on feat/heartbeat.';
        toggleBtn.innerHTML = `${ICONS.play}<span>Run again</span>`;
        toggleBtn.setAttribute('aria-label', 'Run simulated remote demo again');
        resetBtn.disabled = false;
      }

      if (echoMessage) echoEl.textContent = echoMessage;
    }

    function stopLoop() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    }

    function tick(now) {
      if (state !== 'running') return;
      const dt = Math.min(now - lastTick, 100);
      lastTick = now;
      elapsedMs = Math.min(TOTAL_MS, elapsedMs + dt);

      const pct = computeProgress();
      emitStepLogs(pct);

      if (elapsedMs >= TOTAL_MS) {
        state = 'finished';
        stopLoop();
        render('Run finished · branch ready on PC');
        return;
      }

      render();
      rafId = requestAnimationFrame(tick);
    }

    function startRun() {
      const restarting = state === 'finished' || state === 'idle';
      if (restarting) {
        elapsedMs = 0;
        resetLogs();
        emitStepLogs(0);
        echoEl.textContent = 'Command sent: start run';
      } else {
        pushLog('[remote]', 'info', `Resumed from phone at ${Math.round(computeProgress())}%`);
        echoEl.textContent = 'Command sent: resume run';
      }
      state = 'running';
      lastTick = performance.now();
      render();
      stopLoop();
      rafId = requestAnimationFrame(tick);
    }

    function pauseRun() {
      if (state !== 'running') return;
      stopLoop();
      state = 'paused';
      const rounded = Math.round(computeProgress());
      pushLog('[remote]', 'warn', `Paused from phone at ${rounded}%`);
      render(`Paused on PC at ${rounded}%`);
    }

    function resetRun() {
      stopLoop();
      state = 'idle';
      elapsedMs = 0;
      resetLogs();
      render('PC standby · 192.168.1.24');
    }

    host.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-mr-action]');
      if (!btn) return;
      const action = btn.dataset.mrAction;
      if (action === 'toggle') {
        if (state === 'running') pauseRun();
        else startRun();
      } else if (action === 'reset') {
        resetRun();
      }
    });

    resetLogs();
    render('PC standby · 192.168.1.24');
  }

  const boot = () => mount(document.getElementById('remote-demo'));
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
