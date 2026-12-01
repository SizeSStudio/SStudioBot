(() => {
  const metaScheme = document.querySelector('meta[name="color-scheme"]');
  const darkMQ = window.matchMedia('(prefers-color-scheme: dark)');
  const toastEl = document.getElementById('toast');
  let toastTimer = null;

  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2200);
  }

  /* --------------------------------------------------------------------------
     0. Modern Top-Layer Dialog Helpers (light-dismiss + exit fallback)
     -------------------------------------------------------------------------- */
  let supportsDisplayTransition;
  function canTransitionDisplay() {
    if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
    if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
      return false;
    }
    const probe = document.createElement('div');
    probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
    document.body.appendChild(probe);
    getComputedStyle(probe).display;
    probe.style.display = 'none';
    supportsDisplayTransition = getComputedStyle(probe).display === 'block';
    probe.remove();
    return supportsDisplayTransition;
  }

  function supportsTopLayerExit() {
    return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
  }

  async function closeTopLayer(dialog) {
    if (!dialog || !dialog.open) return;
    if (!supportsTopLayerExit()) {
      dialog.setAttribute('data-closing', '');
      const animations = dialog.getAnimations({ subtree: true });
      if (animations.length > 0) {
        await Promise.race([
          Promise.allSettled(animations.map((a) => a.finished)),
          new Promise((r) => setTimeout(r, 400)),
        ]);
      }
      if (!dialog.hasAttribute('data-closing')) return;
      dialog.removeAttribute('data-closing');
    }
    dialog.close();
  }

  function wireDialogFallbacks(dialog) {
    if (!dialog) return;
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeTopLayer(dialog);
    });
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      dialog.addEventListener('click', (event) => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        const inside = (
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width
        );
        if (!inside) closeTopLayer(dialog);
      });
    }
  }

  /* --------------------------------------------------------------------------
     1. Studio Bar: Device & Theme Switching
     -------------------------------------------------------------------------- */
  function toggleTheme() {
    const current = metaScheme.content === 'dark' ? 'dark'
      : metaScheme.content === 'light' ? 'light'
      : (darkMQ.matches ? 'dark' : 'light');
    const target = current === 'dark' ? 'light' : 'dark';
    const system = darkMQ.matches ? 'dark' : 'light';
    if (target === system) {
      try { localStorage.removeItem('ut-proto-scheme'); } catch {}
      metaScheme.content = 'light dark';
    } else {
      try { localStorage.setItem('ut-proto-scheme', target); } catch {}
      metaScheme.content = target;
    }
    showToast(target === 'dark' ? '已切换至夜间 · 寒山银墨' : '已切换至日间 · 素瓷靛水');
  }

  document.querySelectorAll('[data-set-device]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.body.dataset.device = btn.dataset.setDevice;
      document.querySelectorAll('[data-set-device]').forEach((b) => b.classList.toggle('is-active', b === btn));
    });
  });

  const themeBtn = document.getElementById('proto-theme-toggle');
  if (themeBtn) themeBtn.addEventListener('click', toggleTheme);

  /* --------------------------------------------------------------------------
     2. Four-Tab Navigation
     -------------------------------------------------------------------------- */
  const TAB_META = {
    chat: { title: '主对话', sub: '私人主线 · 与外部工作渠道隔离' },
    work: { title: '办事', sub: '等你点头 · 在办的事 · 轻量节点摘要' },
    reflect: { title: '回看', sub: '七日节律 · 真实时间线 · 多视角互参对照' },
    self: { title: '自己', sub: '当下功课 · 惯性小环 · 耗与养 · 可回滚档案' },
  };
  const pageTitle = document.getElementById('app-page-title');
  const pageSub = document.getElementById('app-page-sub');
  let activeTab = 'chat';

  function switchTab(tabId) {
    if (!TAB_META[tabId]) return;
    activeTab = tabId;
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('is-active', v.id === `view-${tabId}`));
    document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === tabId));
    pageTitle.textContent = TAB_META[tabId].title;
    pageSub.textContent = TAB_META[tabId].sub;
  }

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  document.querySelectorAll('[data-jump]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.jump));
  });

  /* --------------------------------------------------------------------------
     3. Collapsible Right Context Inspector Rail (Linear / Granola DNA)
     -------------------------------------------------------------------------- */
  const inspectorRail = document.getElementById('inspector-rail');
  const toggleInspBtn = document.getElementById('toggle-inspector');
  const inspKicker = document.getElementById('insp-kicker');
  const inspBody = document.getElementById('insp-body');
  const inspReset = document.getElementById('insp-reset');
  const defaultInspHtml = inspBody ? inspBody.innerHTML : '';

  const INSPECT_VIEWS = {
    'matter-client': {
      kicker: '事项活页 · 客户端重塑',
      html: `
        <div class="insp-block">
          <div class="insp-label">发心与边界</div>
          <p class="insp-copy">先做出自己每天爱用的版本，把交互、留白和克制感打磨透，再开放给同频开源用户。</p>
        </div>
        <div class="insp-block">
          <div class="insp-label">最近 3 条推进</div>
          <ul class="insp-source-list">
            <li><span class="src-dot"></span><span>已锁定 4 分区信息架构与 10 项产品边界</span></li>
            <li><span class="src-dot"></span><span>Mac mini 节点跑通 23 个文件类型检查</span></li>
            <li><span class="src-dot"></span><span>待定：明早 09:30 拍板移动端首屏密度</span></li>
          </ul>
        </div>
        <div class="insp-block">
          <div class="insp-label">关联节点</div>
          <div class="insp-mini-card">
            <strong>feat/client-redesign-v013</strong>
            <p>+218 -94 · 单测全绿（4m 12s）</p>
          </div>
        </div>`,
    },
    'matter-health': {
      kicker: '事项活页 · 体检与作息',
      html: `
        <div class="insp-block">
          <div class="insp-label">为什么起这件事</div>
          <p class="insp-copy">工作冲刺期最容易忽略身体底数。先把体检时间定下来，再把 23:30 前合盖当成下周底线。</p>
        </div>
        <div class="insp-block">
          <div class="insp-label">下一步小动作</div>
          <ul class="insp-source-list">
            <li><span class="src-dot"></span><span>选定周五上午或下周二上午体检时段</span></li>
            <li><span class="src-dot"></span><span>仅在私人客户端跟进，不同步外部工作群</span></li>
          </ul>
        </div>`,
    },
    'loop-1': {
      kicker: '惯性证据 · 模糊任务顺延',
      html: `
        <div class="insp-block">
          <div class="insp-label">观察原则</div>
          <p class="insp-copy">只依据 3 次不同日期的真实操作与原话，不贴“拖延症”标签。未点「认可，我想改」前绝不打扰。</p>
        </div>
        <div class="insp-block">
          <div class="insp-label">破环线索</div>
          <div class="insp-mini-card">
            <strong>11/27 已经成功破环过 1 次</strong>
            <p>你先让节点整理出 5 行核对摘要，接着 8 分钟就拍板了——真正耗神的不是决策本身，而是信息没拉平。</p>
          </div>
        </div>`,
    },
    'practice-sources': {
      kicker: '功课来源 · 从哪里找参考',
      html: `
        <div class="insp-block">
          <div class="insp-label">三条起手路</div>
          <ul class="insp-source-list">
            <li><span class="src-dot"></span><span><strong>从日常痕迹来</strong>：回看最近 2 周深夜审批与顺延记录</span></li>
            <li><span class="src-dot"></span><span><strong>由你自己写</strong>：直接定一句这一阵最想练的小事</span></li>
            <li><span class="src-dot"></span><span><strong>可选视角参考</strong>：结合本机断网 Lens 给出的阶段留意</span></li>
          </ul>
        </div>`,
    },
  };

  function setInspectorOpen(open) {
    if (!inspectorRail) return;
    inspectorRail.classList.toggle('is-collapsed', !open);
    if (toggleInspBtn) {
      toggleInspBtn.classList.toggle('is-active', open);
      toggleInspBtn.setAttribute('aria-pressed', String(open));
    }
  }

  function openInspectKey(key, sourceEl) {
    const data = INSPECT_VIEWS[key];
    if (!data || !inspBody || !inspKicker) return;
    inspKicker.textContent = data.kicker;
    inspBody.innerHTML = data.html;
    document.querySelectorAll('.is-inspected').forEach((el) => el.classList.remove('is-inspected'));
    if (sourceEl) sourceEl.classList.add('is-inspected');
    setInspectorOpen(true);
  }

  if (toggleInspBtn) {
    toggleInspBtn.addEventListener('click', () => {
      setInspectorOpen(inspectorRail.classList.contains('is-collapsed'));
    });
  }
  if (inspReset) {
    inspReset.addEventListener('click', () => {
      inspKicker.textContent = '当下语境';
      inspBody.innerHTML = defaultInspHtml;
      document.querySelectorAll('.is-inspected').forEach((el) => el.classList.remove('is-inspected'));
      inspBody.querySelectorAll('[data-jump]').forEach((el) => {
        el.addEventListener('click', () => switchTab(el.dataset.jump));
      });
    });
  }
  document.querySelectorAll('[data-inspect]').forEach((el) => {
    el.addEventListener('click', () => openInspectKey(el.dataset.inspect, el));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openInspectKey(el.dataset.inspect, el);
      }
    });
  });

  /* --------------------------------------------------------------------------
     4. Pending Approvals Sync + Inline Diff Preview
     -------------------------------------------------------------------------- */
  let pendingAp1 = true;
  let pendingAp2 = true;
  let diffPreviewing = false;

  function syncPendingCount() {
    const n = (pendingAp1 ? 1 : 0) + (pendingAp2 ? 1 : 0);
    ['sb-pending-badge', 'mob-pending-badge'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = String(n);
      el.hidden = n === 0;
    });
    const banner = document.getElementById('chat-waiting-banner');
    const cCount = document.getElementById('chat-pending-count');
    if (cCount) cCount.textContent = String(n);
    if (banner) banner.hidden = n === 0;
  }

  function handleApproval1(action, silent = false) {
    const badges = [
      [document.getElementById('c-ap-badge'), document.getElementById('c-ap-badge-txt')],
      [document.getElementById('w-ap1-badge'), document.getElementById('w-ap1-txt')],
    ];
    const drafts = [document.getElementById('c-ap-draft'), document.getElementById('w-ap1-draft')];
    const foot = document.getElementById('c-ap-foot');
    const reset = document.getElementById('c-ap-reset');

    if (action === 'reset') {
      pendingAp1 = true;
      diffPreviewing = false;
      badges.forEach(([b, t]) => { b.className = 'status-tag status-pending'; t.textContent = '发出去 · 等你'; });
      drafts.forEach((d) => { d.textContent = '「这版交互逻辑基本定了，细节我明早补齐发你，今晚先不用等。」'; });
      if (foot) foot.textContent = '未决定前绝不触达外部会话；你的改稿偏好会记入可回滚的 A 级风格笔记。';
      if (reset) reset.hidden = true;
    } else if (action === 'approve') {
      pendingAp1 = false;
      const finalTxt = diffPreviewing
        ? '「逻辑定了，细节明早发你，今晚别等。」'
        : '「这版交互逻辑基本定了，细节我明早补齐发你，今晚先不用等。」';
      drafts.forEach((d) => { d.textContent = finalTxt; });
      badges.forEach(([b, t]) => { b.className = 'status-tag status-online'; t.textContent = diffPreviewing ? '改短后发出' : '已批 · 已发出'; });
      if (foot) foot.textContent = diffPreviewing
        ? '已按改短版投递至飞书，并沉淀 A 级风格笔记（对林工偏好更短直给，明日可回滚）。'
        : '已投递至飞书私聊，并记录为「原样批准」正样本。';
      if (reset) reset.hidden = false;
      diffPreviewing = false;
      if (!silent) showToast('已由你放行并投递飞书');
    } else if (action === 'shorten') {
      if (!diffPreviewing) {
        diffPreviewing = true;
        drafts.forEach((d) => {
          d.innerHTML = '<del class="diff-old">「这版交互逻辑基本定了，细节我明早补齐发你，今晚先不用等。」</del><ins class="diff-new">「逻辑定了，细节明早发你，今晚别等。」</ins>';
        });
        if (foot) foot.textContent = '已生成精简对照，按 A 或点「批准发送」即按新版发出。';
        if (!silent) showToast('已展示改短对照，确认后点「批准发送」');
      } else {
        handleApproval1('approve', silent);
        return;
      }
    } else if (action === 'snooze') {
      pendingAp1 = false;
      diffPreviewing = false;
      badges.forEach(([b, t]) => { b.className = 'status-tag status-muted'; t.textContent = '已停半小时 · 明早再看'; });
      if (foot) foot.textContent = '未发出，已留出半小时缓冲并安放至明早 09:00；系统不自动追问。';
      if (reset) reset.hidden = false;
      if (!silent) showToast('已停半小时缓冲，今晚不打扰');
    }
    syncPendingCount();
  }

  document.querySelectorAll('[data-ap-action]').forEach((btn) => {
    btn.addEventListener('click', () => handleApproval1(btn.dataset.apAction));
  });

  const nodeAllow = document.getElementById('node-allow');
  const nodeDeny = document.getElementById('node-deny');
  const ap2Badge = document.getElementById('w-ap2-badge');
  const ap2Txt = document.getElementById('w-ap2-txt');
  if (nodeAllow) {
    nodeAllow.addEventListener('click', () => {
      pendingAp2 = false;
      ap2Badge.className = 'status-tag status-online';
      ap2Txt.textContent = '已允许 · 运行中';
      syncPendingCount();
      showToast('已放行节点运行单测');
    });
  }
  if (nodeDeny) {
    nodeDeny.addEventListener('click', () => {
      pendingAp2 = false;
      ap2Badge.className = 'status-tag status-muted';
      ap2Txt.textContent = '已拒绝';
      syncPendingCount();
      showToast('已拒绝该节点命令');
    });
  }

  const ideBtn = document.getElementById('btn-open-ide');
  if (ideBtn) ideBtn.addEventListener('click', () => showToast('将直接唤起本机 IDE 打开工作树'));

  /* --------------------------------------------------------------------------
     5. Chat Composer with Ink Thinking Pulse
     -------------------------------------------------------------------------- */
  const chatForm = document.getElementById('chat-form');
  const chatInput = document.getElementById('chat-input');
  const chatMessages = document.getElementById('chat-messages');
  if (chatForm && chatInput && chatMessages) {
    chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = chatInput.value.trim();
      if (!text) return;
      const u = document.createElement('div');
      u.className = 'msg msg-user';
      u.innerHTML = `<div class="msg-bubble"></div><div class="msg-meta nums">刚刚</div>`;
      u.querySelector('.msg-bubble').textContent = text;
      chatMessages.appendChild(u);
      chatInput.value = '';

      const pulse = document.createElement('div');
      pulse.className = 'msg msg-agent';
      pulse.innerHTML = `<div class="ink-pulse" aria-label="思考中"><span></span><span></span><span></span></div>`;
      chatMessages.appendChild(pulse);
      chatMessages.parentElement.scrollTop = chatMessages.parentElement.scrollHeight;

      setTimeout(() => {
        pulse.innerHTML = `<div class="msg-bubble">收到，已记入私人主线。如果需要我拆成一件跨天跟进的事，或者起一次多视角互参对照，随时告诉我。</div><div class="msg-meta nums">刚刚</div>`;
        chatMessages.parentElement.scrollTop = chatMessages.parentElement.scrollHeight;
      }, 420);
    });
  }
  const qMatter = document.getElementById('quick-matter');
  if (qMatter) qMatter.addEventListener('click', () => { chatInput.value = '起一件新事：'; chatInput.focus(); });
  const qLens = document.getElementById('quick-lens');
  if (qLens) qLens.addEventListener('click', () => { chatInput.value = '帮我从事实和视角两面参一下：'; chatInput.focus(); });

  /* --------------------------------------------------------------------------
     6. Reflect: 7-Day Rhythm Notes + Interactive Lens Filter + Horizon Switch
     -------------------------------------------------------------------------- */
  const rhythmNote = document.getElementById('rhythm-note');
  document.querySelectorAll('.r-day').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (rhythmNote) rhythmNote.textContent = btn.dataset.dayNote;
    });
  });

  const LENS_COPY = {
    all: {
      agree: '事实记录与周初留意都指向同一件事：一旦进入深夜疲惫时段，你对边界的守持明显变松；而在上午清醒时段先拆小步，推进极顺。',
      diverge: '周初你说「这周想慢下来少接杂事」，但周二晚仍主动把婉拒草稿改成了答应。这中间发生了什么记录看不到，留给你自己回想。',
      blind: '盲区说明：本周未接入睡眠时长数据，仅依据夜间回复时间戳推断精力。',
    },
    fact: {
      agree: '仅看客观操作记录：本周共发出 11 封对外消息、完成 1 次 8 分钟快速拍板，且都在上午或先拉平 5 行摘要之后。',
      diverge: '唯一一次节奏失衡发生在周二 23:40 的临时改稿，直接导致次日收尾延后至 00:30。',
      blind: '事实视角盲区：只记录了行为时间戳和结果，看不到你当时内心的真实顾虑。',
    },
    energy: {
      agree: '精力节律显示：上午 9–11 点免打扰窗口产出最稳且主观最松快；22:30 后连续沟通明显拉升次日耗损。',
      diverge: '周二深夜在精力低谷期做了边界决策，恰好和周六上午高清明期形成鲜明对比。',
      blind: '精力视角盲区：尚未连接 Apple Health / 睡眠穿戴设备，目前按消息间隔估算。',
    },
    liuyao: {
      agree: '周日冻结的周视角曾提示「中段易急躁加码，宜先拉平再拍板」，与周二晚加码、周四拉平后顺推的轨迹恰好呼应。',
      diverge: '传统 Lens 只做一面参照镜，绝不替你下宿命结论；真正起作用的是周四你自己先停下来拆解的那一步。',
      blind: '可选视角声明：本视角完全断网本地计算，可在设置抽屉随时一键关闭。',
    },
    owner: {
      agree: '你周六原话写下「上午不看群消息、一口气画完 Logo 坐标，整个人很松快」——这是本周最清晰的回养锚点。',
      diverge: '周初你自己写下「少接杂事」，周二却没按原话走；补一句事后感受，比系统分析更有用。',
      blind: '你的原话始终拥有最高权重（src=owner），不会被任何夜间整理覆写。',
    },
  };

  document.querySelectorAll('[data-lens-filter]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const f = chip.dataset.lensFilter;
      document.querySelectorAll('[data-lens-filter]').forEach((c) => c.classList.toggle('is-active', c === chip));
      document.querySelectorAll('#timeline-list .tl-item').forEach((item) => {
        if (f === 'all') {
          item.classList.remove('is-dimmed', 'is-matched');
        } else {
          const matched = (item.dataset.lenses || '').split(',').includes(f);
          item.classList.toggle('is-matched', matched);
          item.classList.toggle('is-dimmed', !matched);
        }
      });
      const copy = LENS_COPY[f] || LENS_COPY.all;
      document.getElementById('cc-agree-body').textContent = copy.agree;
      document.getElementById('cc-diverge-body').textContent = copy.diverge;
      document.getElementById('cc-blind-body').textContent = copy.blind;
    });
  });

  const tlTitle = document.getElementById('tl-title');
  document.querySelectorAll('[data-horizon]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-horizon]').forEach((b) => b.classList.toggle('is-active', b === btn));
      const h = btn.dataset.horizon;
      if (tlTitle) {
        tlTitle.textContent = h === 'week' ? '本周真实时间线' : h === 'month' ? '11 月关键节点线' : '按事项回看 · 客户端重塑';
      }
      showToast(h === 'week' ? '已切换至本周复盘' : h === 'month' ? '已切换至本月视角' : '已切换至按事项脉络');
    });
  });

  const saveFeeling = document.getElementById('save-feeling');
  const feelingInput = document.getElementById('feeling-input');
  const feelingSaved = document.getElementById('feeling-saved');
  if (saveFeeling && feelingInput && feelingSaved) {
    saveFeeling.addEventListener('click', () => {
      const txt = feelingInput.value.trim();
      if (!txt) return;
      feelingSaved.textContent = `已以你的原话落档（src=owner）：「${txt}」`;
      feelingSaved.hidden = false;
      feelingInput.value = '';
      showToast('已记下你的原话与感受');
    });
  }

  /* --------------------------------------------------------------------------
     7. Self: Habit Loop State Machine + 4-Stage Rail + Quick Drain/Nourish Add
     -------------------------------------------------------------------------- */
  const lc1 = document.getElementById('loop-card-1');
  const lc1Badge = document.getElementById('lc1-badge');
  const lc1Rail = document.getElementById('lc1-rail');
  const lc1ThirdNode = document.getElementById('lc1-third-node');
  const lc1ThirdLabel = document.getElementById('lc1-third-label');
  const lc1ThirdBody = document.getElementById('lc1-third-body');
  const lc1Commit = document.getElementById('lc1-commit');
  const lc1Dismiss = document.getElementById('lc1-dismiss');
  const lc1Actions = document.getElementById('lc1-actions');
  const selfDot = document.getElementById('sb-self-dot');

  const lc2 = document.getElementById('loop-card-2');
  const lc2Letgo = document.getElementById('lc2-letgo');
  const lc2Pause = document.getElementById('lc2-pause');
  const letgoList = document.getElementById('letgo-list');
  const letgoCount = document.getElementById('letgo-count');
  const letgoDrawer = document.getElementById('letgo-drawer');

  function addLetgo(title) {
    if (!letgoList || !letgoCount) return;
    const li = document.createElement('li');
    li.innerHTML = `<strong>${title}</strong> · 刚刚放下（归档静默，不再拿过去的你框现在的你）`;
    letgoList.prepend(li);
    letgoCount.textContent = String(letgoList.children.length);
    if (letgoDrawer) letgoDrawer.open = true;
    showToast('已放下，归档进「已走出的旧辙」');
  }

  if (lc1Commit) {
    lc1Commit.addEventListener('click', () => {
      lc1.classList.add('loop-card-active');
      lc1Badge.className = 'status-tag status-online';
      lc1Badge.innerHTML = '<span class="dot"></span>送一程 · 场景轻提醒已开';
      if (lc1Rail) {
        lc1Rail.innerHTML = '<span class="sr-step is-done">看见</span><i class="sr-line is-done"></i><span class="sr-step is-done">愿改</span><i class="sr-line is-done"></i><span class="sr-step is-now">送一程</span><i class="sr-line"></i><span class="sr-step">放下</span>';
      }
      if (lc1ThirdNode) lc1ThirdNode.className = 'lv-node lv-exit-inline';
      if (lc1ThirdLabel) lc1ThirdLabel.textContent = '你的新做法';
      if (lc1ThirdBody) lc1ThirdBody.textContent = '先派节点拉出 5 行核对摘要，再 10 分钟拍板';
      if (selfDot) selfDot.hidden = true;
      lc1Actions.innerHTML = '<button type="button" class="btn btn-sec btn-sm" id="lc1-letgo-now">已经顺了，放下</button>';
      document.getElementById('lc1-letgo-now').addEventListener('click', () => {
        lc1.remove();
        addLetgo('遇模糊且涉及多人拉扯的任务容易顺延');
      });
      showToast('已认可，之后仅在撞上同类场景时轻提一句');
    });
  }
  if (lc1Dismiss) {
    lc1Dismiss.addEventListener('click', () => {
      lc1.hidden = true;
      if (selfDot) selfDot.hidden = true;
      showToast('已放一边，不再打扰');
    });
  }
  if (lc2Letgo) {
    lc2Letgo.addEventListener('click', () => {
      lc2.remove();
      addLetgo('深夜疲惫时改软拒绝草稿');
    });
  }
  if (lc2Pause) {
    lc2Pause.addEventListener('click', () => {
      const b = document.getElementById('lc2-badge');
      b.className = 'status-tag status-muted';
      b.innerHTML = '<span class="dot"></span>已暂停提醒 · 仅保留观察';
      showToast('已暂停该条日常提醒');
    });
  }

  const dnInput = document.getElementById('dn-input');
  const dnAddBtn = document.getElementById('dn-add-btn');
  const dnNourishList = document.getElementById('dn-nourish-list');
  if (dnAddBtn && dnInput && dnNourishList) {
    dnAddBtn.addEventListener('click', () => {
      const val = dnInput.value.trim();
      if (!val) return;
      dnNourishList.textContent += ` · ${val}`;
      dnInput.value = '';
      showToast('已记入回养记录');
    });
  }

  const selfUndo = document.getElementById('self-dream-undo');
  const selfDreamTxt = document.getElementById('self-dream-text');
  let undone = false;
  if (selfUndo && selfDreamTxt) {
    selfUndo.addEventListener('click', () => {
      undone = !undone;
      selfUndo.textContent = undone ? '恢复昨夜 +2 条' : '回滚昨夜 +2 条';
      selfDreamTxt.textContent = undone
        ? '已完整回滚至昨夜整理前快照，被撤回的理解不再参与任何引用。'
        : '每条理解与 A 级风格笔记都带原文出处，点开即可单条修改、否决或回滚，绝不暗箱漂移。';
    });
  }

  /* --------------------------------------------------------------------------
     8. Native Top-Layer Settings Side-Sheet + Live Lens Toggle + Waterline Cycle
     -------------------------------------------------------------------------- */
  const settingsDialog = document.getElementById('settings-dialog');
  wireDialogFallbacks(settingsDialog);

  function openSettings() { if (settingsDialog && !settingsDialog.open) settingsDialog.showModal(); }
  document.getElementById('open-settings-desktop')?.addEventListener('click', openSettings);
  document.getElementById('open-settings-mobile')?.addEventListener('click', openSettings);
  document.getElementById('close-settings')?.addEventListener('click', () => closeTopLayer(settingsDialog));

  const headerWater = document.getElementById('header-waterline');
  const headerWaterBtn = document.getElementById('header-waterline-btn');
  const WATERS = ['先安静', '轻提醒', '退后'];

  function setWaterline(val) {
    document.querySelectorAll('[data-set-water]').forEach((b) => b.classList.toggle('is-active', b.dataset.setWater === val));
    if (headerWater) headerWater.textContent = val;
    showToast(`全局分寸水位已切换为「${val}」`);
  }

  document.querySelectorAll('[data-set-water]').forEach((btn) => {
    btn.addEventListener('click', () => setWaterline(btn.dataset.setWater));
  });
  if (headerWaterBtn) {
    headerWaterBtn.addEventListener('click', () => {
      const idx = WATERS.indexOf(headerWater.textContent);
      setWaterline(WATERS[(idx + 1) % WATERS.length]);
    });
  }

  // Live toggle: disabling Liuyao Lens hides Liuyao chips & daily row immediately!
  const liuyaoToggle = document.getElementById('toggle-lens-liuyao');
  if (liuyaoToggle) {
    liuyaoToggle.addEventListener('change', () => {
      const on = liuyaoToggle.checked;
      document.querySelectorAll('[data-lens-item="liuyao"]').forEach((el) => { el.hidden = !on; });
      showToast(on ? '已开启六爻可选视角（本机断网运行）' : '已关闭六爻视角，主线与回看照常运行');
    });
  }

  /* --------------------------------------------------------------------------
     9. Native Top-Layer ⌘K Command Palette (Raycast / Linear DNA)
     -------------------------------------------------------------------------- */
  const cmdDialog = document.getElementById('cmd-dialog');
  const cmdSearch = document.getElementById('cmd-search');
  const cmdList = document.getElementById('cmd-list');
  wireDialogFallbacks(cmdDialog);

  const COMMANDS = [
    { label: '前往 · 主对话', sub: '私人主线与审批流', key: '1', run: () => switchTab('chat') },
    { label: '前往 · 办事', sub: '等你点头与在办的事', key: '2', run: () => switchTab('work') },
    { label: '前往 · 回看', sub: '七日节律与多视角互参', key: '3', run: () => switchTab('reflect') },
    { label: '前往 · 自己', sub: '当下功课与惯性小环', key: '4', run: () => switchTab('self') },
    { label: '审批 · 改短林工草稿并对照', sub: '飞书私聊草稿', key: 'E', run: () => { switchTab('chat'); handleApproval1('shorten'); } },
    { label: '审批 · 先停半小时缓冲', sub: '暂缓至明早 09:00', key: 'S', run: () => { switchTab('chat'); handleApproval1('snooze'); } },
    { label: '起手 · 发起多视角互参', sub: '填入主对话输入框', key: '', run: () => { switchTab('chat'); chatInput.value = '帮我从事实和视角两面参一下：'; chatInput.focus(); } },
    { label: '界面 · 开关右侧语境活页', sub: '桌面双栏 / 专注单栏', key: '⌘\\', run: () => setInspectorOpen(inspectorRail.classList.contains('is-collapsed')) },
    { label: '主题 · 切换日间素瓷 / 夜间寒山银墨', sub: 'Visual Spec v1.1', key: '', run: toggleTheme },
    { label: '设置 · 打开视角插件与水位抽屉', sub: 'Lens · 渠道 · 部署', key: ',', run: openSettings },
  ];
  let selectedIdx = 0;
  let filteredCmds = COMMANDS.slice();

  function renderCommands(query = '') {
    const q = query.trim().toLowerCase();
    filteredCmds = q ? COMMANDS.filter((c) => (c.label + c.sub).toLowerCase().includes(q)) : COMMANDS.slice();
    selectedIdx = 0;
    cmdList.innerHTML = '';
    if (filteredCmds.length === 0) {
      cmdList.innerHTML = '<li class="cmd-item"><span>未找到匹配指令</span></li>';
      return;
    }
    filteredCmds.forEach((cmd, idx) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cmd-item${idx === 0 ? ' is-selected' : ''}`;
      btn.innerHTML = `<span><strong>${cmd.label}</strong><span class="cmd-item-sub">${cmd.sub}</span></span>${cmd.key ? `<kbd>${cmd.key}</kbd>` : ''}`;
      btn.addEventListener('click', () => {
        closeTopLayer(cmdDialog);
        cmd.run();
      });
      li.appendChild(btn);
      cmdList.appendChild(li);
    });
  }

  function openCmdPalette() {
    if (!cmdDialog) return;
    renderCommands('');
    if (cmdSearch) cmdSearch.value = '';
    if (!cmdDialog.open) cmdDialog.showModal();
    setTimeout(() => cmdSearch?.focus(), 20);
  }

  document.getElementById('open-cmd-sidebar')?.addEventListener('click', openCmdPalette);
  document.getElementById('proto-open-cmd')?.addEventListener('click', openCmdPalette);
  document.getElementById('cmd-close-btn')?.addEventListener('click', () => closeTopLayer(cmdDialog));

  if (cmdSearch) {
    cmdSearch.addEventListener('input', () => renderCommands(cmdSearch.value));
    cmdSearch.addEventListener('keydown', (e) => {
      const items = cmdList.querySelectorAll('.cmd-item');
      if (!items.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        selectedIdx = (selectedIdx + 1) % filteredCmds.length;
        items.forEach((el, i) => el.classList.toggle('is-selected', i === selectedIdx));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        selectedIdx = (selectedIdx - 1 + filteredCmds.length) % filteredCmds.length;
        items.forEach((el, i) => el.classList.toggle('is-selected', i === selectedIdx));
      } else if (e.key === 'Enter' && filteredCmds[selectedIdx]) {
        e.preventDefault();
        const chosen = filteredCmds[selectedIdx];
        closeTopLayer(cmdDialog);
        chosen.run();
      }
    });
  }

  // Global Keyboard Shortcuts (Linear / Raycast DNA)
  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA';

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (cmdDialog.open) closeTopLayer(cmdDialog);
      else openCmdPalette();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
      e.preventDefault();
      setInspectorOpen(inspectorRail.classList.contains('is-collapsed'));
      return;
    }
    if (typing || cmdDialog.open || settingsDialog.open) return;

    if (e.key === '1') switchTab('chat');
    else if (e.key === '2') switchTab('work');
    else if (e.key === '3') switchTab('reflect');
    else if (e.key === '4') switchTab('self');
    else if ((activeTab === 'chat' || activeTab === 'work') && pendingAp1) {
      if (e.key.toLowerCase() === 'a') handleApproval1('approve');
      else if (e.key.toLowerCase() === 'e') handleApproval1('shorten');
      else if (e.key.toLowerCase() === 's') handleApproval1('snooze');
    }
  });

  /* --------------------------------------------------------------------------
     10. URL Query Deep-Linking (?tab=&theme=&device=&drawer=&cmd=&diff=&clean=)
     -------------------------------------------------------------------------- */
  const params = new URLSearchParams(window.location.search);
  const qTab = params.get('tab');
  if (qTab && TAB_META[qTab]) switchTab(qTab);
  const qTheme = params.get('theme');
  if (qTheme === 'light' || qTheme === 'dark') metaScheme.content = qTheme;
  const qDevice = params.get('device');
  if (qDevice === 'desktop' || qDevice === 'mobile') {
    document.body.dataset.device = qDevice;
    document.querySelectorAll('[data-set-device]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.setDevice === qDevice);
    });
  }
  if (params.get('rail') === '0') setInspectorOpen(false);
  if (params.get('inspect')) openInspectKey(params.get('inspect'));
  if (params.get('diff') === '1') handleApproval1('shorten', true);
  if (params.get('lens')) {
    const btn = document.querySelector(`[data-lens-filter="${params.get('lens')}"]`);
    if (btn) btn.click();
  }
  if (params.get('drawer') === '1') openSettings();
  if (params.get('cmd') === '1') openCmdPalette();
  if (params.get('clean') === '1') document.body.dataset.clean = '1';
})();
