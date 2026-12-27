// A model's description and print tips as HTML, the way today's pages show them
// (UI.renderMarkdown in public/js/components.js). Everything is escaped first, and
// links and pictures may only point to http(s), mailto or LayerLoft's own pages.

/** An address that is safe to link to or show, or ''. */
export function safeUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const t = url.trim();
  if (/^(https?:\/\/|mailto:)/i.test(t)) return t;
  if (t.startsWith('/') && !t.startsWith('//') && !t.includes('\\')) return t;
  return '';
}

export function renderMarkdown(text) {
  if (!text) return '';
  let s = String(text).replace(/\u0000/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  // Code is set aside first, so the formatting below never changes what is inside it.
  const code = [];
  const keep = html => `\u0000${code.push(html) - 1}\u0000`;
  s = s.replace(/```([\s\S]*?)```/g, (m, c) => keep(`<pre><code>${c.trim()}</code></pre>`));
  s = s.replace(/`([^`]+)`/g, (m, c) => keep(`<code>${c}</code>`));
  s = s.replace(/^#### (.*$)/gim, '<h4>$1</h4>').replace(/^### (.*$)/gim, '<h3>$1</h3>')
    .replace(/^## (.*$)/gim, '<h2>$1</h2>').replace(/^# (.*$)/gim, '<h1>$1</h1>');
  s = s.replace(/\*\*\*(.*?)\*\*\*/g, '<strong><em>$1</em></strong>').replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.*?)\*/g, '<em>$1</em>').replace(/~~(.*?)~~/g, '<del>$1</del>');
  s = s.replace(/^&gt; (.*$)/gim, '<blockquote>$1</blockquote>').replace(/^---$/gim, '<hr>');
  s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (m, alt, src) => {
    const clean = safeUrl(src.replace(/&amp;/g, '&'));
    return clean ? `<img src="${clean.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" alt="${alt}" loading="lazy">` : '';
  });
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (m, label, href) => {
    const clean = safeUrl(href.replace(/&amp;/g, '&'));
    return clean ? `<a href="${clean.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer">${label}</a>` : label;
  });
  s = s.replace(/^\s*[-*+]\s+(.*)$/gim, '<li>$1</li>').replace(/^\s*\d+\.\s+(.*)$/gim, '<li>$1</li>');
  s = s.replace(/^[ \t]*(<img [^>\n]*>)[ \t]*$/gim, '<div class="md-figure">$1</div>');
  s = s.replace(/\n/g, '<br>');
  s = s.replace(/\u0000(\d+)\u0000/g, (m, i) => code[Number(i)]);
  s = s.replace(/(?:<br>)+(?=<(?:h[1-4]|hr|pre|div class="md-figure")[ >])/g, '');
  s = s.replace(/(<\/h[1-4]>|<hr>|<\/pre>|<\/div>)(?:<br>)+/g, '$1');
  return s;
}
