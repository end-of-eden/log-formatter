// EOE log 발췌 popup: read the page selection, preview it as a log sheet, save it as a PNG.
const $ = id => document.getElementById(id);
const sheet = $('sheet');
const body = $('body');
const controls = ['layout', 'bubbleColor', 'myName', 'font', 'size', 'lineHeight', 'theme', 'colors', 'auto', 'sayStyle', 'sayColor', 'narrStyle', 'logName'];
const DEFAULTS = {
  layout: 'log', bubbleColor: '#ececef', myName: '나', font: "'Pretendard', sans-serif", size: '10', lineHeight: '1.6', theme: 'light', colors: 'keep',
  auto: 'on', sayStyle: 'bold', sayColor: '#b0352a', narrStyle: 'dim', logName: ''
};
let picked = null;
let avatars = {};      // speaker name → small data-URL picture
let avatarTarget = null; // name whose avatar was clicked last

// Keep only what a log needs: paragraphs, line breaks, colour and bold.
function cleanSelection({ html, text }, keepColors) {
  const box = document.createElement('div');
  if (html && html.trim()) {
    box.innerHTML = html;
    box.querySelectorAll('script,style,link,meta,iframe,object,embed,img,svg,video,audio,canvas,button,input,textarea,select,form').forEach(node => node.remove());
    [...box.querySelectorAll('*')].reverse().forEach(node => {
      const block = /^(P|DIV|H[1-6]|LI|BLOCKQUOTE|SECTION|ARTICLE|PRE)$/.test(node.tagName);
      const inline = /^(SPAN|B|STRONG|FONT|EM|I|A|MARK|SMALL|CODE)$/.test(node.tagName);
      if (node.tagName === 'BR') { [...node.attributes].forEach(a => node.removeAttribute(a.name)); return; }
      if (!block && !inline) { node.replaceWith(...node.childNodes); return; }
      // A block that holds other blocks is just a wrapper: keep its children only.
      if (block && node.querySelector('p')) { node.replaceWith(...node.childNodes); return; }
      const color = keepColors ? node.style.color : '';
      const weight = node.style.fontWeight;
      const bold = /^(B|STRONG)$/.test(node.tagName) || parseInt(weight, 10) >= 600 || weight === 'bold';
      const italic = /^(EM|I)$/.test(node.tagName) || node.style.fontStyle === 'italic';
      const replacement = document.createElement(block ? 'p' : 'span');
      replacement.append(...node.childNodes);
      if (color) replacement.style.color = color;
      if (bold) replacement.style.fontWeight = '700';
      if (italic) replacement.classList.add('act');
      if (!block && !color && !bold && !italic) { node.replaceWith(...replacement.childNodes); return; }
      node.replaceWith(replacement);
    });
    // Loose text at the top level becomes its own paragraph.
    let run = null;
    [...box.childNodes].forEach(node => {
      if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'P') { run = null; return; }
      if (node.nodeType === Node.TEXT_NODE && !node.textContent.trim()) { node.remove(); return; }
      if (!run) { run = document.createElement('p'); node.before(run); }
      run.appendChild(node);
    });
    box.querySelectorAll('p').forEach(p => {
      while (p.lastChild?.nodeName === 'BR') p.lastChild.remove();
      if (!p.textContent.trim()) p.remove();
    });
  }
  if (!box.textContent.trim()) {
    box.innerHTML = '';
    String(text || '').split(/\n\s*\n|\n/).map(line => line.trim()).filter(Boolean).forEach(line => {
      const p = document.createElement('p');
      p.textContent = line;
      box.appendChild(p);
    });
  }
  return box.innerHTML;
}

