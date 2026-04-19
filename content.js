(() => {
  'use strict';

  const API = 'https://hacker-news.firebaseio.com/v0';
  const THEME_KEY = 'hn-cleaner-theme';
  const FEED_KEY = 'hn-cleaner-feed';
  const STORY_LIMIT = 60;
  const MAX_COMMENT_DEPTH = 8;

  const FEEDS = [
    { id: 'topstories', label: 'top', path: '/' },
    { id: 'newstories', label: 'new', path: '/newest' },
    { id: 'beststories', label: 'best', path: '/best' },
    { id: 'askstories', label: 'ask', path: '/ask' },
    { id: 'showstories', label: 'show', path: '/show' },
    { id: 'jobstories', label: 'jobs', path: '/jobs' },
  ];

  const PATH_TO_FEED = Object.fromEntries(FEEDS.map(f => [f.path, f.id]));
  PATH_TO_FEED['/news'] = 'topstories';

  // Only hijack these paths — everything else (login, submit, user profiles, etc.)
  // renders natively so the extension doesn't break HN's own flows.
  const HIJACK_PATHS = new Set([
    '/', '/news', '/newest', '/best', '/ask', '/show', '/jobs',
    '/active', '/item', '/item/',
  ]);

  const STATE = {
    feed: localStorage.getItem(FEED_KEY) || 'topstories',
    stories: [],
    currentId: null,
    currentItem: null,
    currentComments: null,
    user: null,
    theme: localStorage.getItem(THEME_KEY) || 'light',
    feedLoading: false,
  };

  // ---------- helpers ----------

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

  const timeAgo = unix => {
    const s = Math.floor(Date.now() / 1000 - unix);
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m`;
    if (s < 86400) return `${Math.floor(s / 3600)}h`;
    if (s < 2592000) return `${Math.floor(s / 86400)}d`;
    return `${Math.floor(s / 2592000)}mo`;
  };

  const hostOf = url => {
    if (!url) return 'self';
    try { return new URL(url).hostname.replace(/^www\./, ''); }
    catch { return ''; }
  };

  function shouldHijack() {
    return HIJACK_PATHS.has(location.pathname);
  }

  // ---------- data ----------

  async function fetchFeed(feedId) {
    const ids = await fetch(`${API}/${feedId}.json`).then(r => r.json());
    const top = (ids || []).slice(0, STORY_LIMIT);
    const items = await Promise.all(top.map(id =>
      fetch(`${API}/item/${id}.json`).then(r => r.json()).catch(() => null)
    ));
    return items.filter(Boolean);
  }

  async function fetchItem(id) {
    return fetch(`${API}/item/${id}.json`).then(r => r.json());
  }

  async function fetchComments(item, depth = 0) {
    if (!item || !item.kids || depth >= MAX_COMMENT_DEPTH) return [];
    const children = await Promise.all(item.kids.map(id =>
      fetchItem(id).catch(() => null)
    ));
    const alive = children.filter(c => c && !c.deleted && !c.dead);
    await Promise.all(alive.map(async c => {
      c.childItems = await fetchComments(c, depth + 1);
    }));
    return alive;
  }

  // ---------- login detection ----------

  function detectUser() {
    // HN's logged-in .pagetop has a link like <a href="user?id=foo">foo</a>.
    const links = document.querySelectorAll('.pagetop a');
    for (const a of links) {
      const href = a.getAttribute('href') || '';
      const match = href.match(/^user\?id=([^&]+)/);
      if (match && a.textContent.trim() === match[1]) {
        return match[1];
      }
    }
    return null;
  }

  function extractUserFromHTML(html) {
    const m = html.match(/<a\s+href="user\?id=([^"&]+)"[^>]*>\1<\/a>/i);
    return m ? m[1] : null;
  }

  // ---------- routing ----------

  function parseRoute() {
    const url = new URL(location.href);
    if (url.pathname === '/item' || url.pathname === '/item/') {
      const id = parseInt(url.searchParams.get('id'), 10);
      return { type: 'item', id };
    }
    const feed = PATH_TO_FEED[url.pathname];
    return { type: 'feed', feed: feed || STATE.feed };
  }

  // ---------- shell ----------

  const EMPTY_HTML = `
    <div class="hnc-empty">
      <pre class="hnc-ascii">┌─────────────────────────────┐
│   top  ·  new  ·  best      │
│   ask  ·  show  ·  jobs     │
└─────────────────────────────┘</pre>
      <p class="hnc-empty-cursor">$ select story from index</p>
    </div>
  `;

  function buildShell() {
    document.body.innerHTML = '';
    document.documentElement.setAttribute('data-theme', STATE.theme);

    const shell = document.createElement('div');
    shell.className = 'hnc-shell';
    shell.innerHTML = `
      <aside class="hnc-sidebar">
        <div class="hnc-brand">
          <span class="hnc-brand-mark">hacker news</span>
          <span class="hnc-brand-status" id="hnc-brand-status">READY</span>
        </div>
        <nav class="hnc-feed-nav">
          ${FEEDS.map(f => `
            <a href="${f.path}" class="hnc-feed-link" data-feed="${f.id}">${f.label}</a>
          `).join('')}
        </nav>
        <div class="hnc-story-list" id="hnc-story-list"></div>
        <div class="hnc-sidebar-footer">
          <div class="hnc-toggle" id="hnc-theme-toggle" data-active="${STATE.theme}">
            <button type="button" data-theme-value="light">LIGHT</button>
            <button type="button" data-theme-value="dark">DARK</button>
          </div>
          <div class="hnc-user-status" id="hnc-user-status"></div>
        </div>
      </aside>
      <main class="hnc-canvas" id="hnc-canvas">${EMPTY_HTML}</main>
    `;
    document.body.appendChild(shell);

    renderUserStatus();
    document.documentElement.classList.add('hnc-ready');
  }

  function renderUserStatus() {
    const el = document.getElementById('hnc-user-status');
    if (!el) return;
    if (STATE.user) {
      el.innerHTML = `
        <span class="hnc-user-dot"></span>
        <span class="hnc-user-name">${esc(STATE.user)}</span>
        <button type="button" class="hnc-user-logout" data-action="logout" aria-label="log out" title="log out">⎋</button>
      `;
    } else {
      el.innerHTML = `<button type="button" class="hnc-login-link-btn" data-action="open-login">[ login → ]</button>`;
    }
  }

  function setStatus(text) {
    const el = document.getElementById('hnc-brand-status');
    if (el) el.textContent = text;
  }

  // ---------- sidebar rendering ----------

  function setFeedActive(feedId) {
    document.querySelectorAll('.hnc-feed-link').forEach(a => {
      a.classList.toggle('hnc-feed-active', a.dataset.feed === feedId);
    });
  }

  function renderStoryList() {
    const list = document.getElementById('hnc-story-list');
    if (!list) return;
    if (!STATE.stories.length) {
      list.innerHTML = `<div style="padding:20px;font-family:var(--font-mono);font-size:11px;color:var(--hnc-muted);letter-spacing:0.05em;">loading…</div>`;
      return;
    }
    list.innerHTML = STATE.stories.map((s, i) => {
      const host = hostOf(s.url);
      const isActive = s.id === STATE.currentId;
      return `
        <a class="hnc-story${isActive ? ' hnc-active' : ''}"
           href="/item?id=${s.id}"
           data-id="${s.id}">
          <div class="hnc-story-rank">${String(i + 1).padStart(3, '0')}</div>
          <div class="hnc-story-body">
            <div class="hnc-story-title">${esc(s.title || '')}</div>
            <div class="hnc-story-meta">
              <span class="hnc-score">▲ ${s.score || 0}</span>
              <span class="hnc-sep">·</span>
              <span class="hnc-host">${esc(host)}</span>
              <span class="hnc-sep">·</span>
              <span>${s.descendants || 0} cmt</span>
              <span class="hnc-sep">·</span>
              <span>${timeAgo(s.time)}</span>
            </div>
          </div>
        </a>
      `;
    }).join('');
  }

  // ---------- canvas rendering ----------

  function typeLabel(item) {
    if (item.type === 'job') return 'job';
    if (item.title && item.title.toLowerCase().startsWith('ask hn')) return 'ask';
    if (item.title && item.title.toLowerCase().startsWith('show hn')) return 'show';
    return 'story';
  }

  function replyZoneHTML(item) {
    if (STATE.user) {
      return `
        <form class="hnc-reply-form" data-parent="${item.id}">
          <label class="hnc-reply-form-label">// reply as <span class="hnc-you">${esc(STATE.user)}</span></label>
          <textarea placeholder="type your reply…" rows="4"></textarea>
          <div class="hnc-reply-actions">
            <button type="submit">POST ↵</button>
          </div>
        </form>
      `;
    }
    return `
      <div class="hnc-login-prompt">
        // <button type="button" class="hnc-login-link-btn" data-action="open-login">login</button> to reply
      </div>
    `;
  }

  function updateReplyZone() {
    const zone = document.getElementById('hnc-reply-zone');
    if (!zone || !STATE.currentItem) return;
    zone.innerHTML = replyZoneHTML(STATE.currentItem);
  }

  function renderDetail(item) {
    const canvas = document.getElementById('hnc-canvas');
    if (!canvas) return;
    const host = hostOf(item.url);
    const label = typeLabel(item);

    canvas.innerHTML = `
      <article class="hnc-detail">
        <header class="hnc-detail-header">
          <div class="hnc-breadcrumb">
            ~ <span class="hnc-crumb-slash">/</span> ${label} <span class="hnc-crumb-slash">/</span> ${item.id}
          </div>
          <h1 class="hnc-detail-title">${esc(item.title || '')}</h1>
          <div class="hnc-detail-meta">
            <span class="hnc-score">▲ ${item.score || 0}</span>
            <span class="hnc-sep">·</span>
            <span>by ${esc(item.by || 'anon')}</span>
            <span class="hnc-sep">·</span>
            <span>${timeAgo(item.time)}</span>
            <span class="hnc-sep">·</span>
            <span>${item.descendants || 0} comments</span>
          </div>
          ${item.url ? `
            <a class="hnc-external" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">
              →&nbsp;&nbsp;open original&nbsp;&nbsp;<span class="hnc-ext-host">${esc(host)}</span>
            </a>
          ` : ''}
          ${item.text ? `<div class="hnc-detail-text">${item.text}</div>` : ''}
        </header>
        <div id="hnc-reply-zone">${replyZoneHTML(item)}</div>
        <div class="hnc-comments-header">
          // threads · ${item.descendants || 0}
        </div>
        <section id="hnc-comments">
          <div class="hnc-comments-loading">fetching threads</div>
        </section>
      </article>
    `;
    canvas.scrollTop = 0;
  }

  function renderCommentTree(comments) {
    const el = document.getElementById('hnc-comments');
    if (!el) return;
    if (!comments.length) {
      el.innerHTML = `<div class="hnc-empty-comments">no comments yet</div>`;
      return;
    }
    el.innerHTML = comments.map(c => renderCommentNode(c, 0)).join('');
  }

  function renderCommentNode(c, depth) {
    const children = (c.childItems || []).map(cc => renderCommentNode(cc, depth + 1)).join('');
    const text = c.text
      ? c.text
      : `<span class="hnc-comment-deleted">[removed]</span>`;
    return `
      <div class="hnc-comment" style="--depth:${depth}">
        <div class="hnc-comment-head">
          <span class="hnc-cuser">${esc(c.by || 'anon')}</span>
          <span class="hnc-csep">·</span>
          <span>${timeAgo(c.time)}</span>
        </div>
        <div class="hnc-comment-text">${text}</div>
        ${children}
      </div>
    `;
  }

  // ---------- theme ----------

  function setTheme(theme) {
    STATE.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
    document.documentElement.setAttribute('data-theme', theme);
    const toggle = document.getElementById('hnc-theme-toggle');
    if (toggle) toggle.setAttribute('data-active', theme);
  }

  // ---------- commenting ----------

  async function submitReply(form) {
    const parent = form.dataset.parent;
    const textarea = form.querySelector('textarea');
    const button = form.querySelector('button');
    const text = textarea.value.trim();
    if (!text) return;

    button.disabled = true;
    const original = button.textContent;
    button.textContent = 'POSTING…';

    try {
      const replyPage = await fetch(`/reply?id=${parent}&goto=${encodeURIComponent('item?id=' + parent)}`, {
        credentials: 'include',
      }).then(r => r.text());

      const hmacMatch = replyPage.match(/name="hmac"\s+value="([^"]+)"/);
      if (!hmacMatch) throw new Error('no-hmac');

      const body = new URLSearchParams();
      body.append('parent', parent);
      body.append('goto', `item?id=${parent}`);
      body.append('hmac', hmacMatch[1]);
      body.append('text', text);

      const res = await fetch('/comment', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });

      if (!res.ok && res.status !== 200) throw new Error(`status-${res.status}`);

      textarea.value = '';
      button.textContent = 'POSTED ✓';
      setTimeout(() => { button.textContent = original; button.disabled = false; }, 1200);

      await loadItem(parseInt(parent, 10), true);
    } catch (err) {
      button.textContent = 'FAILED — OPEN HN';
      button.disabled = false;
      button.onclick = () => {
        window.open(`https://news.ycombinator.com/reply?id=${parent}`, '_blank');
      };
    }
  }

  // ---------- login / logout ----------

  function openLoginModal() {
    if (document.getElementById('hnc-login-modal')) return;
    const modal = document.createElement('div');
    modal.className = 'hnc-modal-backdrop';
    modal.id = 'hnc-login-modal';
    modal.innerHTML = `
      <div class="hnc-modal" role="dialog" aria-label="Log in">
        <div class="hnc-modal-header">
          <span class="hnc-modal-title">// login</span>
          <button type="button" class="hnc-modal-close" data-action="close-login">esc</button>
        </div>
        <form class="hnc-login-form" autocomplete="on">
          <label class="hnc-login-label" for="hnc-acct">username</label>
          <input id="hnc-acct" class="hnc-login-input" type="text" name="acct"
                 autocomplete="username" autocapitalize="off" autocorrect="off"
                 spellcheck="false" required />
          <label class="hnc-login-label" for="hnc-pw">password</label>
          <input id="hnc-pw" class="hnc-login-input" type="password" name="pw"
                 autocomplete="current-password" required />
          <div class="hnc-login-error" hidden></div>
          <div class="hnc-login-actions">
            <a class="hnc-login-link" href="https://news.ycombinator.com/forgot"
               target="_blank" rel="noopener">forgot?</a>
            <button type="submit" class="hnc-login-submit">login ↵</button>
          </div>
          <div class="hnc-login-footnote">
            new to hn?&nbsp;&nbsp;<a href="https://news.ycombinator.com/login"
               target="_blank" rel="noopener">create account ↗</a>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(modal);
    setTimeout(() => {
      const firstInput = modal.querySelector('#hnc-acct');
      if (firstInput) firstInput.focus();
    }, 50);
  }

  function closeLoginModal() {
    const modal = document.getElementById('hnc-login-modal');
    if (modal) modal.remove();
  }

  async function submitLogin(form) {
    const acctInput = form.querySelector('[name="acct"]');
    const pwInput = form.querySelector('[name="pw"]');
    const button = form.querySelector('button[type="submit"]');
    const errEl = form.querySelector('.hnc-login-error');
    const acct = acctInput.value.trim();
    const pw = pwInput.value;
    if (!acct || !pw) return;

    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = 'authenticating…';
    errEl.hidden = true;
    errEl.textContent = '';

    try {
      const body = new URLSearchParams();
      body.append('acct', acct);
      body.append('pw', pw);
      body.append('goto', 'news');

      const res = await fetch('/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        redirect: 'follow',
      });
      const text = await res.text();

      if (/Bad\s*login/i.test(text)) {
        throw new Error('// incorrect username or password');
      }
      if (/Validation required|Contact hn@/i.test(text)) {
        throw new Error('// hn is asking for validation — open hn directly');
      }

      // On success HN redirects to /news; scrape the user link as confirmation.
      STATE.user = extractUserFromHTML(text) || acct;
      closeLoginModal();
      renderUserStatus();
      updateReplyZone();
    } catch (err) {
      button.disabled = false;
      button.textContent = originalText;
      errEl.hidden = false;
      errEl.textContent = err.message && err.message.startsWith('//')
        ? err.message
        : '// login failed — try again';
      pwInput.value = '';
      pwInput.focus();
    }
  }

  async function logout() {
    try {
      // Scrape current auth token from a logged-in HN page.
      const html = await fetch('/news', { credentials: 'include' }).then(r => r.text());
      const authMatch = html.match(/href="logout\?auth=([^"&]+)/);
      if (!authMatch) throw new Error('no-auth');
      await fetch(`/logout?auth=${authMatch[1]}&goto=news`, { credentials: 'include' });
      STATE.user = null;
      renderUserStatus();
      updateReplyZone();
    } catch (err) {
      console.error('[HN Cleaner] logout failed', err);
      window.open('https://news.ycombinator.com/logout', '_blank');
    }
  }

  // ---------- loaders ----------

  async function loadFeed(feedId, force = false) {
    if (STATE.feed === feedId && STATE.stories.length && !force) return;
    STATE.feed = feedId;
    localStorage.setItem(FEED_KEY, feedId);
    STATE.feedLoading = true;
    setStatus('LOADING');
    renderStoryList();
    try {
      STATE.stories = await fetchFeed(feedId);
    } catch (err) {
      STATE.stories = [];
      setStatus('ERROR');
      return;
    }
    STATE.feedLoading = false;
    setStatus('READY');
    renderStoryList();
  }

  async function loadItem(id, force = false) {
    STATE.currentId = id;
    renderStoryList();
    if (STATE.currentItem && STATE.currentItem.id === id && !force) {
      renderDetail(STATE.currentItem);
    }
    setStatus('FETCH ITEM');
    const item = await fetchItem(id);
    STATE.currentItem = item;
    renderDetail(item);
    setStatus('FETCH THREADS');
    const comments = await fetchComments(item);
    STATE.currentComments = comments;
    renderCommentTree(comments);
    setStatus('READY');
  }

  // ---------- route ----------

  async function route() {
    const r = parseRoute();
    if (r.type === 'feed') {
      setFeedActive(r.feed);
      STATE.currentId = null;
      STATE.currentItem = null;
      STATE.currentComments = null;
      await loadFeed(r.feed);
      const canvas = document.getElementById('hnc-canvas');
      if (canvas) canvas.innerHTML = EMPTY_HTML;
    } else if (r.type === 'item' && Number.isFinite(r.id)) {
      setFeedActive(STATE.feed);
      if (!STATE.stories.length) {
        loadFeed(STATE.feed);
      }
      await loadItem(r.id);
    }
  }

  // ---------- events ----------

  function wire() {
    document.addEventListener('click', e => {
      // Theme toggle
      const themeBtn = e.target.closest('[data-theme-value]');
      if (themeBtn) {
        e.preventDefault();
        setTheme(themeBtn.dataset.themeValue);
        return;
      }

      // Open login modal
      const openLogin = e.target.closest('[data-action="open-login"]');
      if (openLogin) {
        e.preventDefault();
        openLoginModal();
        return;
      }

      // Close login modal (button)
      const closeLogin = e.target.closest('[data-action="close-login"]');
      if (closeLogin) {
        e.preventDefault();
        closeLoginModal();
        return;
      }

      // Backdrop click (only when exact target is backdrop)
      if (e.target.classList && e.target.classList.contains('hnc-modal-backdrop')) {
        closeLoginModal();
        return;
      }

      // Logout
      const logoutBtn = e.target.closest('[data-action="logout"]');
      if (logoutBtn) {
        e.preventDefault();
        logout();
        return;
      }

      // Feed nav
      const feedLink = e.target.closest('.hnc-feed-link');
      if (feedLink) {
        e.preventDefault();
        const href = feedLink.getAttribute('href');
        history.pushState({}, '', href);
        route();
        return;
      }

      // Story click
      const storyLink = e.target.closest('.hnc-story');
      if (storyLink) {
        e.preventDefault();
        const id = parseInt(storyLink.dataset.id, 10);
        history.pushState({}, '', `/item?id=${id}`);
        route();
        return;
      }
    });

    document.addEventListener('submit', e => {
      const replyForm = e.target.closest('.hnc-reply-form');
      if (replyForm) {
        e.preventDefault();
        submitReply(replyForm);
        return;
      }
      const loginForm = e.target.closest('.hnc-login-form');
      if (loginForm) {
        e.preventDefault();
        submitLogin(loginForm);
        return;
      }
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && document.getElementById('hnc-login-modal')) {
        closeLoginModal();
      }
    });

    window.addEventListener('popstate', route);
  }

  // ---------- init ----------

  async function init() {
    if (!shouldHijack()) return;

    if (document.readyState === 'loading') {
      await new Promise(r => document.addEventListener('DOMContentLoaded', r, { once: true }));
    }
    STATE.user = detectUser();
    document.documentElement.classList.add('hnc-shell-mounted');
    buildShell();
    wire();
    await route();
  }

  init().catch(err => {
    console.error('[HN Cleaner] init failed', err);
    document.documentElement.classList.add('hnc-ready');
  });
})();
