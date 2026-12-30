/* ==========================================================================
   Floating PDF AI Assistant Widget (shared by library fullscreen & /viewer.html)
   Streams grounded answers from POST /api/files/:id/ask
   ========================================================================== */
(function (root) {
  'use strict';

  const MASCOT_STATES = new Set([
    'idle',
    'writing-question',
    'thinking',
    'generating',
    'answering',
    'success',
    'confused',
    'sleeping'
  ]);

  const STATE_SUBTITLES = {
    'writing-question': 'Reading your question…',
    thinking: 'Thinking…',
    generating: 'Generating answer…',
    answering: 'Answering…',
    success: 'All done!',
    confused: 'Hmm, something went wrong',
    sleeping: 'Sleeping… tap to wake'
  };

  function buildMascotSvg(prefix, svgIdAttr = '') {
    const p = `${prefix}-`;
    const idAttr = svgIdAttr ? ` id="${svgIdAttr}"` : '';
    return `<svg${idAttr} class="ai-mascot state-idle" data-fai-mascot xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320" width="100%" height="100%" role="img" aria-label="Cute Animated AI Mascot" style="--anim-speed:1.00; --shell-top:#ffffff; --shell-bot:#e0f2fe; --shell-stroke:#93c5fd; --accent-1:#38bdf8; --accent-2:#0284c7; --glow:#7dd3fc; --visor-top:#1e293b; --visor-bot:#0f172a; --blush:#fb7185; --sparkle-1:#38bdf8; --sparkle-2:#818cf8;">
  <defs>
    <linearGradient id="${p}shell-grad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="var(--shell-top)" />
      <stop offset="100%" stop-color="var(--shell-bot)" />
    </linearGradient>
    <linearGradient id="${p}accent-grad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="var(--accent-1)" />
      <stop offset="100%" stop-color="var(--accent-2)" />
    </linearGradient>
    <linearGradient id="${p}visor-grad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="var(--visor-top)" />
      <stop offset="100%" stop-color="var(--visor-bot)" />
    </linearGradient>
    <linearGradient id="${p}holo-grad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="var(--accent-1)" stop-opacity="0.32" />
      <stop offset="100%" stop-color="var(--accent-2)" stop-opacity="0.12" />
    </linearGradient>
    <radialGradient id="${p}shadow-grad" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#0f172a" stop-opacity="0.24" />
      <stop offset="100%" stop-color="#0f172a" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="${p}aura-grad" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="var(--glow)" stop-opacity="0.35" />
      <stop offset="70%" stop-color="var(--accent-1)" stop-opacity="0.08" />
      <stop offset="100%" stop-color="var(--accent-1)" stop-opacity="0" />
    </radialGradient>
    <filter id="${p}neon-glow" x="-35%" y="-35%" width="170%" height="170%">
      <feGaussianBlur stdDeviation="2.8" result="blur" />
      <feMerge>
        <feMergeNode in="blur" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
    <clipPath id="${p}visor-clip">
      <rect x="97" y="102" width="126" height="78" rx="34" />
    </clipPath>
  </defs>
  <g>
    <ellipse class="ground-shadow" cx="160" cy="286" rx="58" ry="13" fill="url(#${p}shadow-grad)" />
  </g>
  <g>
    <circle cx="160" cy="155" r="110" fill="url(#${p}aura-grad)" />
    <g class="ambient-sparkle-1">
      <path d="M52 84 L55 92 L63 95 L55 98 L52 106 L49 98 L41 95 L49 92 Z" fill="var(--sparkle-1)" />
    </g>
    <g class="ambient-sparkle-2">
      <path d="M268 96 L271 104 L279 107 L271 110 L268 118 L265 110 L257 107 L265 104 Z" fill="var(--sparkle-2)" />
    </g>
    <g class="ambient-sparkle-3">
      <circle cx="66" cy="210" r="3.5" fill="var(--sparkle-2)" />
    </g>
  </g>
  <g class="bot-float">
    <g class="thruster-glow">
      <ellipse cx="160" cy="252" rx="18" ry="7" fill="var(--accent-1)" opacity="0.45" filter="url(#${p}neon-glow)" />
      <ellipse cx="160" cy="250" rx="9" ry="4" fill="#ffffff" opacity="0.85" />
    </g>
    <g>
      <rect x="114" y="186" width="92" height="62" rx="31" fill="url(#${p}shell-grad)" stroke="var(--shell-stroke)" stroke-width="2.5" />
      <circle cx="160" cy="217" r="13" fill="var(--visor-bot)" opacity="0.85" />
      <circle class="chest-core" cx="160" cy="217" r="8.5" fill="url(#${p}accent-grad)" filter="url(#${p}neon-glow)" />
      <circle cx="157.5" cy="214.5" r="2.6" fill="#ffffff" opacity="0.9" />
    </g>
    <g class="head-group">
      <g class="antenna-group">
        <path d="M160 86 L160 58" stroke="var(--shell-stroke)" stroke-width="5.5" stroke-linecap="round" />
        <g class="antenna-orb">
          <circle cx="160" cy="48" r="11" fill="url(#${p}accent-grad)" filter="url(#${p}neon-glow)" />
          <circle cx="156.5" cy="44.5" r="3.2" fill="#ffffff" opacity="0.9" />
        </g>
      </g>
      <g>
        <rect x="70" y="116" width="18" height="44" rx="9" fill="url(#${p}accent-grad)" />
        <rect x="74" y="126" width="4" height="24" rx="2" fill="#ffffff" opacity="0.45" />
        <rect x="232" y="116" width="18" height="44" rx="9" fill="url(#${p}accent-grad)" />
        <rect x="242" y="126" width="4" height="24" rx="2" fill="#ffffff" opacity="0.45" />
      </g>
      <rect x="84" y="84" width="152" height="112" rx="50" fill="url(#${p}shell-grad)" stroke="var(--shell-stroke)" stroke-width="2.5" />
      <path d="M118 94 Q160 88 202 94" fill="none" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round" opacity="0.85" />
      <rect x="97" y="102" width="126" height="78" rx="34" fill="url(#${p}visor-grad)" />
      <path d="M116 106 L144 106 L124 134 L104 134 Z" fill="#ffffff" opacity="0.07" />
      <g clip-path="url(#${p}visor-clip)">
        <rect class="visor-scan-beam" x="150" y="100" width="18" height="84" fill="var(--accent-1)" opacity="0" filter="url(#${p}neon-glow)" />
      </g>
      <g class="blush-group">
        <ellipse cx="112" cy="154" rx="8.5" ry="4.5" fill="var(--blush)" opacity="0.55" />
        <ellipse cx="208" cy="154" rx="8.5" ry="4.5" fill="var(--blush)" opacity="0.55" />
      </g>
      <g class="face-layer eyes-normal" filter="url(#${p}neon-glow)">
        <rect x="122" y="122" width="18" height="25" rx="9" fill="var(--accent-1)" />
        <circle cx="127" cy="129" r="3.4" fill="#ffffff" opacity="0.95" />
        <rect x="180" y="122" width="18" height="25" rx="9" fill="var(--accent-1)" />
        <circle cx="185" cy="129" r="3.4" fill="#ffffff" opacity="0.95" />
      </g>
      <g class="face-layer eyes-reading" filter="url(#${p}neon-glow)">
        <g class="read-pupils">
          <rect x="122" y="126" width="18" height="19" rx="8" fill="var(--accent-1)" />
          <circle cx="128" cy="132" r="3" fill="#ffffff" />
          <rect x="180" y="126" width="18" height="19" rx="8" fill="var(--accent-1)" />
          <circle cx="186" cy="132" r="3" fill="#ffffff" />
        </g>
      </g>
      <g class="face-layer eyes-thinking" filter="url(#${p}neon-glow)">
        <circle cx="132" cy="130" r="9.5" fill="var(--accent-1)" />
        <circle cx="135" cy="126" r="3" fill="#ffffff" />
        <circle cx="190" cy="130" r="9.5" fill="var(--accent-1)" />
        <circle cx="193" cy="126" r="3" fill="#ffffff" />
      </g>
      <g class="face-layer eyes-happy" filter="url(#${p}neon-glow)">
        <path d="M119 138 Q131 122 143 138" fill="none" stroke="var(--accent-1)" stroke-width="5" stroke-linecap="round" />
        <path d="M177 138 Q189 122 201 138" fill="none" stroke="var(--accent-1)" stroke-width="5" stroke-linecap="round" />
      </g>
      <g class="face-layer eyes-confused" filter="url(#${p}neon-glow)">
        <circle cx="131" cy="134" r="11" fill="var(--accent-1)" />
        <circle cx="134" cy="130" r="3.5" fill="#ffffff" />
        <rect x="180" y="131" width="18" height="8" rx="4" fill="var(--accent-1)" />
      </g>
      <g class="face-layer eyes-sleeping">
        <path d="M120 136 Q131 144 142 136" fill="none" stroke="var(--accent-1)" stroke-width="4" stroke-linecap="round" opacity="0.85" />
        <path d="M178 136 Q189 144 200 136" fill="none" stroke="var(--accent-1)" stroke-width="4" stroke-linecap="round" opacity="0.85" />
      </g>
      <g class="face-layer mouth-smile" filter="url(#${p}neon-glow)">
        <path d="M148 156 Q160 166 172 156" fill="none" stroke="var(--accent-1)" stroke-width="3.8" stroke-linecap="round" />
      </g>
      <g class="face-layer mouth-eq" filter="url(#${p}neon-glow)">
        <rect class="eq-1" x="142" y="152" width="4" height="14" rx="2" fill="var(--accent-1)" />
        <rect class="eq-2" x="150" y="149" width="4" height="20" rx="2" fill="var(--accent-1)" />
        <rect class="eq-3" x="158" y="147" width="4" height="24" rx="2" fill="#ffffff" />
        <rect class="eq-4" x="166" y="149" width="4" height="20" rx="2" fill="var(--accent-1)" />
        <rect class="eq-5" x="174" y="152" width="4" height="14" rx="2" fill="var(--accent-1)" />
      </g>
      <g class="face-layer mouth-o" filter="url(#${p}neon-glow)">
        <circle cx="160" cy="158" r="5" fill="none" stroke="var(--accent-1)" stroke-width="3.2" />
      </g>
      <g class="face-layer mouth-wavy" filter="url(#${p}neon-glow)">
        <path d="M147 159 Q153 154 160 159 T173 159" fill="none" stroke="var(--accent-1)" stroke-width="3.4" stroke-linecap="round" />
      </g>
      <g class="face-layer mouth-sleep">
        <path d="M155 158 Q160 162 165 158" fill="none" stroke="var(--accent-1)" stroke-width="3" stroke-linecap="round" opacity="0.75" />
      </g>
    </g>
    <g>
      <g class="hand-left">
        <rect x="74" y="192" width="24" height="38" rx="12" fill="url(#${p}shell-grad)" stroke="var(--shell-stroke)" stroke-width="2.5" />
        <circle cx="86" cy="204" r="3" fill="var(--accent-1)" opacity="0.7" />
      </g>
      <g class="hand-right">
        <rect x="222" y="192" width="24" height="38" rx="12" fill="url(#${p}shell-grad)" stroke="var(--shell-stroke)" stroke-width="2.5" />
        <circle cx="234" cy="204" r="3" fill="var(--accent-1)" opacity="0.7" />
      </g>
    </g>
  </g>
  <g>
    <g class="prop-layer prop-writing-question">
      <path class="ear-wave" d="M62 126 Q54 138 62 150" fill="none" stroke="var(--accent-1)" stroke-width="2.5" stroke-linecap="round" />
      <rect x="218" y="42" width="70" height="36" rx="14" fill="url(#${p}holo-grad)" stroke="var(--accent-1)" stroke-width="2" />
      <circle class="typing-dot-1" cx="238" cy="60" r="4" fill="var(--accent-1)" filter="url(#${p}neon-glow)" />
      <circle class="typing-dot-2" cx="253" cy="60" r="4" fill="var(--accent-1)" filter="url(#${p}neon-glow)" />
      <circle class="typing-dot-3" cx="268" cy="60" r="4" fill="var(--accent-1)" filter="url(#${p}neon-glow)" />
      <g class="stylus-pen">
        <rect x="242" y="162" width="8" height="34" rx="4" fill="url(#${p}accent-grad)" transform="rotate(32 246 179)" filter="url(#${p}neon-glow)" />
        <circle cx="236" cy="194" r="2.5" fill="#ffffff" />
      </g>
    </g>
    <g class="prop-layer prop-thinking">
      <g class="neural-ring-1">
        <ellipse cx="160" cy="48" rx="42" ry="13" fill="none" stroke="var(--accent-1)" stroke-width="2" stroke-dasharray="14 8" opacity="0.85" />
        <circle cx="202" cy="48" r="4" fill="var(--sparkle-1)" filter="url(#${p}neon-glow)" />
      </g>
      <g class="neural-ring-2">
        <ellipse cx="160" cy="48" rx="30" ry="9" fill="none" stroke="var(--sparkle-2)" stroke-width="1.8" stroke-dasharray="8 6" opacity="0.8" />
        <circle cx="130" cy="48" r="3.5" fill="var(--sparkle-2)" filter="url(#${p}neon-glow)" />
      </g>
    </g>
    <g class="prop-layer prop-generating">
      <path d="M98 228 L222 228 L236 260 L84 260 Z" fill="url(#${p}holo-grad)" stroke="var(--accent-1)" stroke-width="2" />
      <rect class="key-1" x="108" y="236" width="18" height="6" rx="3" fill="var(--accent-1)" />
      <rect class="key-2" x="132" y="236" width="22" height="6" rx="3" fill="#ffffff" />
      <rect class="key-3" x="160" y="236" width="22" height="6" rx="3" fill="var(--accent-1)" />
      <rect class="key-4" x="188" y="236" width="18" height="6" rx="3" fill="var(--sparkle-2)" />
      <rect class="key-2" x="116" y="247" width="88" height="6" rx="3" fill="var(--accent-1)" opacity="0.8" />
      <rect class="code-spark-1" x="116" y="212" width="14" height="4" rx="2" fill="var(--accent-1)" filter="url(#${p}neon-glow)" />
      <rect class="code-spark-2" x="156" y="206" width="18" height="4" rx="2" fill="#ffffff" filter="url(#${p}neon-glow)" />
      <rect class="code-spark-3" x="192" y="214" width="12" height="4" rx="2" fill="var(--sparkle-2)" filter="url(#${p}neon-glow)" />
    </g>
    <g class="prop-layer prop-answering">
      <path class="voice-wave-1" d="M254 118 Q272 138 254 158" fill="none" stroke="var(--accent-1)" stroke-width="3" stroke-linecap="round" />
      <path class="voice-wave-2" d="M266 110 Q288 138 266 166" fill="none" stroke="var(--sparkle-2)" stroke-width="2.5" stroke-linecap="round" />
      <g class="answer-card">
        <rect x="26" y="76" width="56" height="42" rx="12" fill="url(#${p}holo-grad)" stroke="var(--accent-1)" stroke-width="2" />
        <rect x="36" y="88" width="32" height="4" rx="2" fill="var(--accent-1)" />
        <rect x="36" y="97" width="24" height="4" rx="2" fill="#ffffff" opacity="0.85" />
        <rect x="36" y="106" width="36" height="4" rx="2" fill="var(--sparkle-2)" />
      </g>
    </g>
    <g class="prop-layer prop-success">
      <g class="success-badge">
        <circle cx="248" cy="68" r="20" fill="#10b981" filter="url(#${p}neon-glow)" />
        <path d="M239 68 L245 74 L258 61" fill="none" stroke="#ffffff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" />
      </g>
      <path class="confetti-1" d="M72 64 L76 72 L84 76 L76 80 L72 88 L68 80 L60 76 L68 72 Z" fill="#fbbf24" />
      <circle class="confetti-2" cx="256" cy="140" r="5" fill="var(--accent-1)" />
      <rect class="confetti-3" x="54" y="130" width="9" height="9" rx="2" fill="#ec4899" />
    </g>
    <g class="prop-layer prop-confused">
      <text class="glyph-q" x="242" y="84" font-family="Inter, sans-serif" font-weight="800" font-size="34" fill="#f59e0b" filter="url(#${p}neon-glow)">?</text>
      <text class="glyph-q" x="54" y="96" font-family="Inter, sans-serif" font-weight="800" font-size="26" fill="var(--accent-1)" opacity="0.85">!</text>
      <path class="sweat-drop" d="M214 102 Q220 112 220 116 A6 6 0 1 1 208 116 Q208 112 214 102 Z" fill="#38bdf8" />
    </g>
    <g class="prop-layer prop-sleeping">
      <text class="zzz-1" x="224" y="94" font-family="Inter, sans-serif" font-weight="800" font-size="24" fill="var(--accent-1)">Z</text>
      <text class="zzz-2" x="242" y="76" font-family="Inter, sans-serif" font-weight="700" font-size="18" fill="var(--sparkle-2)">z</text>
      <text class="zzz-3" x="256" y="60" font-family="Inter, sans-serif" font-weight="700" font-size="14" fill="var(--accent-1)">z</text>
    </g>
  </g>
</svg>`;
  }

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
      } catch (_) { }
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
      <div class="fai-panel" id="fileAiPanel" role="dialog" aria-label="AI chat">
        <div class="fai-mascot-stage">
          <button type="button" class="fai-mascot-toggle" id="fileAiMascotBtn" aria-label="Minimize AI chat">
            ${buildMascotSvg('fai-hdr', 'ai-mascot-svg')}
          </button>
          <div class="fai-stage-tools">
            <button type="button" class="fai-mini-btn fai-mini-reset" id="fileAiClearBtn" title="New chat" aria-label="New chat">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/></svg>
            </button>
            <button type="button" class="fai-mini-btn" id="fileAiCloseBtn" aria-label="Close AI chat">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>
        </div>
        <div class="fai-bubble-shell" id="fileAiBubbleShell">
          <svg class="fai-bubble-tail" viewBox="0 0 28 12" width="28" height="12" aria-hidden="true">
            <path class="fai-bubble-tail-fill" d="M1 12 C7 11.5 10.2 1.8 14 1.8 C17.8 1.8 21 11.5 27 12 Z"/>
            <path class="fai-bubble-tail-stroke" d="M1 11.2 C7 10.8 10.2 1.8 14 1.8 C17.8 1.8 21 10.8 27 11.2" fill="none" stroke-width="1.5" stroke-linecap="round"/>
          </svg>
          <div class="fai-messages" id="fileAiMessages"></div>
        </div>
        <form class="fai-form" id="fileAiForm">
          <textarea class="fai-input" id="fileAiInput" rows="1" maxlength="2000" placeholder="Ask anything…" aria-label="Message"></textarea>
          <button type="submit" class="fai-send" id="fileAiSendBtn" aria-label="Send message">
            <svg class="fai-send-arrow" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="6 11 12 5 18 11"/></svg>
            <svg class="fai-send-stop" viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="3"/></svg>
          </button>
        </form>
      </div>
      <button type="button" class="fai-fab" id="fileAiFab" aria-expanded="false" aria-controls="fileAiPanel" aria-label="Open AI chat">
        <span class="fai-fab-mascot">${buildMascotSvg('fai-fab')}</span>
      </button>
    `;
    document.body.appendChild(rootEl);

    const els = {
      root: rootEl,
      fab: rootEl.querySelector('#fileAiFab'),
      panel: rootEl.querySelector('#fileAiPanel'),
      mascotBtn: rootEl.querySelector('#fileAiMascotBtn'),
      bubbleShell: rootEl.querySelector('#fileAiBubbleShell'),
      messages: rootEl.querySelector('#fileAiMessages'),
      form: rootEl.querySelector('#fileAiForm'),
      input: rootEl.querySelector('#fileAiInput'),
      sendBtn: rootEl.querySelector('#fileAiSendBtn'),
      clearBtn: rootEl.querySelector('#fileAiClearBtn'),
      closeBtn: rootEl.querySelector('#fileAiCloseBtn')
    };

    const POS_KEY = 'fai_pos_v1';

    function loadSavedPos() {
      const mobile = window.innerWidth <= 640;
      const fallback = { right: mobile ? 12 : 18, bottom: mobile ? 14 : 18 };
      try {
        const raw = localStorage.getItem(POS_KEY);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        if (typeof parsed.right === 'number' && Number.isFinite(parsed.right) &&
          typeof parsed.bottom === 'number' && Number.isFinite(parsed.bottom)) {
          return { right: Math.max(8, parsed.right), bottom: Math.max(8, parsed.bottom) };
        }
      } catch (_) { }
      return fallback;
    }

    function savePos(pos) {
      try {
        localStorage.setItem(POS_KEY, JSON.stringify({
          right: Math.round(pos.right),
          bottom: Math.round(pos.bottom)
        }));
      } catch (_) { }
    }

    const state = {
      file: null,
      authToken: null,
      isOpen: false,
      isBusy: false,
      history: [],
      abortCtrl: null,
      activeTyper: null,
      mascotState: 'idle',
      revertTimer: null,
      sleepTimer: null,
      answerTimer: null,
      pos: loadSavedPos()
    };

    function getViewportBox() {
      const vv = window.visualViewport;
      if (vv && vv.width > 0 && vv.height > 0) {
        return {
          left: vv.offsetLeft || 0,
          top: vv.offsetTop || 0,
          width: vv.width,
          height: vv.height,
          scale: Math.max(0.5, vv.scale || 1)
        };
      }
      return { left: 0, top: 0, width: window.innerWidth || 1280, height: window.innerHeight || 800, scale: 1 };
    }

    let syncRaf = 0;

    /* Pin widget at constant 1x visual size inside visualViewport regardless of page zoom */
    function flushPosition() {
      syncRaf = 0;
      const vb = getViewportBox();
      const s = vb.scale;
      const visW = vb.width * s;
      const visH = vb.height * s;
      const elW = els.root.offsetWidth || (state.isOpen ? Math.min(360, visW - 24) : (visW <= 640 ? 100 : 128));
      const elH = els.root.offsetHeight || (state.isOpen ? 220 : (visW <= 640 ? 100 : 128));
      const pad = 8;

      const maxRight = Math.max(pad, visW - elW - pad);
      const maxBottom = Math.max(pad, visH - elH - pad);
      const rightPx = Math.max(pad, Math.min(maxRight, state.pos.right));
      const bottomPx = Math.max(pad, Math.min(maxBottom, state.pos.bottom));

      const layoutX = vb.left + (visW - rightPx - elW) / s;
      const layoutY = vb.top + (visH - bottomPx - elH) / s;

      els.root.style.transform = `translate3d(${layoutX}px, ${layoutY}px, 0) scale(${1 / s})`;
    }

    function syncPosition() {
      if (!syncRaf) syncRaf = requestAnimationFrame(flushPosition);
    }

    function makeDraggable(handleEl, onTap) {
      let pointerId = null;
      let startX = 0;
      let startY = 0;
      let startRight = 0;
      let startBottom = 0;
      let moved = false;
      let suppressClick = false;

      function onMove(e) {
        if (pointerId === null || e.pointerId !== pointerId) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!moved && Math.hypot(dx, dy) > 6) {
          moved = true;
          els.root.classList.add('is-dragging');
        }
        if (!moved) return;
        const vb = getViewportBox();
        const s = vb.scale;
        const elW = els.root.offsetWidth || 128;
        const elH = els.root.offsetHeight || 128;
        const visW = vb.width * s;
        const visH = vb.height * s;
        state.pos.right = Math.max(8, Math.min(Math.max(8, visW - elW - 8), startRight - dx * s));
        state.pos.bottom = Math.max(8, Math.min(Math.max(8, visH - elH - 8), startBottom - dy * s));
        flushPosition();
      }

      function endDrag(e) {
        if (pointerId === null || (e && e.pointerId !== pointerId)) return;
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', endDrag, true);
        window.removeEventListener('pointercancel', endDrag, true);
        document.body.classList.remove('fai-is-dragging');
        try { handleEl.releasePointerCapture(pointerId); } catch (_) { }
        const wasMoved = moved;
        pointerId = null;
        moved = false;
        els.root.classList.remove('is-dragging');
        if (wasMoved) {
          suppressClick = true;
          savePos(state.pos);
          setTimeout(() => { suppressClick = false; }, 120);
        }
      }

      handleEl.addEventListener('pointerdown', (e) => {
        if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
        if (e.pointerType === 'mouse') e.preventDefault();
        touchWidgetActivity();
        pointerId = e.pointerId;
        startX = e.clientX;
        startY = e.clientY;
        const vb = getViewportBox();
        const s = vb.scale;
        const elW = els.root.offsetWidth || 128;
        const elH = els.root.offsetHeight || 128;
        const visW = vb.width * s;
        const visH = vb.height * s;
        startRight = Math.max(8, Math.min(Math.max(8, visW - elW - 8), state.pos.right));
        startBottom = Math.max(8, Math.min(Math.max(8, visH - elH - 8), state.pos.bottom));
        moved = false;
        document.body.classList.add('fai-is-dragging');
        window.addEventListener('pointermove', onMove, true);
        window.addEventListener('pointerup', endDrag, true);
        window.addEventListener('pointercancel', endDrag, true);
        try { handleEl.setPointerCapture(pointerId); } catch (_) { }
      });

      handleEl.addEventListener('click', (e) => {
        if (suppressClick) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        onTap();
      });
    }

    function updateSubtitleForState() {
      // Minimalist UI has no visible title/subtitle text; reflect state via aria-label only.
      const label = STATE_SUBTITLES[state.mascotState] || 'AI chat';
      els.mascotBtn.setAttribute('aria-label', `${label} — click to minimize`);
    }

    function syncInputState() {
      const hasText = els.input.value.trim().length > 0;
      els.form.classList.toggle('has-text', hasText);
    }

    function clearTimer(key) {
      if (state[key]) {
        clearTimeout(state[key]);
        state[key] = null;
      }
    }

    const SLEEP_IDLE_MS = 30000;

    function scheduleSleep() {
      clearTimer('sleepTimer');
      if (!els.root.classList.contains('is-visible')) return;
      if (state.isBusy || state.mascotState === 'success' || state.mascotState === 'confused' || state.mascotState === 'sleeping') return;
      state.sleepTimer = setTimeout(() => {
        if (!state.isBusy && els.root.classList.contains('is-visible')) {
          setMascotState('sleeping');
        }
      }, SLEEP_IDLE_MS);
    }

    function setMascotState(nextState, { autoRevertMs = 0 } = {}) {
      const safeState = MASCOT_STATES.has(nextState) ? nextState : 'idle';
      state.mascotState = safeState;
      clearTimer('revertTimer');
      els.root.querySelectorAll('[data-fai-mascot]').forEach((svg) => {
        svg.className.baseVal = `ai-mascot state-${safeState}`;
      });
      els.bubbleShell.classList.toggle('is-confused', safeState === 'confused');
      updateSubtitleForState();
      if (autoRevertMs > 0) {
        state.revertTimer = setTimeout(() => {
          if (state.isBusy) return;
          setMascotState(els.input.value.trim() ? 'writing-question' : 'idle');
        }, autoRevertMs);
      }
      if (safeState === 'idle' || safeState === 'writing-question') {
        scheduleSleep();
      } else {
        clearTimer('sleepTimer');
      }
    }

    function touchWidgetActivity() {
      if (state.isBusy) return;
      if (state.mascotState === 'sleeping') {
        setMascotState(els.input.value.trim() ? 'writing-question' : 'idle');
      } else if (state.mascotState === 'idle' || state.mascotState === 'writing-question') {
        scheduleSleep();
      }
    }

    const wakeFromSleep = touchWidgetActivity;

    function renderWelcome() {
      els.messages.innerHTML = '';
      els.messages.classList.remove('has-messages');
      els.bubbleShell.classList.remove('has-messages');
      els.panel.classList.remove('has-messages');
      requestAnimationFrame(syncPosition);
    }

    function renderAssistantMessage(el, markdown, { showCaret = false } = {}) {
      el.dataset.rawMd = markdown || '';
      el.innerHTML = renderRichMarkdown(markdown);
      el.classList.toggle('is-streaming', Boolean(showCaret));
      if (showCaret) {
        const caret = document.createElement('span');
        caret.className = 'fai-stream-caret';
        caret.setAttribute('aria-hidden', 'true');
        const target = el.querySelector('p:last-child, li:last-child');
        if (target && target === el.lastElementChild) {
          target.appendChild(caret);
        } else {
          el.appendChild(caret);
        }
      }
    }

    function nextTypeStep(target, cursor, allowPartialMath) {
      if (cursor >= target.length) return cursor;
      const rest = target.slice(cursor);
      if (!allowPartialMath) {
        if (rest.startsWith('$$')) {
          const close = target.indexOf('$$', cursor + 2);
          return close !== -1 ? close + 2 : cursor;
        }
        if (rest.startsWith('\\[')) {
          const close = target.indexOf('\\]', cursor + 2);
          return close !== -1 ? close + 2 : cursor;
        }
        if (rest.startsWith('\\(')) {
          const close = target.indexOf('\\)', cursor + 2);
          return close !== -1 ? close + 2 : cursor;
        }
        if (rest.startsWith('$') && rest.length > 1 && !/\s/.test(rest[1])) {
          const close = target.indexOf('$', cursor + 1);
          const nl = target.indexOf('\n', cursor + 1);
          if (close !== -1 && (nl === -1 || close < nl)) return close + 1;
          if (nl === -1) return cursor;
        }
      }
      const remaining = target.length - cursor;
      const maxStep = remaining > 220 ? 6 : remaining > 90 ? 4 : remaining > 35 ? 2 : 1;
      let end = Math.min(target.length, cursor + maxStep);
      if (!allowPartialMath && end > cursor + 1) {
        const ahead = target.slice(cursor + 1, end);
        const mathPos = ahead.search(/\$|\\\(|\\\[/);
        if (mathPos !== -1) end = cursor + 1 + mathPos;
      }
      return end;
    }

    function createStreamTyper(el) {
      const reduced = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      let targetText = '';
      let cursor = 0;
      let timer = null;
      let sourceDone = false;
      let stopped = false;
      let resolveDone = null;
      const finished = new Promise((r) => { resolveDone = r; });

      function complete() {
        if (timer) { clearTimeout(timer); timer = null; }
        renderAssistantMessage(el, targetText, { showCaret: false });
        el.classList.remove('is-streaming');
        if (resolveDone) { const r = resolveDone; resolveDone = null; r(true); }
      }

      function tick() {
        timer = null;
        if (stopped) return;
        if (reduced) {
          if (sourceDone) complete();
          else if (targetText) {
            cursor = targetText.length;
            renderAssistantMessage(el, targetText, { showCaret: false });
            els.messages.scrollTop = els.messages.scrollHeight;
          }
          return;
        }
        const next = nextTypeStep(targetText, cursor, sourceDone);
        if (next > cursor) {
          cursor = next;
          renderAssistantMessage(el, targetText.slice(0, cursor), { showCaret: true });
          els.messages.scrollTop = els.messages.scrollHeight;
        } else if (sourceDone) {
          complete();
          return;
        }
        if (cursor >= targetText.length) {
          if (sourceDone) complete();
          return;
        }
        const remaining = targetText.length - cursor;
        const delay = remaining > 160 ? 18 : remaining > 50 ? 24 : 32;
        timer = setTimeout(tick, delay);
      }

      function schedule() {
        if (stopped || timer) return;
        timer = setTimeout(tick, 0);
      }

      return {
        setTarget(nextText) {
          if (stopped) return;
          targetText = String(nextText || '');
          schedule();
        },
        finish() {
          if (stopped) return finished;
          sourceDone = true;
          schedule();
          return finished;
        },
        stop() {
          if (stopped) return;
          stopped = true;
          if (timer) { clearTimeout(timer); timer = null; }
          el.classList.remove('is-streaming');
          if (cursor > 0) {
            renderAssistantMessage(el, targetText.slice(0, cursor), { showCaret: false });
          } else {
            el.innerHTML = '';
          }
          if (resolveDone) { const r = resolveDone; resolveDone = null; r(false); }
        },
        getShownText: () => targetText.slice(0, cursor),
        finished
      };
    }

    function stopActiveTyper() {
      if (state.activeTyper) {
        state.activeTyper.stop();
        state.activeTyper = null;
      }
    }

    function rerenderAssistantMessages() {
      els.messages.querySelectorAll('.fai-msg.assistant[data-raw-md]').forEach((el) => {
        const showCaret = el.classList.contains('is-streaming');
        renderAssistantMessage(el, el.dataset.rawMd || '', { showCaret });
      });
    }

    function appendMessage(role, content = '') {
      els.messages.classList.add('has-messages');
      els.bubbleShell.classList.add('has-messages');
      els.panel.classList.add('has-messages');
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
      requestAnimationFrame(syncPosition);
      return el;
    }

    function setOpen(open) {
      state.isOpen = Boolean(open);
      els.root.classList.toggle('is-open', state.isOpen);
      els.fab.setAttribute('aria-expanded', state.isOpen ? 'true' : 'false');
      syncPosition();
      requestAnimationFrame(syncPosition);
      if (state.isOpen) {
        wakeFromSleep();
        ensureKatexLoaded().then((loaded) => {
          if (loaded) rerenderAssistantMessages();
        });
        setTimeout(() => {
          syncPosition();
          try { els.input.focus(); } catch (_) { }
        }, 120);
      } else if (!state.isBusy) {
        scheduleSleep();
      }
    }

    function setVisible(visible) {
      const show = Boolean(visible && state.file && state.file.id);
      els.root.classList.toggle('is-visible', show);
      if (show) {
        syncPosition();
        requestAnimationFrame(syncPosition);
        touchWidgetActivity();
      } else {
        clearTimer('sleepTimer');
        clearTimer('revertTimer');
        if (state.isOpen) setOpen(false);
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
        stopActiveTyper();
        setBusyUI(false);
        clearTimer('answerTimer');
        state.history = [];
        state.file = nextId ? {
          id: nextId,
          title: fileMeta.title || fileMeta.originalName || 'PDF Document',
          originalName: fileMeta.originalName || '',
          subject: fileMeta.subject || '',
          chapter: fileMeta.chapter || ''
        } : null;
        setMascotState('idle');
        renderWelcome();
      } else if (state.file && fileMeta) {
        state.file.title = fileMeta.title || state.file.title;
        updateSubtitleForState();
      }
      if (opts.visible !== undefined) {
        setVisible(opts.visible);
      }
    }

    function setBusyUI(busy) {
      state.isBusy = Boolean(busy);
      els.form.classList.toggle('is-busy', state.isBusy);
      els.sendBtn.disabled = false;
      els.sendBtn.setAttribute('aria-label', state.isBusy ? 'Stop generating' : 'Send message');
    }

    function autoGrow() {
      els.input.style.setProperty('height', '42px', 'important');
      const nextH = Math.min(Math.max(els.input.scrollHeight, 42), 112);
      els.input.style.setProperty('height', `${nextH}px`, 'important');
      els.input.style.setProperty('overflow-y', els.input.scrollHeight > 112 ? 'auto' : 'hidden', 'important');
    }

    async function sendQuestion(rawText) {
      const question = String(rawText || '').trim();
      if (!question || state.isBusy || !state.file || !state.file.id) return;

      setBusyUI(true);
      els.input.value = '';
      syncInputState();
      autoGrow();
      clearTimer('answerTimer');
      setMascotState('thinking');

      appendMessage('user', question);
      const botEl = appendMessage('assistant', '');

      const historySnapshot = state.history.slice(-10);
      const ctrl = new AbortController();
      state.abortCtrl = ctrl;
      stopActiveTyper();
      const typer = createStreamTyper(botEl);
      state.activeTyper = typer;
      let sawFirstDelta = false;
      let deltaCount = 0;

      function onFirstText() {
        if (!sawFirstDelta) {
          sawFirstDelta = true;
          ensureKatexLoaded().then((loaded) => {
            if (loaded && !ctrl.signal.aborted) rerenderAssistantMessages();
          });
          setMascotState('generating');
          state.answerTimer = setTimeout(() => {
            if (state.isBusy) setMascotState('answering');
          }, 650);
        }
      }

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
                deltaCount += 1;
                onFirstText();
                if (deltaCount >= 4 && state.mascotState === 'generating') {
                  clearTimer('answerTimer');
                  setMascotState('answering');
                }
                fullReply += payload.text;
                typer.setTarget(fullReply);
              } else if (eventType === 'result' && payload.reply) {
                onFirstText();
                fullReply = payload.reply;
                typer.setTarget(fullReply);
              } else if (eventType === 'error') {
                throw new Error(payload.message || 'AI response interrupted.');
              }
            }
          }
        } else {
          const data = await res.json();
          fullReply = data.reply || data.answer || '';
          if (fullReply) {
            onFirstText();
            typer.setTarget(fullReply);
          }
        }

        if (!fullReply.trim()) {
          throw new Error('No answer was returned. Please try again.');
        }

        // Wait for ChatGPT-style typing reveal to finish cleanly before cheering!
        const completed = await typer.finish();
        if (!completed) {
          return;
        }
        clearTimer('answerTimer');
        ensureKatexLoaded().then((loaded) => {
          if (loaded) renderAssistantMessage(botEl, fullReply, { showCaret: false });
        });
        state.history.push({ role: 'user', content: question });
        state.history.push({ role: 'assistant', content: fullReply });
        if (state.activeTyper === typer) state.activeTyper = null;
        setBusyUI(false);
        setMascotState('success', { autoRevertMs: 2600 });
      } catch (err) {
        clearTimer('answerTimer');
        if (err && err.name === 'AbortError') {
          stopActiveTyper();
          setBusyUI(false);
          setMascotState(els.input.value.trim() ? 'writing-question' : 'idle');
          return;
        }
        stopActiveTyper();
        botEl.className = 'fai-msg error';
        botEl.textContent = err.message || 'Something went wrong. Please try again.';
        setBusyUI(false);
        setMascotState('confused', { autoRevertMs: 4000 });
      } finally {
        if (state.abortCtrl === ctrl) state.abortCtrl = null;
        if (state.activeTyper === typer) state.activeTyper = null;
        setBusyUI(false);
      }
    }

    // Any touch/interaction inside the widget wakes the mascot and resets the 30s sleep countdown
    ['pointerdown', 'touchstart', 'pointerenter', 'focusin', 'keydown'].forEach((evt) => {
      els.root.addEventListener(evt, touchWidgetActivity, { passive: true });
    });
    els.messages.addEventListener('scroll', touchWidgetActivity, { passive: true });

    makeDraggable(els.fab, () => setOpen(!state.isOpen));
    makeDraggable(els.mascotBtn, () => setOpen(false));
    els.closeBtn.addEventListener('click', () => setOpen(false));

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => syncPosition());
      ro.observe(els.root);
    }
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncPosition);
      window.visualViewport.addEventListener('scroll', syncPosition);
    }
    window.addEventListener('resize', syncPosition);
    flushPosition();
    els.clearBtn.addEventListener('click', () => {
      if (state.abortCtrl) {
        state.abortCtrl.abort();
        state.abortCtrl = null;
      }
      stopActiveTyper();
      clearTimer('answerTimer');
      setBusyUI(false);
      els.input.value = '';
      syncInputState();
      autoGrow();
      state.history = [];
      setMascotState('idle');
      renderWelcome();
    });
    els.input.addEventListener('input', () => {
      autoGrow();
      syncInputState();
      if (state.isBusy) return;
      if (els.input.value.trim().length > 0) {
        setMascotState('writing-question');
      } else {
        setMascotState('idle');
      }
    });
    els.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendQuestion(els.input.value);
      }
    });
    els.form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (state.isBusy) {
        if (state.abortCtrl) state.abortCtrl.abort();
        stopActiveTyper();
        clearTimer('answerTimer');
        setBusyUI(false);
        setMascotState(els.input.value.trim() ? 'writing-question' : 'idle');
        return;
      }
      sendQuestion(els.input.value);
    });

    renderWelcome();
    setMascotState('idle');

    return {
      setFile,
      setVisible,
      setOpen,
      setMascotState,
      syncPosition,
      resetPosition: () => {
        const mobile = window.innerWidth <= 640;
        state.pos = { right: mobile ? 12 : 18, bottom: mobile ? 14 : 18 };
        savePos(state.pos);
        syncPosition();
      },
      getMascotState: () => state.mascotState,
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
    setMascotState: (s, opts) => { const w = getInstance(); if (w) w.setMascotState(s, opts); },
    syncPosition: () => { const w = getInstance(); if (w) w.syncPosition(); },
    resetPosition: () => { const w = getInstance(); if (w) w.resetPosition(); },
    getMascotState: () => { const w = getInstance(); return w ? w.getMascotState() : 'idle'; },
    isOpen: () => { const w = getInstance(); return w ? w.isOpen() : false; }
  };

  root.setMascotState = (stateName) => {
    root.FileAiWidget.setMascotState(stateName);
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', getInstance, { once: true });
    } else {
      getInstance();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