// Tell dialogue from narration so each can be styled on its own.
// "quoted" / “quoted” / 「quoted」 runs are dialogue, *starred* or italic runs are actions,
// a short line on its own before others is a speaker name, "이름: 대사" gets its name marked.
const OPEN_QUOTES = '"“「『';
const CLOSE_FOR = { '"': '"', '“': '”', '「': '」', '『': '』' };
function textNodesOf(element) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node);
  return nodes;
}
function wrapText(node, start, end, className) {
  // Wraps node.data[start:end] in a span and returns the text node after it.
  const middle = start ? node.splitText(start) : node;
  const rest = middle.splitText(end - start);
  const span = document.createElement('span');
  span.className = className;
  middle.replaceWith(span);
  span.appendChild(middle);
  return rest;
}
function markStars(paragraph) {
  textNodesOf(paragraph).forEach(node => {
    let current = node;
    for (let guard = 0; guard < 50; guard++) {
      const match = /\*{1,2}([^*\n]+?)\*{1,2}/.exec(current.data);
      if (!match) break;
      current = wrapText(current, match.index, match.index + match[0].length, 'act');
      const span = current.previousSibling;
      span.textContent = match[1];
    }
  });
}
function markQuotes(paragraph) {
  let closer = null;
  textNodesOf(paragraph).forEach(node => {
    if (node.parentElement.closest('.say')) return;
    let current = node;
    let from = 0;
    while (current && from <= current.data.length) {
      const data = current.data;
      if (!closer) {
        let at = -1;
        for (let i = from; i < data.length; i++) if (OPEN_QUOTES.includes(data[i])) { at = i; break; }
        if (at < 0) break;
        closer = CLOSE_FOR[data[at]];
        const end = data.indexOf(closer, at + 1);
        if (end < 0) { current = wrapText(current, at, data.length, 'say'); break; }
        current = wrapText(current, at, end + 1, 'say');
        closer = null;
        from = 0;
      } else {
        // Still inside a quote that opened in an earlier text node.
        const end = data.indexOf(closer, from);
        if (end < 0) { wrapText(current, 0, data.length, 'say'); break; }
        current = wrapText(current, 0, end + 1, 'say');
        closer = null;
        from = 0;
      }
    }
  });
}
function markLog(root) {
  const paragraphs = [...root.querySelectorAll('p')];
  paragraphs.forEach(p => { markStars(p); markQuotes(p); });
  paragraphs.forEach((p, index) => {
    const text = p.textContent.trim();
    const hasSay = Boolean(p.querySelector('.say'));
    const next = paragraphs[index + 1];
    if (!hasSay && text.length <= 16 && !/[.!?…~,。"“”「」*]/.test(text) && next && next.textContent.trim()) {
      p.classList.add('speaker');
      return;
    }
    const named = /^\s*([^\s:："“「*]{1,12})\s*[:：]\s*/.exec(p.firstChild?.nodeType === Node.TEXT_NODE ? p.firstChild.data : '');
    if (named) wrapText(p.firstChild, named.index, named.index + named[0].length, 'who');
    if (!hasSay) p.classList.add('narr');
  });
}

// Gather each speaker's lines into a message so the sheet can show them as chat bubbles.
// In the log layout these wrappers are plain blocks and look exactly like before.
function speakerOf(p) {
  if (p.classList.contains('speaker')) return p.textContent.trim();
  const who = p.firstElementChild?.classList.contains('who') ? p.firstElementChild : null;
  return who ? who.textContent.replace(/[:：]\s*$/, '').trim() : '';
}
function groupMessages(root) {
  let current = null;
  [...root.children].forEach(node => {
    const name = node.tagName === 'P' ? speakerOf(node) : '';
    if (name && !(current && current.dataset.name === name && !node.classList.contains('speaker'))) {
      current = document.createElement('div');
      current.className = 'msg';
      current.dataset.name = name;
      const avatar = document.createElement('span');
      avatar.className = 'avatar';
      avatar.contentEditable = 'false';
      avatar.title = '눌러서 사진 넣기 · 우클릭으로 지우기';
      const label = document.createElement('p');
      label.className = 'msg-name';
      label.contentEditable = 'false';
      label.textContent = name;
      const bubble = document.createElement('div');
      bubble.className = 'bubble';
      const column = document.createElement('div');
      column.className = 'msg-body';
      column.append(label, bubble);
      current.append(avatar, column);
      node.before(current);
      if (node.classList.contains('speaker')) { node.remove(); return; }
    }
    if (current) current.querySelector('.bubble').appendChild(node);
  });
  paintMessages();
}
function paintMessages() {
  const mine = $('myName').value.split(',').map(name => name.trim()).filter(Boolean);
  body.querySelectorAll('.msg').forEach(msg => {
    const name = msg.dataset.name;
    msg.classList.toggle('mine', mine.includes(name));
    const avatar = msg.querySelector('.avatar');
    const picture = avatars[name];
    avatar.textContent = picture ? '' : [...name][0] || '?';
    avatar.style.background = picture ? `center / cover no-repeat url("${picture}")` : '';
  });
}
function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const size = 160;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const side = Math.min(image.width, image.height);
      canvas.getContext('2d').drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(image.src);
      resolve(canvas.toDataURL('image/jpeg', 0.9));
    };
    image.onerror = reject;
    image.src = URL.createObjectURL(file);
  });
}
async function setAvatar(name, file) {
  if (file) avatars[name] = await shrinkImage(file);
  else delete avatars[name];
  await chrome.storage.local.set({ eoeAvatars: avatars });
  paintMessages();
}

