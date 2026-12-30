/* ==========================================================================
   Floating PDF AI Assistant Widget (shared by library fullscreen & /viewer.html)
   Streams grounded answers from POST /api/files/:id/ask
   ========================================================================== */
(function (root) {
  'use strict';

  const MASCOT_SVG = `
    <svg viewBox="0 0 28 28" width="22" height="22" fill="none" aria-hidden="true">
      <rect x="4" y="7" width="20" height="15" rx="7.5" stroke="currentColor" stroke-width="2"/>
      <line x1="14" y1="3" x2="14" y2="7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
      <circle class="fai-spark" cx="14" cy="2.6" r="1.6" fill="currentColor"/>
      <circle class="fai-eye" cx="10.5" cy="14" r="1.5" fill="currentColor"/>
      <circle class="fai-eye" cx="17.5" cy="14" r="1.5" fill="currentColor"/>
      <path d="M11.6 17.5c.7.9 1.5 1.3 2.4 1.3s1.7-.4 2.4-1.3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
    </svg>
  `;

  const KATEX_CSS_URL = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css';
  const KATEX_JS_URL = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js';
  let katexPromise = null;

  function ensureKatexLoaded() {
    if (window.katex && typeof window.katex.renderToString === 'function') {
      return Promise.resolve(true);
    }
    if (katexPromise) return katexPromise;
    katexPromise = new Promise((resolve) => {
      if (!document.querySelector('link[data-fai-katex], link[href*="katex.min.css"]')) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = KATEX_CSS_URL;
        link.crossOrigin = 'anonymous';
        link.setAttribute('data-fai-katex', '1');
        document.head.appendChild(link);
      }
      const existing = document.querySelector('script[src*="katex.min.js"]');
      if (existing) {
        if (window.katex && typeof window.katex.renderToString === 'function') return resolve(true);
        existing.addEventListener('load', () => resolve(Boolean(window.katex)), { once: true });
        existing.addEventListener('error', () => resolve(false), { once: true });
        return;
      }
      const script = document.createElement('script');
      script.src = KATEX_JS_URL;
      script.crossOrigin = 'anonymous';
      script.async = true;
      script.onload = () => resolve(Boolean(window.katex));
      script.onerror = () => resolve(false);
      document.head.appendChild(script);
    });
    return katexPromise;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderMathExpr(expr, displayMode) {
    const trimmed = String(expr || '').trim();
    if (!trimmed) return '';
    if (window.katex && typeof window.katex.renderToString === 'function') {
      try {
        const html = window.katex.renderToString(trimmed, {
          displayMode: Boolean(displayMode),
          throwOnError: false,
          strict: 'ignore',
          trust: false
        });
        return displayMode ? `<div class="fai-math-block">${html}</div>` : `<span class="fai-math-inline">${html}</span>`;
      } catch (_) {}
    }
    const raw = displayMode ? `$$${trimmed}$$` : `$${trimmed}$`;
    return displayMode
      ? `<div class="fai-math-block fai-math-fallback"><code>${escapeHtml(raw)}</code></div>`
      : `<code class="fai-math-fallback">${escapeHtml(raw)}</code>`;
  }

  function formatInlineText(rawText, mathSlots) {
    const inlineCodeSlots = [];
    // Protect inline code first
    let work = String(rawText || '').replace(/`([^`\n]+)`/g, (_, code) => {
      const idx = inlineCodeSlots.length;
      inlineCodeSlots.push(`<code>${escapeHtml(code)}</code>`);
      return `\u0000IC${idx}\u0000`;
    });

    // Extract inline LaTeX \( ... \) and $ ... $ before escaping / markdown rules
    work = work.replace(/\\\(([\s\S]+?)\\\)/g, (_, expr) => {
      const idx = mathSlots.length;
      mathSlots.push({ expr, display: false });
      return `\u0000MT${idx}\u0000`;
    });
    work = work.replace(/(?<!\\)\$(?!\s)((?:\\.|[^$\n])+?)(?<!\s)\$/g, (_, expr) => {
      const idx = mathSlots.length;
      mathSlots.push({ expr, display: false });
      return `\u0000MT${idx}\u0000`;
    });

    // Escape remaining text, then apply lightweight markdown styling
    work = escapeHtml(work)
      .replace(/\*\*\*([^*\n]+)\*\*\*/g, '<strong><em>$1</em></strong>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');

    work = work.replace(/\u0000IC(\d+)\u0000/g, (_, i) => inlineCodeSlots[Number(i)] || '');
    work = work.replace(/\u0000MT(\d+)\u0000/g, (_, i) => {
      const slot = mathSlots[Number(i)];
      return slot ? renderMathExpr(slot.expr, slot.display) : '';
    });
    return work;
  }

  function renderRichMarkdown(text) {
    const normalized = String(text || '').replace(/\r\n?/g, '\n');
    if (!normalized.trim()) return '<p></p>';

    const codeBlockSlots = [];
    const mathSlots = [];

    // 1. Protect fenced code blocks
    let work = normalized.replace(/```([a-zA-Z0-9_#-]*)[ \t]*\n([\s\S]*?)```/g, (_, lang, code) => {
      const idx = codeBlockSlots.length;
      const cleanCode = code.replace(/\n$/, '');
      codeBlockSlots.push(`<pre class="fai-pre"><code>${escapeHtml(cleanCode)}</code></pre>`);
      return `\n\u0000CB${idx}\u0000\n`;
    });

    // 2. Protect display math blocks: $$ ... $$ and \[ ... \]
    work = work.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => {
      const idx = mathSlots.length;
      mathSlots.push({ expr, display: true });
      return `\n\u0000DM${idx}\u0000\n`;
    });
    work = work.replace(/\\\[([\s\S]+?)\\\]/g, (_, expr) => {
      const idx = mathSlots.length;
      mathSlots.push({ expr, display: true });
      return `\n\u0000DM${idx}\u0000\n`;
    });

    const lines = work.split('\n');
    const out = [];
    let listType = null;

    const closeList = () => {
      if (listType) {
        out.push(`</${listType}>`);
        listType = null;
      }
    };

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        closeList();
        continue;
      }

      const codeMatch = trimmed.match(/^\u0000CB(\d+)\u0000$/);
      if (codeMatch) {
        closeList();
        out.push(codeBlockSlots[Number(codeMatch[1])] || '');
        continue;
      }

      const dmMatch = trimmed.match(/^\u0000DM(\d+)\u0000$/);
      if (dmMatch) {
        closeList();
        const slot = mathSlots[Number(dmMatch[1])];
        out.push(slot ? renderMathExpr(slot.expr, true) : '');
        continue;
      }

      const headingMatch = trimmed.match(/^#{1,4}\s+(.*)$/);
      if (headingMatch) {
        closeList();
        out.push(`<p class="fai-h">${formatInlineText(headingMatch[1], mathSlots)}</p>`);
        continue;
      }

      const ulMatch = rawLine.match(/^\s*[-*•]\s+(.*)$/);
      if (ulMatch) {
        if (listType !== 'ul') {
          closeList();
          out.push('<ul>');
          listType = 'ul';
        }
        out.push(`<li>${formatInlineText(ulMatch[1], mathSlots)}</li>`);
        continue;
      }

      const olMatch = rawLine.match(/^\s*\d+[.)]\s+(.*)$/);
      if (olMatch) {
        if (listType !== 'ol') {
          closeList();
          out.push('<ol>');
          listType = 'ol';
        }
        out.push(`<li>${formatInlineText(olMatch[1], mathSlots)}</li>`);
        continue;
      }

      closeList();
      // Handle lines that accidentally contain an embedded display math placeholder
      const withDisplayMath = trimmed.replace(/\u0000DM(\d+)\u0000/g, (_, idx) => {
        const slot = mathSlots[Number(idx)];
        return slot ? renderMathExpr(slot.expr, true) : '';
      });
      if (withDisplayMath !== trimmed) {
        const parts = trimmed.split(/(\u0000DM\d+\u0000)/g);
        for (const part of parts) {
          const m = part.match(/^\u0000DM(\d+)\u0000$/);
          if (m) {
            const slot = mathSlots[Number(m[1])];
            out.push(slot ? renderMathExpr(slot.expr, true) : '');
          } else if (part.trim()) {
            out.push(`<p>${formatInlineText(part.trim(), mathSlots)}</p>`);
          }
        }
      } else {
        out.push(`<p>${formatInlineText(trimmed, mathSlots)}</p>`);
      }
    }

    closeList();
    return out.join('') || '<p></p>';
  }

  function createWidget() {
    if (document.getElementById('fileAiRoot')) return null;

    const rootEl = document.createElement('div');
    rootEl.id = 'fileAiRoot';
    rootEl.className = 'fai-root';
    rootEl.innerHTML = `
      <div class="fai-panel" id="fileAiPanel" role="dialog" aria-label="Ask AI about this file">
        <div class="fai-panel-head">
          <div class="fai-head-left">
            <div class="fai-avatar">${MASCOT_SVG}</div>
            <div class="fai-head-text">
              <p class="fai-title">Ask PDF AI</p>
              <p class="fai-subtitle" id="fileAiDocLabel">Ready to help with this note</p>
            </div>
          </div>
          <div class="fai-head-actions">
            <button type="button" class="fai-icon-btn" id="fileAiClearBtn" title="Clear chat" aria-label="Clear chat">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>
            </button>
            <button type="button" class="fai-icon-btn" id="fileAiCloseBtn" title="Minimize" aria-label="Minimize">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>
        </div>
        <div class="fai-messages" id="fileAiMessages"></div>
        <form class="fai-form" id="fileAiForm">
          <textarea class="fai-input" id="fileAiInput" rows="1" maxlength="2000" placeholder="Ask about this PDF…"></textarea>
          <button type="submit" class="fai-send" id="fileAiSendBtn" aria-label="Send question" title="Send">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
          </button>
        </form>
      </div>
      <button type="button" class="fai-fab" id="fileAiFab" aria-expanded="false" aria-controls="fileAiPanel" title="Ask AI about this PDF">
        <span class="fai-fab-mascot">${MASCOT_SVG}</span>
        <span class="fai-fab-label">Ask AI</span>
        <span class="fai-fab-close-icon">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </span>
      </button>
    `;
    document.body.appendChild(rootEl);

    const els = {
      root: rootEl,
      fab: rootEl.querySelector('#fileAiFab'),
      panel: rootEl.querySelector('#fileAiPanel'),
      docLabel: rootEl.querySelector('#fileAiDocLabel'),
      messages: rootEl.querySelector('#fileAiMessages'),
      form: rootEl.querySelector('#fileAiForm'),
      input: rootEl.querySelector('#fileAiInput'),
      sendBtn: rootEl.querySelector('#fileAiSendBtn'),
      clearBtn: rootEl.querySelector('#fileAiClearBtn'),
      closeBtn: rootEl.querySelector('#fileAiCloseBtn')
    };

    const state = {
      file: null,
      authToken: null,
      isOpen: false,
      isBusy: false,
      history: [],
      abortCtrl: null
    };

    function renderWelcome() {
      const title = state.file ? (state.file.title || state.file.originalName || 'this PDF') : 'this PDF';
      els.messages.innerHTML = `
        <div class="fai-welcome">
          <div class="fai-welcome-badge">${MASCOT_SVG}</div>
          <h4>Hi! Ask me anything</h4>
          <p>I can summarize, explain concepts, or quiz you from <strong>${escapeHtml(title)}</strong>.</p>
          <div class="fai-chips">
            <button type="button" class="fai-chip" data-q="Summarize the key points of this PDF clearly.">Summarize</button>
            <button type="button" class="fai-chip" data-q="List the important formulas or definitions from this PDF.">Key formulas</button>
            <button type="button" class="fai-chip" data-q="Give me 3 short practice questions with answers from this PDF.">Quiz me</button>
            <button type="button" class="fai-chip" data-q="Explain the main topic of this PDF in very simple words.">Explain simply</button>
          </div>
        </div>
      `;
      els.messages.querySelectorAll('.fai-chip').forEach(btn => {
        btn.addEventListener('click', () => {
          const q = btn.getAttribute('data-q');
          if (q) sendQuestion(q);
        });
      });
    }

    function renderAssistantMessage(el, markdown) {
      el.dataset.rawMd = markdown || '';
      el.innerHTML = renderRichMarkdown(markdown);
    }

    function rerenderAssistantMessages() {
      els.messages.querySelectorAll('.fai-msg.assistant[data-raw-md]').forEach((el) => {
        el.innerHTML = renderRichMarkdown(el.dataset.rawMd || '');
      });
    }

    function appendMessage(role, content = '') {
      const welcome = els.messages.querySelector('.fai-welcome');
      if (welcome) welcome.remove();
      const el = document.createElement('div');
      el.className = `fai-msg ${role}`;
      if (role === 'user') {
        el.textContent = content;
      } else if (role === 'assistant' && !content) {
        el.innerHTML = '<div class="fai-typing" aria-label="Thinking"><span></span><span></span><span></span></div>';
      } else {
        renderAssistantMessage(el, content);
      }
      els.messages.appendChild(el);
      els.messages.scrollTop = els.messages.scrollHeight;
      return el;
    }

    function setOpen(open) {
      state.isOpen = Boolean(open);
      els.root.classList.toggle('is-open', state.isOpen);
      els.fab.setAttribute('aria-expanded', state.isOpen ? 'true' : 'false');
      if (state.isOpen) {
        ensureKatexLoaded().then((loaded) => {
          if (loaded) rerenderAssistantMessages();
        });
        setTimeout(() => {
          try { els.input.focus(); } catch (_) {}
        }, 220);
      }
    }

    function setVisible(visible) {
      const show = Boolean(visible && state.file && state.file.id);
      els.root.classList.toggle('is-visible', show);
      if (!show && state.isOpen) {
        setOpen(false);
      }
    }

    function setFile(fileMeta, opts = {}) {
      if (opts.authToken !== undefined) {
        state.authToken = opts.authToken || null;
      }
      const nextId = fileMeta && fileMeta.id ? Number(fileMeta.id) : null;
      const prevId = state.file && state.file.id ? Number(state.file.id) : null;
      if (nextId !== prevId) {
        if (state.abortCtrl) {
          state.abortCtrl.abort();
          state.abortCtrl = null;
        }
        state.isBusy = false;
        els.sendBtn.disabled = false;
        state.history = [];
        state.file = nextId ? {
          id: nextId,
          title: fileMeta.title || fileMeta.originalName || 'PDF Document',
          originalName: fileMeta.originalName || '',
          subject: fileMeta.subject || '',
          chapter: fileMeta.chapter || ''
        } : null;
        els.docLabel.textContent = state.file ? state.file.title : 'Ready to help with this note';
        renderWelcome();
      } else if (state.file && fileMeta) {
        state.file.title = fileMeta.title || state.file.title;
        els.docLabel.textContent = state.file.title;
      }
      if (opts.visible !== undefined) {
        setVisible(opts.visible);
      }
    }

    function autoGrow() {
      els.input.style.height = 'auto';
      els.input.style.height = `${Math.min(els.input.scrollHeight, 92)}px`;
    }

    async function sendQuestion(rawText) {
      const question = String(rawText || '').trim();
      if (!question || state.isBusy || !state.file || !state.file.id) return;

      state.isBusy = true;
      els.sendBtn.disabled = true;
      els.input.value = '';
      autoGrow();

      appendMessage('user', question);
      const botEl = appendMessage('assistant', '');

      const historySnapshot = state.history.slice(-10);
      const ctrl = new AbortController();
      state.abortCtrl = ctrl;

      try {
        const headers = {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream, application/json'
        };
        if (state.authToken) {
          headers.Authorization = `Bearer ${state.authToken}`;
        }

        const res = await fetch(`/api/files/${encodeURIComponent(state.file.id)}/ask`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            question,
            history: historySnapshot,
            stream: true
          }),
          signal: ctrl.signal
        });

        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (!res.ok) {
          const errData = ct.includes('application/json') ? await res.json().catch(() => ({})) : {};
          throw new Error(errData.message || `Could not get an answer (${res.status}).`);
        }

        let fullReply = '';
        if (ct.includes('text/event-stream') && res.body && res.body.getReader) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let eventType = 'message';

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let idx;
            while ((idx = buffer.indexOf('\n\n')) !== -1) {
              const block = buffer.slice(0, idx);
              buffer = buffer.slice(idx + 2);
              let dataStr = '';
              eventType = 'message';
              for (const line of block.split(/\r?\n/)) {
                if (line.startsWith('event:')) eventType = line.slice(6).trim();
                else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
              }
              if (!dataStr) continue;
              let payload;
              try { payload = JSON.parse(dataStr); } catch (_) { continue; }
              if (eventType === 'delta' && payload.text) {
                fullReply += payload.text;
                renderAssistantMessage(botEl, fullReply);
                els.messages.scrollTop = els.messages.scrollHeight;
              } else if (eventType === 'result' && payload.reply) {
                fullReply = payload.reply;
                renderAssistantMessage(botEl, fullReply);
                ensureKatexLoaded().then((loaded) => {
                  if (loaded) renderAssistantMessage(botEl, fullReply);
                });
                els.messages.scrollTop = els.messages.scrollHeight;
              } else if (eventType === 'error') {
                throw new Error(payload.message || 'AI response interrupted.');
              }
            }
          }
        } else {
          const data = await res.json();
          fullReply = data.reply || data.answer || '';
          renderAssistantMessage(botEl, fullReply);
          ensureKatexLoaded().then((loaded) => {
            if (loaded) renderAssistantMessage(botEl, fullReply);
          });
        }

        if (!fullReply.trim()) {
          throw new Error('No answer was returned. Please try again.');
        }

        state.history.push({ role: 'user', content: question });
        state.history.push({ role: 'assistant', content: fullReply });
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        botEl.className = 'fai-msg error';
        botEl.textContent = err.message || 'Something went wrong. Please try again.';
      } finally {
        if (state.abortCtrl === ctrl) state.abortCtrl = null;
        state.isBusy = false;
        els.sendBtn.disabled = false;
      }
    }

    els.fab.addEventListener('click', () => setOpen(!state.isOpen));
    els.closeBtn.addEventListener('click', () => setOpen(false));
    els.clearBtn.addEventListener('click', () => {
      if (state.abortCtrl) {
        state.abortCtrl.abort();
        state.abortCtrl = null;
      }
      state.isBusy = false;
      els.sendBtn.disabled = false;
      state.history = [];
      renderWelcome();
    });
    els.input.addEventListener('input', autoGrow);
    els.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendQuestion(els.input.value);
      }
    });
    els.form.addEventListener('submit', (e) => {
      e.preventDefault();
      sendQuestion(els.input.value);
    });

    renderWelcome();

    return {
      setFile,
      setVisible,
      setOpen,
      isOpen: () => state.isOpen,
      isVisible: () => els.root.classList.contains('is-visible')
    };
  }

  let instance = null;
  function getInstance() {
    if (!instance && typeof document !== 'undefined' && document.body) {
      instance = createWidget();
    }
    return instance;
  }

  root.FileAiWidget = {
    init: getInstance,
    setFile: (file, opts) => { const w = getInstance(); if (w) w.setFile(file, opts); },
    setVisible: (v) => { const w = getInstance(); if (w) w.setVisible(v); },
    setOpen: (o) => { const w = getInstance(); if (w) w.setOpen(o); },
    isOpen: () => { const w = getInstance(); return w ? w.isOpen() : false; }
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', getInstance, { once: true });
    } else {
      getInstance();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
