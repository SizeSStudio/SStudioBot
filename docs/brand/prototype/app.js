(() => {
  /* ----------------------------------------------------------------
     1. Dark mode toggle (modern-web-guidance: dark-mode-toggle)
  ---------------------------------------------------------------- */
  const metaScheme = document.querySelector('meta[name="color-scheme"]');
  const themeBtn = document.getElementById('theme-toggle');
  const darkMQ = window.matchMedia('(prefers-color-scheme: dark)');

  function getStoredScheme() {
    try {
      const v = localStorage.getItem('color-scheme');
      return v === 'light' || v === 'dark' ? v : null;
    } catch {
      return null;
    }
  }

  function applyScheme(value) {
    metaScheme.content = value ?? 'light dark';
  }

  function getRenderedScheme() {
    const stored = getStoredScheme();
    if (stored) return stored;
    return darkMQ.matches ? 'dark' : 'light';
  }

  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const current = getRenderedScheme();
      const target = current === 'dark' ? 'light' : 'dark';
      const system = darkMQ.matches ? 'dark' : 'light';
      if (target === system) {
        try { localStorage.removeItem('color-scheme'); } catch {}
        applyScheme(null);
      } else {
        try { localStorage.setItem('color-scheme', target); } catch {}
        applyScheme(target);
      }
    });
  }

  window.addEventListener('storage', (e) => {
    if (e.key === 'color-scheme') applyScheme(getStoredScheme());
  });

  /* ----------------------------------------------------------------
     2. Scroll reveal (progressive enhancement)
  ---------------------------------------------------------------- */
  const revealEls = Array.from(document.querySelectorAll('[data-reveal]'));
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reducedMotion || !('IntersectionObserver' in window)) {
    revealEls.forEach((el) => el.classList.add('is-in'));
  } else {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-in');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.1, rootMargin: '0px 0px -24px 0px' }
    );
    revealEls.forEach((el) => io.observe(el));
  }

  /* ----------------------------------------------------------------
     3. Accessible Tabs (modern-web-guidance: tabs + beforematch)
  ---------------------------------------------------------------- */
  const tablist = document.querySelector('.tablist');
  if (tablist) {
    const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
    const panels = Array.from(document.querySelectorAll('.tabpanels > [role="tabpanel"]'));

    function selectTab(targetTab, moveFocus = false) {
      const idx = tabs.indexOf(targetTab);
      if (idx < 0) return;
      tabs.forEach((tab, i) => {
        const active = i === idx;
        tab.setAttribute('aria-selected', String(active));
        tab.toggleAttribute('focusgroupstart', active);
        tab.tabIndex = active ? 0 : -1;
      });
      panels.forEach((panel, i) => {
        const active = i === idx;
        if (active) {
          panel.removeAttribute('hidden');
          panel.tabIndex = 0;
        } else {
          panel.setAttribute('hidden', 'until-found');
          panel.removeAttribute('tabindex');
        }
      });
      targetTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (moveFocus) targetTab.focus();
    }

    tabs.forEach((tab, i) => {
      tab.tabIndex = i === 0 ? 0 : -1;
      tab.addEventListener('click', () => selectTab(tab));
      tab.addEventListener('keydown', (e) => {
        let next = null;
        if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
        else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = tabs.length - 1;
        if (next !== null) {
          e.preventDefault();
          selectTab(tabs[next], true);
        }
      });
    });

    panels.forEach((panel, i) => {
      panel.addEventListener('beforematch', () => selectTab(tabs[i]));
    });
  }

  /* ----------------------------------------------------------------
     4. Live Approval Card
  ---------------------------------------------------------------- */
  const apBadge = document.getElementById('ap-badge');
  const apBadgeText = document.getElementById('ap-badge-text');
  const apQuote = document.getElementById('ap-quote');
  const apHint = document.getElementById('ap-hint');
  const apSignal = document.getElementById('ap-signal');
  const btnApprove = document.getElementById('btn-approve');
  const btnShorten = document.getElementById('btn-shorten');
  const btnHold = document.getElementById('btn-hold');
  const btnReset = document.getElementById('btn-reset');

  function setApproval(state) {
    if (!apBadge || !apBadgeText) return;
    apBadge.className = 'status-tag';

    if (state === 'approved') {
      apBadge.classList.add('status-online');
      apBadgeText.textContent = '已由你放行 · 已投递';
      apQuote.textContent = '「这版交互逻辑基本定了，细节我明早补齐发你，今晚先不用等。」';
      apHint.textContent = '发件箱已投递至飞书私聊，同时冻结本次提示词与风格版本。';
      apSignal.textContent = '记录为「原样批准」正样本，下一次同类回复沿用这个语气和边界。';
      btnReset.hidden = false;
    } else if (state === 'shortened') {
      apBadge.classList.add('status-online');
      apBadgeText.textContent = '修改后发出 · 版本 v26.11';
      apQuote.textContent = '「逻辑定了，细节明早发你，今晚别等。」';
      apHint.textContent = '已按你的修改发出，并保留本次改稿的 diff 供明日复查。';
      apSignal.textContent = '沉淀 A 级风格笔记：对熟人沟通偏好更短、去客套（明日可一键回滚）。';
      btnReset.hidden = false;
    } else if (state === 'held') {
      apBadge.classList.add('status-muted');
      apBadgeText.textContent = '已按住 · 留在本地草稿';
      apQuote.textContent = '「这版交互逻辑基本定了，细节我明早补齐发你，今晚先不用等。」';
      apHint.textContent = '未向外部发送任何消息，也没有打扰对方；需要时可随时续写。';
      apSignal.textContent = '记入夜间节律线索：晚间发消息被你主动按住一次，系统不再自动追问。';
      btnReset.hidden = false;
    } else {
      apBadge.classList.add('status-pending');
      apBadgeText.textContent = '对外审批 · 待你点头';
      apQuote.textContent = '「这版交互逻辑基本定了，细节我明早补齐发你，今晚先不用等。」';
      apHint.textContent = '按你前两次改稿习惯，自动缩短了客套措辞；所有以你名义对外发出的消息均拦截在此。';
      apSignal.textContent = '等待你的选择：你的批准、修改或搁置都会沉淀为下一次的真实参考。';
      btnReset.hidden = true;
    }
  }

  if (btnApprove) btnApprove.addEventListener('click', () => setApproval('approved'));
  if (btnShorten) btnShorten.addEventListener('click', () => setApproval('shortened'));
  if (btnHold) btnHold.addEventListener('click', () => setApproval('held'));
  if (btnReset) btnReset.addEventListener('click', () => setApproval('reset'));

  /* ----------------------------------------------------------------
     5. Quietness Waterline & Nightly Memory Rollback
  ---------------------------------------------------------------- */
  const waterBtns = Array.from(document.querySelectorAll('.seg-btn[data-water]'));
  const waterVal = document.getElementById('water-val');
  const waterDesc = document.getElementById('water-desc');
  waterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      waterBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
      if (waterVal) waterVal.textContent = btn.dataset.water;
      if (waterDesc) waterDesc.textContent = btn.dataset.desc;
    });
  });

  const dreamUndo = document.getElementById('dream-undo');
  const dreamDesc = document.getElementById('dream-desc');
  let rolledBack = false;
  if (dreamUndo && dreamDesc) {
    dreamUndo.addEventListener('click', () => {
      rolledBack = !rolledBack;
      dreamUndo.textContent = rolledBack ? '恢复这 2 条改动' : '一键回滚昨夜改动';
      dreamDesc.textContent = rolledBack
        ? '已完整回滚至昨夜整理前快照，被撤回条目不会再被前瞻引用。'
        : '昨夜新增 2 条带原文出处的观察记录；早起一眼不认，随时退回。';
    });
  }

  /* ----------------------------------------------------------------
     6. Live ut preflight && ut init Generator
  ---------------------------------------------------------------- */
  const hubInput = document.getElementById('hub-name');
  const initModes = Array.from(document.querySelectorAll('.init-mode'));
  const cliOut = document.getElementById('cli-output');
  const copyBtn = document.getElementById('copy-cli');
  let mode = 'quiet';

  function sanitize(raw) {
    const s = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    return s || 'my-hub';
  }

  function refreshCli() {
    if (!cliOut || !hubInput) return;
    const hub = sanitize(hubInput.value);
    cliOut.textContent = `$ ut preflight --hub ${hub} && ut init --hub ${hub} --measure ${mode}`;
  }

  if (hubInput) hubInput.addEventListener('input', refreshCli);
  initModes.forEach((btn) => {
    btn.addEventListener('click', () => {
      initModes.forEach((b) => b.classList.toggle('is-active', b === btn));
      mode = btn.dataset.mode || 'quiet';
      refreshCli();
    });
  });

  if (copyBtn && cliOut) {
    copyBtn.addEventListener('click', async () => {
      const cmd = cliOut.textContent.replace(/^\$\s*/, '');
      try {
        await navigator.clipboard.writeText(cmd);
        copyBtn.textContent = '已复制到剪贴板';
      } catch {
        copyBtn.textContent = '命令已就绪（请手动复制）';
      }
      window.setTimeout(() => {
        copyBtn.textContent = '复制初始化命令';
      }, 2000);
    });
  }
})();