function settings() {
  return Object.fromEntries(controls.map(id => [id, $(id).value]));
}
function applySettings() {
  const s = settings();
  body.style.fontFamily = s.font;
  body.style.fontSize = `${s.size}pt`;
  body.style.lineHeight = s.lineHeight;
  sheet.className = ['sheet', s.theme === 'light' ? '' : s.theme, `layout-${s.layout}`,
    s.auto === 'on' ? `auto say-${s.sayStyle} narr-${s.narrStyle}` : ''].filter(Boolean).join(' ');
  sheet.style.setProperty('--say', s.sayColor);
  sheet.style.setProperty('--bubble', s.bubbleColor);
  ['sayStyle', 'sayColor', 'narrStyle'].forEach(id => { $(id).disabled = s.auto !== 'on'; });
  $('myName').disabled = $('bubbleColor').disabled = s.layout !== 'bubble';
  paintMessages();
  $('sheetName').textContent = s.logName.trim();
  chrome.storage.local.set({ eoePopupSettings: s });
}
function renderBody() {
  if (!picked) return;
  body.innerHTML = cleanSelection(picked, $('colors').value === 'keep');
  markLog(body);
  groupMessages(body);
  updateCount();
}
function updateCount() {
  const text = body.innerText.replace(/\s/g, '');
  $('count').textContent = text ? `${text.length.toLocaleString()}자` : '';
}

async function loadSelection() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let result = null;
  try {
    [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readSelection });
  } catch {
    result = null; // chrome:// pages and the web store can't be read.
  }
  picked = result && result.text.trim() ? result : null;
  $('empty').hidden = Boolean(picked);
  $('main').hidden = !picked;
  renderBody();
}

async function renderPng() {
  const s = settings();
  await document.fonts.ready;
  // Capture an unscaled copy so the image is the real 600px layout.
  const holder = document.createElement('div');
  holder.style.cssText = 'position:fixed;left:-10000px;top:0;';
  const copy = sheet.cloneNode(true);
  copy.removeAttribute('id');
  copy.querySelector('.body').removeAttribute('contenteditable');
  if (s.theme === 'transparent') copy.style.background = 'transparent';
  holder.appendChild(copy);
  document.body.appendChild(holder);
  try {
    return await html2canvas(copy, {
      backgroundColor: s.theme === 'transparent' ? null : s.theme === 'dark' ? '#17181b' : '#ffffff',
      scale: 2,
      useCORS: true
    });
  } finally {
    holder.remove();
  }
}
async function withBusy(button, label, task) {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try {
    await task();
    button.textContent = original === '이미지 복사' ? '복사됨' : '저장됨';
    setTimeout(() => { button.textContent = original; button.disabled = false; }, 1200);
  } catch (error) {
    console.error(error);
    button.textContent = '실패';
    setTimeout(() => { button.textContent = original; button.disabled = false; }, 1600);
  }
}

$('save').addEventListener('click', event => withBusy(event.currentTarget, '만드는 중…', async () => {
  const canvas = await renderPng();
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${($('logName').value.trim() || 'eoe-log').replace(/[\\/:*?"<>|]/g, '_')}.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}));
$('copy').addEventListener('click', event => withBusy(event.currentTarget, '만드는 중…', async () => {
  const canvas = await renderPng();
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}));
$('openFormatter').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'open-formatter', text: body.innerText, html: body.innerHTML });
  window.close();
});
$('retry').addEventListener('click', loadSelection);
body.addEventListener('input', updateCount);
controls.forEach(id => $(id).addEventListener(['logName', 'sayColor', 'myName', 'bubbleColor'].includes(id) ? 'input' : 'change', () => {
  applySettings();
  if (id === 'colors') renderBody();
}));

// Avatars: click to pick a picture, or click then Ctrl+V a copied image; right-click to clear.
body.addEventListener('click', event => {
  const avatar = event.target.closest('.avatar');
  if (!avatar) return;
  avatarTarget = avatar.closest('.msg').dataset.name;
  $('avatarFile').click();
});
body.addEventListener('contextmenu', event => {
  const avatar = event.target.closest('.avatar');
  if (!avatar) return;
  event.preventDefault();
  setAvatar(avatar.closest('.msg').dataset.name, null);
});
$('avatarFile').addEventListener('change', event => {
  const [file] = event.target.files;
  if (file && avatarTarget) setAvatar(avatarTarget, file);
  event.target.value = '';
});
document.addEventListener('paste', event => {
  const file = [...event.clipboardData.files].find(item => item.type.startsWith('image/'));
  if (!file || !avatarTarget) return;
  event.preventDefault();
  setAvatar(avatarTarget, file);
});

chrome.storage.local.get(['eoePopupSettings', 'eoeAvatars']).then(({ eoePopupSettings, eoeAvatars }) => {
  avatars = eoeAvatars || {};
  const saved = { ...DEFAULTS, ...(eoePopupSettings || {}) };
  controls.forEach(id => { if (saved[id] != null) $(id).value = saved[id]; });
  applySettings();
  loadSelection();
});
