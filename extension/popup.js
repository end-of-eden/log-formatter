// 체리로그 popup: read the page selection, preview it as a log sheet, save it as a PNG.
const $ = id => document.getElementById(id);
const sheet = $('sheet');
const body = $('body');
const controls = ['layout', 'bdOpacity', 'font', 'size', 'lineHeight', 'theme', 'textColor', 'auto', 'sayStyle', 'sayColor', 'narrStyle', 'logName'];
const DEFAULTS = {
  layout: 'log', bdOpacity: '30', font: "'Pretendard', sans-serif", size: '10', lineHeight: '1.6', theme: 'light', textColor: '#303030',
  auto: 'on', sayStyle: 'bold', sayColor: '#b0352a', narrStyle: '', logName: ''
};
let picked = null;
let avatars = {};      // speaker name → small data-URL picture
let members = {};       // speaker name → { display, nameColor, bubbleColor, place }, like the formatter's 멤버
let photos = {};        // the backdrop picture, kept between openings
let pasteTarget = null;  // what the next picked or pasted image is for
const IS_TAB = new URLSearchParams(location.search).has('tab');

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
const OPEN_QUOTES = '"“「『＂″〝';
const CLOSE_FOR = { '"': '"', '“': '”', '「': '」', '『': '』', '＂': '＂', '″': '″', '〝': '〞' };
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
  const TIME = '(?:(?:오전|오후)\\s*)?\\d{1,2}:\\d{2}';
  const headers = [new RegExp(`^\\[\\s*([^\\]|｜]+?)\\s*[|｜]\\s*${TIME}\\s*\\]$`), new RegExp(`^(.+?)\\s*/\\s*${TIME}$`)];
  paragraphs.forEach((p, index) => {
    // "[Name | 00:09]" (Discord) or "Name / 12:00" header lines become a speaker line, without the time.
    const header = headers.map(re => re.exec(p.textContent.trim())).find(Boolean);
    if (header && !p.querySelector('.say')) {
      p.textContent = header[1].trim();
      p.classList.add('speaker');
      return;
    }
    const text = p.textContent.trim();
    const hasSay = Boolean(p.querySelector('.say'));
    const next = paragraphs[index + 1];
    if (!hasSay && text.length <= 16 && !/[.!?…~,。"“”「」*]/.test(text) && next && next.textContent.trim()) {
      p.classList.add('speaker');
      return;
    }
    // "이름: 대사" or Teapot's "이름 | 대사".
    const named = /^\s*([^:："“「*|｜\n]{1,20}?)\s*[:：|｜]\s*/.exec(p.firstChild?.nodeType === Node.TEXT_NODE ? p.firstChild.data : '');
    if (named) wrapText(p.firstChild, named.index, named.index + named[0].length, 'who');
    if (!hasSay) { p.classList.add('narr'); return; }
    // Narration beside dialogue in the same paragraph gets its own span so it can be styled apart.
    textNodesOf(p).forEach(node => {
      if (!node.data.trim() || node.parentElement.closest('.say, .who, .act, .nar')) return;
      const span = document.createElement('span');
      span.className = 'nar';
      node.replaceWith(span);
      span.appendChild(node);
    });
  });
}

// Gather each speaker's lines into a message so the sheet can show them as chat bubbles.
// In the log layout these wrappers are plain blocks and look exactly like before.
function speakerOf(p) {
  if (p.classList.contains('speaker')) return p.textContent.trim();
  const who = p.firstElementChild?.classList.contains('who') ? p.firstElementChild : null;
  return who ? who.textContent.replace(/\s*[:：|｜]\s*$/, '').trim() : '';
}
// No names in the log: dialogue blocks split by narration take turns between two characters.
// A guess, so clicking a message's name hands it to the other speaker.
const UNNAMED = ['캐릭터 1', '캐릭터 2'];
function groupMessages(root) {
  let current = null;
  let turn = 0;
  // No names anywhere (a bare character reply): the dialogue still becomes one character's bubbles.
  const named = [...root.children].some(node => node.tagName === 'P' && speakerOf(node));
  [...root.children].forEach(node => {
    let name = node.tagName === 'P' ? speakerOf(node) : '';
    if (!named && !current && node.querySelector?.('.say')) name = UNNAMED[turn++ % 2];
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
      label.title = '눌러서 화자 바꾸기';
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
    // A narration paragraph (no dialogue) closes the bubble and stays plain text,
    // except a line in brackets, which is usually the translation of the line above.
    if (current && !name && node.tagName === 'P' && !node.querySelector('.say, .photo') && !node.classList.contains('photo')
      && !/^\s*[(（[]/.test(node.textContent)) {
      current = null;
      return;
    }
    if (current) {
      const bubble = current.querySelector('.bubble');
      const last = bubble.lastElementChild;
      // A bracketed translation on its own line joins the bubble right above it.
      if (last && !last.classList.contains('photo') && node.tagName === 'P' && /^\s*[(（[]/.test(node.textContent)) {
        last.append(document.createElement('br'), ...node.childNodes);
        node.remove();
        return;
      }
      bubble.appendChild(node);
    }
  });
  // Like the formatter: inside a bubble the quote marks are dialogue marks, not bubble text.
  // They're wrapped and hidden by the bubble layouts, so the 로그 layout still shows them.
  root.querySelectorAll('.bubble .say').forEach(hideQuoteMarks);
  paintMessages();
  paintPhotos();
}
function hideQuoteMarks(say) {
  const walker = document.createTreeWalker(say, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) if (walker.currentNode.data.trim()) texts.push(walker.currentNode);
  if (!texts.length) return;
  const first = texts[0], last = texts[texts.length - 1];
  const lead = first.data.search(/\S/);
  const close = CLOSE_FOR[first.data[lead]];
  const end = last.data.trimEnd().length - 1;
  if (!close || last.data[end] !== close || (first === last && end <= lead)) return;
  const wrap = (node, at) => {
    const mark = node.splitText(at);
    mark.splitText(1);
    const span = document.createElement('span');
    span.className = 'qm';
    mark.replaceWith(span);
    span.append(mark);
  };
  wrap(last, end);
  wrap(first, lead);
}
function memberOf(name) {
  const saved = members[name] || {};
  const place = saved.place || 'auto';
  return { display: name, nameColor: '#C0392B', bubbleColor: '#ECECEF', ...saved, place, side: place === 'auto' ? autoSide(name) : place };
}
// 자동: speakers take turns by order of appearance, first on the left, the next on the right, and so on.
function autoSide(name) {
  const names = [...new Set([...body.querySelectorAll('.msg')].map(msg => msg.dataset.name))];
  const index = names.indexOf(name);
  return index > 0 && index % 2 === 1 ? 'right' : 'left';
}
function paintMessages() {
  body.querySelectorAll('.msg').forEach(msg => {
    const name = msg.dataset.name;
    const member = memberOf(name);
    msg.classList.toggle('mine', member.side === 'right');
    msg.style.setProperty('--bubble', member.bubbleColor);
    const label = msg.querySelector('.msg-name');
    label.textContent = member.display;
    label.style.color = member.nameColor;
    paintAvatar(msg.querySelector('.avatar'), name);
  });
  renderMembers();
}
// A real <img>, not a CSS background: html2canvas squeezes backgrounds down to their CSS size first,
// which turned avatars into 30px blurs in the saved image.
function paintAvatar(avatar, name) {
  const picture = avatars[name];
  avatar.textContent = picture ? '' : [...memberOf(name).display][0] || '?';
  if (picture) {
    const image = document.createElement('img');
    image.alt = '';
    image.src = picture;
    avatar.appendChild(image);
  }
}
// One row per speaker in this log: avatar (click for a picture), name colour, bubble colour, side.
function renderMembers() {
  const box = $('members');
  const names = [...new Set([...body.querySelectorAll('.msg')].map(msg => msg.dataset.name))];
  box.hidden = $('layout').value === 'log' || !names.length;
  box.classList.toggle('no-side', $('layout').value === 'discord');
  if (box.hidden) return;
  const current = [...box.querySelectorAll('.member')].map(row => row.dataset.name).join('\n');
  if (current !== names.join('\n')) {
    box.innerHTML = '';
    names.forEach(name => {
      const row = document.createElement('div');
      row.className = 'member';
      row.dataset.name = name;
      row.innerHTML = `<button type="button" class="avatar m-avatar" title="프로필 사진 (우클릭: 지우기)"></button>
        <input type="text" class="m-label" title="표시 이름">
        <input type="color" class="m-name" title="이름색">
        <input type="color" class="m-bubble" title="말풍선 색">
        <select class="m-side"><option value="auto">자동</option><option value="left">왼쪽</option><option value="right">오른쪽</option></select>`;
      box.appendChild(row);
    });
  }
  box.querySelectorAll('.member').forEach(row => {
    const member = memberOf(row.dataset.name);
    paintAvatar(row.querySelector('.m-avatar'), row.dataset.name);
    row.querySelector('.m-name').value = member.nameColor.toLowerCase();
    row.querySelector('.m-bubble').value = member.bubbleColor.toLowerCase();
    row.querySelector('.m-side').value = member.place;
    const label = row.querySelector('.m-label');
    if (document.activeElement !== label) label.value = member.display;
  });
}
// Hand a message to the next speaker in this log (with one speaker, to a second one).
function switchSpeaker(msg) {
  const names = [...new Set([...body.querySelectorAll('.msg')].map(m => m.dataset.name))];
  if (names.length < 2) names.push(UNNAMED.find(name => !names.includes(name)));
  msg.dataset.name = names[(names.indexOf(msg.dataset.name) + 1) % names.length];
  paintMessages();
}
function updateMember(name, change) {
  members[name] = { ...(members[name] || {}), ...change };
  chrome.storage.local.set({ eoeMembers: members });
  paintMessages();
}
// Shrink in halving steps with high-quality smoothing; one big jump down leaves jagged, blurry edges.
function drawScaled(source, sx, sy, sw, sh, width, height) {
  let canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  let context = canvas.getContext('2d');
  context.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
  while (canvas.width / 2 >= width && canvas.height / 2 >= height) {
    const half = document.createElement('canvas');
    half.width = Math.round(canvas.width / 2);
    half.height = Math.round(canvas.height / 2);
    const halfContext = half.getContext('2d');
    halfContext.imageSmoothingQuality = 'high';
    halfContext.drawImage(canvas, 0, 0, half.width, half.height);
    canvas = half;
  }
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  context = out.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(canvas, 0, 0, width, height);
  return out;
}
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}
async function shrinkImage(file, maxSide = 320, square = true) {
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    let sx = 0, sy = 0, sw = image.naturalWidth, sh = image.naturalHeight;
    if (square) { const side = Math.min(sw, sh); sx = (sw - side) / 2; sy = (sh - side) / 2; sw = sh = side; }
    const ratio = Math.min(1, maxSide / Math.max(sw, sh));
    const canvas = drawScaled(image, sx, sy, sw, sh, Math.round(sw * ratio), Math.round(sh * ratio));
    return square ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.92);
  } finally {
    URL.revokeObjectURL(url);
  }
}
// For the export: html2canvas can't draw the clipped CSS tail, so each last bubble gets the same shape as an SVG.
function svgTails(root) {
  if (!root.classList.contains('layout-bubble')) return;
  root.querySelectorAll('.bubble > p:last-child:not(.photo)').forEach(bubble => {
    const color = getComputedStyle(bubble).backgroundColor || '#ECECEF';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 18 18"><path d="M7 0H18V3A15 15 0 0 1 3 18H1.4A10 10 0 0 0 7 9Z" fill="${color}"/></svg>`;
    bubble.classList.add('has-svg-tail');
    bubble.insertAdjacentHTML('beforeend', `<img class="bubble-tail" src="data:image/svg+xml,${encodeURIComponent(svg)}" width="18" height="18" alt="">`);
  });
}
// For the export: each avatar redrawn at exactly the pixels it will take, so html2canvas copies it 1:1.
async function crispAvatars(root, scale) {
  const cache = {};
  for (const avatar of root.querySelectorAll('.avatar')) {
    const name = avatar.closest('.msg')?.dataset.name;
    if (!name || !avatars[name]) continue;
    const size = Math.round(avatar.getBoundingClientRect().width * scale) || 60;
    const key = `${name}@${size}`;
    if (!cache[key]) {
      const image = await loadImage(avatars[name]);
      await image.decode?.();
      cache[key] = drawScaled(image, 0, 0, image.naturalWidth, image.naturalHeight, size, size).toDataURL('image/png');
    }
    const image = avatar.querySelector('img');
    if (image) image.src = cache[key];
  }
}
function paintPhotos() {
  sheet.classList.toggle('has-backdrop', Boolean(photos.backdrop));
  $('backdrop').style.backgroundImage = photos.backdrop ? `url("${photos.backdrop}")` : '';
  sheet.style.setProperty('--bd-op', String($('bdOpacity').value / 100));
}
async function setPhoto(kind, file) {
  if (file) photos[kind] = await shrinkImage(file, 1400, false);
  else delete photos[kind];
  try { await chrome.storage.local.set({ eoePhotos: photos }); } catch (error) { console.warn(error); }
  paintPhotos();
}
async function insertInlinePhoto(file) {
  const source = await shrinkImage(file, 1200, false);
  const paragraph = document.createElement('p');
  paragraph.className = 'photo';
  paragraph.contentEditable = 'false';
  const image = document.createElement('img');
  image.src = source;
  paragraph.appendChild(image);
  const selection = getSelection();
  const at = selection.rangeCount && body.contains(selection.anchorNode)
    ? selection.anchorNode.nodeType === Node.ELEMENT_NODE ? selection.anchorNode : selection.anchorNode.parentElement
    : null;
  const block = at?.closest('.body p, .body .msg');
  if (block && block !== body) block.after(paragraph);
  else body.appendChild(paragraph);
}
function usePicked(file) {
  const target = pasteTarget;
  pasteTarget = null;
  if (!target) return false;
  if (target.kind === 'avatar') setAvatar(target.name, file);
  else setPhoto(target.kind, file);
  return true;
}
function pick(target) {
  pasteTarget = target;
  $('photoFile').click();
}

async function setAvatar(name, file) {
  if (file) avatars[name] = await shrinkImage(file);
  else delete avatars[name];
  await chrome.storage.local.set({ eoeAvatars: avatars });
  paintMessages();
}

const TEXT_DEFAULTS = { light: '#303030', dark: '#ece9e1', transparent: '#303030' };
let lastTheme = null;

function settings() {
  return Object.fromEntries(controls.map(id => [id, $(id).value]));
}
function applySettings() {
  const s = settings();
  body.style.fontFamily = s.font;
  body.style.fontSize = `${s.size}pt`;
  body.style.lineHeight = s.lineHeight;
  sheet.className = ['sheet', s.theme === 'light' ? '' : s.theme, `layout-${s.layout}`,
    s.auto === 'on' ? `auto say-${s.sayStyle} ${[...s.narrStyle].map(k => `narr-${k}`).join(' ')}` : ''].filter(Boolean).join(' ');
  sheet.style.color = s.textColor;
  sheet.style.setProperty('--sayink', s.textColor);
  // Bubbles stay light on a dark sheet, so their text keeps a dark colour there.
  sheet.style.setProperty('--bubble-ink', s.theme === 'dark' ? '#303236' : s.textColor);
  sheet.style.setProperty('--say', s.sayColor);
  ['sayStyle', 'sayColor'].forEach(id => { $(id).disabled = s.auto !== 'on'; });
  document.querySelectorAll('#narrButtons button').forEach(button => {
    button.disabled = s.auto !== 'on';
    button.classList.toggle('on', s.narrStyle.includes(button.dataset.style));
  });
  paintMessages();
  $('sheetName').textContent = s.logName.trim();
  chrome.storage.local.set({ eoePopupSettings: s });
}
function renderBody() {
  if (!picked) return;
  body.innerHTML = cleanSelection(picked, false);
  markLog(body);
  groupMessages(body);
  updateCount();
}
function updateCount() {
  const text = body.innerText.replace(/\s/g, '');
  $('count').textContent = text ? `${text.length.toLocaleString()}자` : '';
}

async function loadSelection() {
  let result = null;
  if (IS_TAB) {
    ({ eoeLastPick: result } = await chrome.storage.local.get('eoeLastPick'));
  } else {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    try {
      [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readSelection });
    } catch {
      result = null; // chrome:// pages and the web store can't be read.
    }
    if (result && result.text.trim()) chrome.storage.local.set({ eoeLastPick: result });
  }
  picked = result && result.text.trim() ? result : null;
  $('empty').hidden = Boolean(picked);
  $('main').hidden = !picked;
  $('save').disabled = $('copy').disabled = !picked;
  renderBody();
}

// 3× keeps small things like 30px avatars sharp; the sheet comes out 1800px wide.
const EXPORT_SCALE = 3;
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
  await crispAvatars(copy, EXPORT_SCALE);
  svgTails(copy);
  try {
    return await html2canvas(copy, {
      backgroundColor: s.theme === 'transparent' ? null : s.theme === 'dark' ? '#17181b' : '#ffffff',
      scale: EXPORT_SCALE,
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
    button.textContent = original === '복사' ? '복사됨' : '저장됨';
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
$('theme').addEventListener('change', () => {
  if (lastTheme && $('textColor').value.toLowerCase() === TEXT_DEFAULTS[lastTheme]) $('textColor').value = TEXT_DEFAULTS[$('theme').value];
  lastTheme = $('theme').value;
});
controls.forEach(id => $(id).addEventListener(['logName', 'sayColor', 'bdOpacity', 'textColor'].includes(id) ? 'input' : 'change', () => {
  applySettings();
}));

// Pictures: avatars and the background photo are picked from a file or pasted
// with Ctrl+V right after clicking them; a picture pasted while typing goes into the text.
body.addEventListener('click', event => {
  const avatar = event.target.closest('.avatar');
  const label = event.target.closest('.msg-name');
  if (avatar) pick({ kind: 'avatar', name: avatar.closest('.msg').dataset.name });
  else if (label) switchSpeaker(label.closest('.msg'));
  else pasteTarget = null;
});
body.addEventListener('contextmenu', event => {
  const avatar = event.target.closest('.avatar');
  const photo = event.target.closest('p.photo');
  if (avatar) { event.preventDefault(); setAvatar(avatar.closest('.msg').dataset.name, null); }
  else if (photo) { event.preventDefault(); photo.remove(); }
});
$('narrButtons').addEventListener('click', event => {
  const button = event.target.closest('button[data-style]');
  if (!button) return;
  const key = button.dataset.style;
  const value = $('narrStyle').value;
  $('narrStyle').value = value.includes(key) ? value.replace(key, '') : value + key;
  applySettings();
});
$('members').addEventListener('click', event => {
  const avatar = event.target.closest('.m-avatar');
  if (avatar) pick({ kind: 'avatar', name: avatar.closest('.member').dataset.name });
});
$('members').addEventListener('contextmenu', event => {
  const avatar = event.target.closest('.m-avatar');
  if (!avatar) return;
  event.preventDefault();
  setAvatar(avatar.closest('.member').dataset.name, null);
});
$('members').addEventListener('input', event => {
  const name = event.target.closest('.member')?.dataset.name;
  if (!name) return;
  if (event.target.matches('.m-name')) updateMember(name, { nameColor: event.target.value });
  if (event.target.matches('.m-bubble')) updateMember(name, { bubbleColor: event.target.value });
  if (event.target.matches('.m-side')) updateMember(name, { place: event.target.value });
  if (event.target.matches('.m-label')) updateMember(name, { display: event.target.value.trim() || name });
});
$('pickBackdrop').addEventListener('click', () => pick({ kind: 'backdrop' }));
$('clearBackdrop').addEventListener('click', () => setPhoto('backdrop', null));
$('photoFile').addEventListener('change', event => {
  const [file] = event.target.files;
  if (file) usePicked(file);
  event.target.value = '';
});
document.addEventListener('paste', event => {
  const file = [...event.clipboardData.files].find(item => item.type.startsWith('image/'));
  if (!file) return;
  event.preventDefault();
  if (!usePicked(file)) insertInlinePhoto(file);
});
// Paint bar: select words in the preview to colour, highlight, bold or clear them.
const paint = $('paint');
let paintRange = null;
document.execCommand('styleWithCSS', false, true);
function showPaint() {
  const selection = getSelection();
  if (!selection.rangeCount || selection.isCollapsed || !body.contains(selection.anchorNode) || !body.contains(selection.focusNode)) {
    if (!paint.matches(':hover') && document.activeElement?.closest?.('.paint') == null) paint.hidden = true;
    return;
  }
  paintRange = selection.getRangeAt(0).cloneRange();
  // Keep the bar over the visible part of the preview even when the selection is scrolled away.
  const frame = document.querySelector('.preview-frame').getBoundingClientRect();
  const raw = paintRange.getBoundingClientRect();
  const top = Math.min(Math.max(raw.top, frame.top), frame.bottom - 20);
  const rect = { left: raw.left, width: raw.width, top, bottom: Math.min(raw.bottom, frame.bottom) };
  paint.hidden = false;
  const width = paint.offsetWidth;
  const left = Math.max(8, Math.min(document.documentElement.clientWidth - width - 8, rect.left + rect.width / 2 - width / 2));
  const above = rect.top - paint.offsetHeight - 8;
  paint.style.left = `${left + scrollX}px`;
  paint.style.top = `${(above > 4 ? above : rect.bottom + 8) + scrollY}px`;
}
function paintWith(command, value) {
  if (!paintRange) return;
  const selection = getSelection();
  selection.removeAllRanges();
  selection.addRange(paintRange);
  if (command === 'removeFormat') {
    document.execCommand('removeFormat');
    document.execCommand('hiliteColor', false, 'transparent');
  } else {
    document.execCommand(command, false, value);
  }
  paintRange = selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
}
document.addEventListener('selectionchange', () => requestAnimationFrame(showPaint));
paint.addEventListener('mousedown', event => { if (!event.target.matches('input')) event.preventDefault(); });
paint.addEventListener('click', event => {
  const swatch = event.target.closest('.swatch');
  const button = event.target.closest('button[data-cmd]');
  if (swatch) paintWith(swatch.dataset.mode === 'back' ? 'hiliteColor' : 'foreColor', swatch.dataset.color);
  if (button) paintWith(button.dataset.cmd);
});
$('paintFore').addEventListener('input', event => paintWith('foreColor', event.target.value));
$('paintBack').addEventListener('input', event => paintWith('hiliteColor', event.target.value));
document.addEventListener('mousedown', event => {
  if (!event.target.closest('.paint') && !event.target.closest('#body')) paint.hidden = true;
});

chrome.storage.local.get(['eoePopupSettings', 'eoeAvatars', 'eoePhotos', 'eoeMembers']).then(({ eoePopupSettings, eoeAvatars, eoePhotos, eoeMembers }) => {
  members = eoeMembers || {};
  avatars = eoeAvatars || {};
  photos = eoePhotos || {};
  if (IS_TAB) document.body.classList.add('tab');
  const saved = { ...DEFAULTS, ...(eoePopupSettings || {}) };
  if (!/^[ibus]*$/.test(saved.narrStyle) || saved.narrStyle === 'i') saved.narrStyle = DEFAULTS.narrStyle; // old defaults
  if (saved.textColor === '#2d2f33') saved.textColor = '#303030'; // the old default
  controls.forEach(id => { if (saved[id] != null) $(id).value = saved[id]; });
  lastTheme = $('theme').value;
  applySettings();
  loadSelection();
});
