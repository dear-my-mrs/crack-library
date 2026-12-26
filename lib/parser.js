/* 크랙 라이브러리 — 만능 크랙 로그 파서 (JSON · TXT · MD · HTML · EPUB · ZIP · 직접 연동) & 웹소설 문단 분석기 */
(function (global) {
  'use strict';

  const uid = () => (crypto.randomUUID ? crypto.randomUUID().slice(0, 12) : (Date.now().toString(36) + Math.random().toString(36).slice(2, 8)));

  // ---------- 숨김 프롬프트 · 확장 주입 블록 정리 ----------
  const OPEN = '(?:<|&lt;)', CLOSE = '(?:>|&gt;)';
  const FAMILIES = 'RP_CONTEXT_MANAGER|WISH_SESSION_SETUP|RP_CTX';
  const RE_HIDDEN_BLOCK = new RegExp(`(?:(^|\\n)[\\\\?])?${OPEN}!--\\s*(${FAMILIES})(?:_START)?\\b(?:(?!${OPEN}!--\\s*\\2(?:_START)?\\b)[\\s\\S])*?\\2_END\\s*--${CLOSE}`, 'gi');
  const RE_TAG_BLOCK = name => new RegExp(`${OPEN}${name}\\b(?:(?!${OPEN}${name}\\b)[\\s\\S])*?${OPEN}\\/${name}\\s*${CLOSE}`, 'gi');
  const RE_CB_NOTE = /\[CB-NOTE\][\s\S]*?\[\/CB-NOTE\]/gi;
  const RE_COG_LINE = /^[ \t]*\[\/\/\]:[ \t]*#[ \t]*\([^\n]*\)[ \t]*(?:\n|$)/gim;
  const RE_MD_COMMENT = /^\s*\[(?:\/\/|comment)\]:\s*#\s*(?:\([\s\S]*?\)|"[\s\S]*?")\s*$/gim;
  const RE_HTML_COMMENT = /<!--[\s\S]*?-->/g;

  function stripHiddenBlocks(raw) {
    let text = String(raw ?? '').replace(/\r\n?/g, '\n').replace(/\uFEFF/g, '');
    for (let i = 0; i < 4; i++) {
      const before = text;
      text = text
        .replace(RE_HIDDEN_BLOCK, (_, nl) => nl || '')
        .replace(RE_TAG_BLOCK('rp_context_manager'), '')
        .replace(RE_TAG_BLOCK('ooc_lore_context'), '')
        .replace(RE_CB_NOTE, '')
        .replace(RE_COG_LINE, '');
      if (text === before) break;
    }
    text = text.replace(RE_HTML_COMMENT, '').replace(RE_MD_COMMENT, '');
    // 여러 줄짜리 [//]: # "..." 주석 방어
    text = text.replace(/^\s*\[\/\/\]:\s*#\s*"[^"]*"\s*$/gm, '');
    text = text.replace(/^\s*\[\/\/\]:\s*#\s*\([^)]*\)\s*$/gm, '');
    return text.replace(/\n{3,}/g, '\n\n').trim();
  }

  // ---------- 순수 JS ZIP / EPUB 압축 해제기 ----------
  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') throw new Error('이 브라우저는 압축 해제를 지원하지 않아요.');
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const out = [];
    const reader = ds.readable.getReader();
    let total = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      out.push(value);
      total += value.byteLength;
    }
    const merged = new Uint8Array(total);
    let off = 0;
    for (const chunk of out) { merged.set(chunk, off); off += chunk.byteLength; }
    return merged;
  }

  async function unzipBuffer(arrayBuffer) {
    const u8 = new Uint8Array(arrayBuffer);
    const dv = new DataView(arrayBuffer);
    const dec = new TextDecoder('utf-8');
    // End of Central Directory 찾기
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65558); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('올바른 ZIP/EPUB 파일이 아니에요.');
    const count = dv.getUint16(eocd + 10, true);
    let cdPos = dv.getUint32(eocd + 16, true);
    const files = new Map();
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(cdPos, true) !== 0x02014b50) break;
      const method = dv.getUint16(cdPos + 10, true);
      const compSize = dv.getUint32(cdPos + 20, true);
      const nameLen = dv.getUint16(cdPos + 28, true);
      const extraLen = dv.getUint16(cdPos + 30, true);
      const cmtLen = dv.getUint16(cdPos + 32, true);
      const localOff = dv.getUint32(cdPos + 42, true);
      const name = dec.decode(u8.subarray(cdPos + 46, cdPos + 46 + nameLen));
      cdPos += 46 + nameLen + extraLen + cmtLen;
      if (name.endsWith('/')) continue;
      const lNameLen = dv.getUint16(localOff + 26, true);
      const lExtraLen = dv.getUint16(localOff + 28, true);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      const slice = u8.subarray(dataStart, dataStart + compSize);
      let raw = null;
      if (method === 0) raw = slice;
      else if (method === 8) raw = await inflateRaw(slice);
      if (raw) files.set(name, raw);
    }
    return files;
  }

  // ---------- 표지 기본 팔레트 자동 배정 ----------
  const COVER_PALETTES = [
    { id: 'midnight', bg: 'linear-gradient(155deg, #1f2942 0%, #121726 100%)', ink: '#f5efe6', accent: '#d6b77c' },
    { id: 'rosewood', bg: 'linear-gradient(155deg, #5b2e3a 0%, #2f161e 100%)', ink: '#fbeee8', accent: '#e7b5ac' },
    { id: 'forest',   bg: 'linear-gradient(155deg, #243e36 0%, #14241f 100%)', ink: '#eef4ef', accent: '#a8cbb7' },
    { id: 'cream',    bg: 'linear-gradient(155deg, #f5efe4 0%, #e4d8c5 100%)', ink: '#2c231b', accent: '#8c6b4f' },
    { id: 'lavender', bg: 'linear-gradient(155deg, #e7e1f5 0%, #cfc5ea 100%)', ink: '#2b2340', accent: '#6b569c' },
    { id: 'sky',      bg: 'linear-gradient(155deg, #dceaf7 0%, #bfd6ee 100%)', ink: '#1d2d42', accent: '#3c6ea8' },
    { id: 'noir',     bg: 'linear-gradient(155deg, #2b2b2e 0%, #151517 100%)', ink: '#f0f0f2', accent: '#9ea0a8' },
    { id: 'peach',    bg: 'linear-gradient(155deg, #fae5dc 0%, #efc9bc 100%)', ink: '#3c241d', accent: '#b35c47' },
  ];

  function hashPickPalette(title) {
    let h = 0;
    const s = String(title || '');
    for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return COVER_PALETTES[Math.abs(h) % COVER_PALETTES.length].id;
  }

  // 책 속 삽화 찾기 (링크 감싼 이미지, 괄호 포함 URL, [이미지 N](url), <img src>, 첨부 이미지 모두 포함)
  const IMG_URL_BODY = String.raw`(?:https?:\/\/|data:image\/|\.?\/?assets\/)(?:[^\s()<>]+|\([^\s()<>]*\))+`;
  const RE_LINKED_OR_PLAIN_IMG_MD = new RegExp(
    String.raw`\[!\[([^\]]*)\]\(\s*(${IMG_URL_BODY})(?:\s+"[^"]*")?\s*\)\]\([^)\n]*\)|!\[([^\]]*)\]\(\s*(${IMG_URL_BODY})(?:\s+"[^"]*")?\s*\)`,
    'g'
  );
  const RE_IMG_LINK_MD = /\[이미지\s*\d*\]\(\s*(https?:\/\/[^\s)]+)\s*\)/g;
  const RE_HTML_IMG_TAG = /<img\b[^>]*?\bsrc=["']((?:https?:\/\/|data:image\/|\.?\/?assets\/)[^"']+)["'][^>]*>/gi;
  const RE_IMG_LINE = /^[ \t]*(https?:\/\/\S+\.(?:png|jpe?g|webp|gif|avif)(?:\?\S*)?)[ \t]*$/gim;

  function collectBookImages(turns) {
    const urls = [];
    const seen = new Set();
    const add = u => { if (u && (/^(?:https?:\/\/|data:image\/|\.?\/?assets\/)/i.test(u)) && !seen.has(u)) { seen.add(u); urls.push(u); } };
    for (const t of turns) {
      for (const m of [t.user, ...(t.replies || [])]) {
        if (!m) continue;
        (m.images || []).forEach(add);
        const c = m.content || '';
        let match;
        RE_LINKED_OR_PLAIN_IMG_MD.lastIndex = 0;
        while ((match = RE_LINKED_OR_PLAIN_IMG_MD.exec(c))) add(match[2] || match[4]);
        RE_IMG_LINK_MD.lastIndex = 0;
        while ((match = RE_IMG_LINK_MD.exec(c))) add(match[1]);
        RE_HTML_IMG_TAG.lastIndex = 0;
        while ((match = RE_HTML_IMG_TAG.exec(c))) add(match[1]);
        RE_IMG_LINE.lastIndex = 0;
        while ((match = RE_IMG_LINE.exec(c))) add(match[1]);
      }
    }
    return urls;
  }

  function finalizeBook(partial) {
    const turns = (partial.turns || []).map((t, idx) => {
      const prologue = Boolean(t.prologue || (idx === 0 && !t.user && (t.no === 0 || t.label === '프롤로그')));
      const user = t.user && String(t.user.content || '').trim()
        ? { content: stripHiddenBlocks(t.user.content), images: t.user.images || [], createdAt: t.user.createdAt || null }
        : null;
      const replies = (t.replies || [])
        .map(r => ({
          content: stripHiddenBlocks(r.content || ''),
          images: r.images || [],
          createdAt: r.createdAt || null,
          model: r.model || '',
        }))
        .filter(r => r.content || r.images.length);
      return {
        id: t.id || `t_${idx}_${uid()}`,
        no: t.no ?? (prologue ? 0 : idx),
        label: t.label || (prologue ? '프롤로그' : `${t.no ?? idx}턴`),
        prologue,
        user,
        replies,
      };
    }).filter(t => t.user || t.replies.length);

    // 번호 재정렬
    let n = 1;
    for (const t of turns) {
      if (t.prologue) { t.no = 0; t.label = '프롤로그'; }
      else { if (t.no == null || t.no === 0) t.no = n; t.label = `${t.no}턴`; n = t.no + 1; }
    }

    let charCount = 0;
    let firstDate = null, lastDate = null;
    for (const t of turns) {
      for (const m of [t.user, ...t.replies]) {
        if (!m) continue;
        charCount += (m.content || '').length;
        if (m.createdAt) {
          const d = new Date(m.createdAt);
          if (!isNaN(d)) {
            if (!firstDate || d < firstDate) firstDate = d;
            if (!lastDate || d > lastDate) lastDate = d;
          }
        }
      }
    }

    const allImages = collectBookImages(turns);
    const defaultCoverImg = partial.coverImage || allImages[0] || '';
    const title = String(partial.title || '제목 없는 이야기').trim();
    const nowIso = new Date().toISOString();

    return {
      id: partial.id || `book_${uid()}`,
      title,
      subtitle: partial.subtitle || partial.chatTitle || '',
      author: partial.author || '크랙 로그',
      tags: Array.isArray(partial.tags) ? partial.tags : [],
      favorite: Boolean(partial.favorite),
      createdAt: partial.createdAt || (firstDate ? firstDate.toISOString() : nowIso),
      updatedAt: partial.updatedAt || (lastDate ? lastDate.toISOString() : nowIso),
      importedAt: partial.importedAt || nowIso,
      storyId: partial.storyId || '',
      chatId: partial.chatId || '',
      userNote: partial.userNote || '',
      memories: Array.isArray(partial.memories) ? partial.memories : [],
      turns,
      stats: {
        turnCount: turns.filter(t => !t.prologue).length,
        charCount,
        imageCount: allImages.length,
      },
      cover: partial.cover || {
        layout: defaultCoverImg ? 'illust' : 'classic',
        palette: hashPickPalette(title),
        imageUrl: defaultCoverImg,
        badge: 'NOVEL READER',
        obiText: '',
        font: 'serif',
      },
      progress: partial.progress || { chapter: 0, ratio: 0, lastReadAt: null },
      highlights: partial.highlights || {}, // key: `${turnId}:${pIdx}` -> { color, memo, text, speaker, createdAt }
      stickers: Array.isArray(partial.stickers) ? partial.stickers : [], // { id, chapter, stickerId, customSrc, x, y, size, rot }
      offlineImages: partial.offlineImages || {}, // originalUrl -> dataUrl
    };
  }

  // ---------- 1. JSON 파서 (crack-chat-plus JSON / .book.json / 브릿지 페이로드) ----------
  function parseJsonText(text, filename = '') {
    const data = JSON.parse(text);
    // 이미 완성된 크랙 라이브러리 단일 도서 또는 서재 백업
    if (data && data.crackLibraryBackup && Array.isArray(data.books)) {
      return { kind: 'backup', payload: data };
    }
    if (data && Array.isArray(data.turns) && data.cover && data.stats) {
      return { kind: 'book', book: finalizeBook(data) };
    }
    // crack-chat-plus JSON 형식
    const meta = data.meta || {};
    const title = data.title || meta.title || filename.replace(/\.[^.]+$/, '') || '크랙 대화';
    const chatTitle = meta.chatTitle || '';
    const memories = Array.isArray(data.memories) ? data.memories : [];
    let turns = [];

    if (Array.isArray(data.turns)) {
      turns = data.turns.map((t, idx) => ({
        no: t.no ?? (t.prologue ? 0 : idx + 1),
        prologue: Boolean(t.prologue || t.no === 0),
        label: t.label || (t.prologue ? '프롤로그' : `${t.no ?? idx + 1}턴`),
        user: t.user ? { content: t.user.content || '', images: t.user.images || [], createdAt: t.user.createdAt } : null,
        replies: Array.isArray(t.replies)
          ? t.replies.map(r => ({ content: r.content || '', images: r.images || [], createdAt: r.createdAt, model: r.model }))
          : (t.assistant || t.character ? [{ content: (t.assistant || t.character).content || '' }] : []),
      }));
    } else if (Array.isArray(data.messages)) {
      let cur = null;
      for (const [i, m] of data.messages.entries()) {
        const role = m.role === 'user' ? 'user' : 'assistant';
        const isPrologue = Boolean(m.prologue || m.isPrologue || (i === 0 && role !== 'user'));
        if (role === 'user' || !cur) {
          cur = {
            prologue: isPrologue,
            user: role === 'user' ? { content: m.content || '', images: m.images || [], createdAt: m.createdAt } : null,
            replies: [],
          };
          turns.push(cur);
          if (role === 'user') continue;
        }
        cur.replies.push({ content: m.content || '', images: m.images || [], createdAt: m.createdAt, model: m.model || m.crackerModel || '' });
      }
    }

    return {
      kind: 'book',
      book: finalizeBook({
        title,
        chatTitle,
        coverImage: meta.coverImage || data.coverImage || '',
        storyId: meta.storyId || data.storyId || '',
        chatId: meta.chatId || data.chatId || '',
        userNote: meta.userNote || data.userNote || '',
        memories,
        turns,
      }),
    };
  }

  // ---------- 2. TXT 파서 (crack-chat-plus ===== TURN N ===== 및 일반 소설 TXT) ----------
  function parseTxtText(raw, filename = '') {
    const text = String(raw || '').replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
    const turnMarker = /\n?={4,}\s*TURN\s+(\d+|프롤로그)\s*={4,}\n/;
    if (!turnMarker.test(text)) {
      // 일반 텍스트 소설/로그 폴백: 빈 줄 두 개 이상 또는 회차 제목 기준으로 턴 분할
      const fallbackTitle = filename.replace(/\.[^.]+$/, '') || '텍스트 소설';
      const chunks = text.split(/\n{3,}/).map(s => s.trim()).filter(Boolean);
      const turns = (chunks.length ? chunks : [text]).map((c, idx) => ({
        no: idx + 1,
        prologue: idx === 0 && chunks.length > 1 && c.length < 2500,
        replies: [{ content: c }],
      }));
      return { kind: 'book', book: finalizeBook({ title: fallbackTitle, turns }) };
    }

    const firstSplit = text.search(/={4,}\s*TURN\s+/);
    const header = text.slice(0, firstSplit).trim();
    const body = text.slice(firstSplit);

    const hLines = header.split('\n');
    const title = (hLines[0] || filename.replace(/\.[^.]+$/, '') || '크랙 대화').trim();
    let chatTitle = '';
    let userNote = '';
    const memories = [];

    const mChat = header.match(/^대화:\s*(.+)$/m);
    if (mChat) chatTitle = mChat[1].trim();

    const memIdx = header.search(/^장기기억\s+[\d,]+개:/m);
    const unIdx = header.search(/^유저노트:/m);
    if (unIdx >= 0) {
      const slice = header.slice(unIdx, memIdx > unIdx ? memIdx : undefined).replace(/^유저노트:\s*\n?/, '');
      userNote = slice.trim();
    }
    if (memIdx >= 0) {
      const mLines = header.slice(memIdx).split('\n').slice(1);
      for (const l of mLines) {
        const s = l.replace(/^-\s*/, '').trim();
        if (!s) continue;
        const colon = s.indexOf(': ');
        if (colon > 0 && colon < 40) memories.push({ title: s.slice(0, colon), summary: s.slice(colon + 2) });
        else memories.push({ title: '', summary: s });
      }
    }

    const parts = body.split(/={4,}\s*TURN\s+([^\n=]+?)\s*={4,}\n/);
    const turns = [];
    for (let i = 1; i < parts.length; i += 2) {
      const noStr = parts[i].trim();
      const seg = (parts[i + 1] || '').replace(/\n?\(다른 버전 \d+\)\n[\s\S]*$/, '').trim();
      const no = /^\d+$/.test(noStr) ? Number(noStr) : null;
      const isPrologue = no === 0 || noStr === '프롤로그';

      let user = null;
      const replies = [];
      const blocks = seg.split(/\n(?=\[(?:USER|CHARACTER)\]\n)/);
      for (const b of blocks) {
        if (b.startsWith('[USER]\n')) {
          user = { content: b.slice(7).trim() };
        } else if (b.startsWith('[CHARACTER]\n')) {
          replies.push({ content: b.slice(12).trim() });
        } else if (b.trim()) {
          replies.push({ content: b.trim() });
        }
      }
      turns.push({
        no: isPrologue ? 0 : no,
        prologue: isPrologue || (turns.length === 0 && !user),
        user,
        replies,
      });
    }

    return { kind: 'book', book: finalizeBook({ title, chatTitle, userNote, memories, turns }) };
  }

  // ---------- 3. Markdown 파서 (crack-chat-plus MD 및 일반 MD) ----------
  function parseMdText(raw, filename = '') {
    const text = String(raw || '').replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
    const titleMatch = text.match(/^#\s+(.+)$/m);
    const title = titleMatch ? titleMatch[1].trim() : (filename.replace(/\.[^.]+$/, '') || '마크다운 이야기');
    const chatMatch = text.match(/^-\s*대화:\s*(.+)$/m);
    const chatTitle = chatMatch ? chatMatch[1].trim() : '';

    // crack-chat-plus MD는 --- 이후 ## 프롤로그 / ## 1턴 / ## 최근 1 으로 이어짐
    const hrIdx = text.indexOf('\n---\n');
    const mainPart = hrIdx >= 0 ? text.slice(hrIdx + 5) : text;
    const sections = mainPart.split(/^##\s+(.+)$/m);

    if (sections.length < 3) {
      return parseTxtText(text, filename);
    }

    const turns = [];
    for (let i = 1; i < sections.length; i += 2) {
      const heading = sections[i].trim();
      if (/^(유저노트|장기기억)/.test(heading)) continue;
      let chunk = (sections[i + 1] || '').replace(/<details><summary>다른 버전[\s\S]*?<\/details>/g, '').trim();
      const isPrologue = heading === '프롤로그';
      const noM = heading.match(/(\d+)\s*턴/);
      const no = isPrologue ? 0 : (noM ? Number(noM[1]) : null);

      let user = null;
      const replies = [];
      const roleBlocks = chunk.split(/^\*\*(나|AI|프롤로그)\*\*\s*\n+/m);
      if (roleBlocks.length >= 3) {
        for (let k = 1; k < roleBlocks.length; k += 2) {
          const who = roleBlocks[k];
          const c = (roleBlocks[k + 1] || '').trim();
          if (who === '나') user = { content: c };
          else replies.push({ content: c });
        }
      } else if (chunk) {
        replies.push({ content: chunk });
      }
      turns.push({ no, prologue: isPrologue, label: heading, user, replies });
    }

    return { kind: 'book', book: finalizeBook({ title, chatTitle, turns }) };
  }

  // ---------- 4. HTML 파서 (crack-chat-plus HTML 및 단독 소장본 HTML 재불러오기) ----------
  function parseHtmlText(raw, filename = '') {
    // 단독 소장본 HTML 안에 내장된 원본 책 데이터가 있으면 100% 무손실 복원!
    const embedMatch = raw.match(/<script[^>]*id="crack-library-book-data"[^>]*>([\s\S]*?)<\/script>/i);
    if (embedMatch) {
      try { return parseJsonText(embedMatch[1].trim(), filename); } catch (_) {}
    }

    const doc = new DOMParser().parseFromString(raw, 'text/html');
    const title = (doc.querySelector('header h1, h1')?.textContent || doc.title || filename.replace(/\.[^.]+$/, '') || '크랙 대화').trim();
    const sections = [...doc.querySelectorAll('section.t')];
    if (!sections.length) {
      return parseTxtText(doc.body?.innerText || raw, filename);
    }

    const htmlToContent = txEl => {
      if (!txEl) return '';
      const clone = txEl.cloneNode(true);
      clone.querySelectorAll('img').forEach(img => {
        const src = img.getAttribute('src') || '';
        if (src) img.replaceWith(`\n![](${src})\n`);
      });
      return clone.textContent || '';
    };

    const turns = sections.map((sec, idx) => {
      const label = (sec.querySelector('h2')?.textContent || '').trim();
      const isPrologue = label === '프롤로그' || sec.id === 'p';
      const noM = label.match(/(\d+)/);
      const no = isPrologue ? 0 : (noM ? Number(noM[1]) : idx + 1);
      let user = null;
      const replies = [];

      for (const mEl of sec.querySelectorAll(':scope > .m')) {
        const isUser = mEl.classList.contains('u');
        const tx = htmlToContent(mEl.querySelector('.tx'));
        const imgs = [...mEl.querySelectorAll('.pics img')].map(i => i.getAttribute('src')).filter(Boolean);
        const timeTxt = mEl.querySelector('time')?.textContent?.trim() || null;
        const msgObj = { content: tx, images: imgs, createdAt: timeTxt };
        if (isUser) user = msgObj;
        else replies.push(msgObj);
      }
      return { no, prologue: isPrologue, label, user, replies };
    });

    return { kind: 'book', book: finalizeBook({ title, turns }) };
  }

  // ---------- 5. EPUB / ZIP 파일 파서 ----------
  async function parseArchiveFile(file) {
    const buf = await file.arrayBuffer();
    const entries = await unzipBuffer(buf);
    const dec = new TextDecoder('utf-8');

    // 1) 크랙 라이브러리 ZIP 백업인지 확인
    if (entries.has('crack-library-backup.json')) {
      const txt = dec.decode(entries.get('crack-library-backup.json'));
      return parseJsonText(txt, file.name);
    }

    // 2) ZIP 안에 .book.json / .txt / .json / .md 파일들이 여러 개 들어 있는 경우
    const opfEntry = [...entries.keys()].find(k => k.endsWith('.opf'));
    if (!opfEntry) {
      const books = [];
      for (const [name, bytes] of entries.entries()) {
        if (/\.(json|txt|md|html)$/i.test(name)) {
          const text = dec.decode(bytes);
          const res = parseTextByExt(text, name);
          if (res.kind === 'book') books.push(res.book);
          else if (res.kind === 'backup') return res;
        }
      }
      return { kind: 'books', books };
    }

    // 3) EPUB (crack-chat-plus EPUB 포함)
    const opfXml = dec.decode(entries.get(opfEntry));
    const opfDoc = new DOMParser().parseFromString(opfXml, 'application/xml');
    let title = (opfDoc.querySelector('title')?.textContent || file.name.replace(/\.epub$/i, '')).replace(/\s*·\s*\d+-\d+턴$/, '').trim();

    const chapterKeys = [...entries.keys()]
      .filter(k => /OEBPS\/c\d+\.xhtml$/i.test(k) || (/\.xhtml$/i.test(k) && !/(nav|info)\.xhtml$/i.test(k)))
      .sort();

    const turns = [];
    for (const key of chapterKeys) {
      const xhtml = dec.decode(entries.get(key));
      const doc = new DOMParser().parseFromString(xhtml, 'application/xhtml+xml');
      const secs = [...doc.querySelectorAll('section.t')];
      if (secs.length) {
        for (const sec of secs) {
          const label = (sec.querySelector('h2')?.textContent || '').trim();
          const isPrologue = label === '프롤로그';
          const noM = label.match(/(\d+)/);
          let user = null;
          const replies = [];
          for (const mEl of sec.querySelectorAll(':scope > div.m')) {
            const isU = mEl.classList.contains('u');
            const pList = [...mEl.querySelectorAll('p:not(.who):not(.img)')];
            const content = pList.map(p => {
              const c = p.cloneNode(true);
              c.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
              return c.textContent || '';
            }).join('\n\n');
            const imgs = [...mEl.querySelectorAll('p.img a')].map(a => a.getAttribute('href')).filter(Boolean);
            if (isU) user = { content, images: imgs };
            else replies.push({ content, images: imgs });
          }
          turns.push({ no: isPrologue ? 0 : (noM ? Number(noM[1]) : null), prologue: isPrologue, label, user, replies });
        }
      } else {
        const bodyText = doc.body?.textContent?.trim();
        if (bodyText) turns.push({ replies: [{ content: bodyText }] });
      }
    }
    return { kind: 'book', book: finalizeBook({ title, turns }) };
  }

  function parseTextByExt(text, filename = '') {
    const lower = filename.toLowerCase();
    const trimmed = text.trim();
    if (lower.endsWith('.json') || trimmed.startsWith('{')) return parseJsonText(text, filename);
    if (lower.endsWith('.html') || lower.endsWith('.htm') || /^<!doctype html|^<html/i.test(trimmed)) return parseHtmlText(text, filename);
    if (lower.endsWith('.md') && !/={4,}\s*TURN\s+/.test(text)) return parseMdText(text, filename);
    return parseTxtText(text, filename);
  }

  async function parseAnyFile(file) {
    const lower = (file.name || '').toLowerCase();
    if (lower.endsWith('.epub') || lower.endsWith('.zip')) {
      return parseArchiveFile(file);
    }
    const text = await file.text();
    return parseTextByExt(text, file.name);
  }

  // ---------- 웹소설 문단 AST 조판기 (크랙 상태줄 · 대사 태그 `이름 | 대사` · 삽화 · 대사 강조) ----------
  const RE_HUD_LINE = /^(?:p\.\s*\d+\b.*|>\s*p\.\s*\d+.*|```[^`\n]{2,120}```|\[\s*\d{4}[년./-].*\])$/i;
  const RE_MULTI_PIPE_STATUS = /^[^|\n｜]{1,24}[|｜][^|\n｜]{1,36}[|｜].+$/;
  const RE_PIPE_DIALOGUE = /^(?:\*\*([^*\n|｜]{1,20})\*\*|([^\s|｜*<>"“][^\n|｜*<>"“]{0,17}))\s*[|｜]\s*(.+)$/;
  const RE_SPEAKER_LINE = /^(?:—|―|--)\s*\*\*([^*]+)\*\*\.?\s*$|^(?:—|―)\s*([^\n"—]{1,24})\s*$/;
  const RE_HR_LINE = /^\s*(?:---+|\*\*\*+|___+)\s*$/;
  const RE_SINGLE_IMG = new RegExp(
    String.raw`^\s*(?:\[!\[([^\]]*)\]\(\s*(${IMG_URL_BODY})(?:\s+"[^"]*")?\s*\)\]\([^)\n]*\)|!\[([^\]]*)\]\(\s*(${IMG_URL_BODY})(?:\s+"[^"]*")?\s*\))\s*$`
  );
  const RE_SINGLE_HTML_IMG = /^\s*<img\b[^>]*?\bsrc=["']((?:https?:\/\/|data:image\/|\.?\/?assets\/)[^"']+)["'][^>]*>\s*$/i;
  const RE_MD_IMG_LINKS_LINE = /^\s*(?:\[이미지\s*\d*\]\(\s*https?:\/\/[^\s)]+\s*\)(?:\s*·\s*)?)+\s*$/;
  const RE_RAW_IMG_URL = /^\s*(https?:\/\/\S+\.(?:png|jpe?g|webp|gif|avif)(?:\?\S*)?)\s*$/i;

  function escHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // 문단 안의 **굵게**, *지문*, "대사" / “대사” 서식 렌더링
  function formatNovelInline(text, { highlightDialogue = true } = {}) {
    let safe = escHtml(text);
    // **굵게**
    safe = safe.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
    // *이탤릭/지문*
    safe = safe.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em class="nar">$2</em>');
    // 큰따옴표 대사 강조 ("..." 또는 “...”)
    if (highlightDialogue) {
      safe = safe.replace(/(&quot;[^&\n]*?&quot;|“[^”\n]+?”)/g, '<span class="nv-dlg">$1</span>');
    }
    return safe.replace(/\n/g, '<br>');
  }

  /**
   * 메시지 본문을 웹소설 블록 배열로 분해
   * 반환 항목: { type: 'hud'|'speaker'|'illust'|'hr'|'p', text?, url?, alt?, isDialogue?, role }
   */
  function parseMessageBlocks(content, attachedImages = [], role = 'assistant') {
    const cleaned = stripHiddenBlocks(content);
    const lines = cleaned.split('\n');
    const blocks = [];
    const seenImgs = new Set();
    let paraBuf = [];
    let currentSpeaker = '';

    const flushPara = () => {
      if (!paraBuf.length) return;
      const joined = paraBuf.join('\n').trim();
      paraBuf = [];
      if (!joined) return;
      const isDialogue = /^(?:["“‘']|—\s*["“])/.test(joined);
      blocks.push({ type: 'p', text: joined, isDialogue, role, speaker: currentSpeaker });
    };

    for (let i = 0; i < lines.length; i++) {
      const rawLine = lines[i];
      const trimmed = rawLine.trim();

      if (!trimmed) {
        flushPara();
        continue;
      }

      // 1) 인라인 마크다운 이미지 단독 줄 & <img src> & [이미지 1](url) 줄
      const imgM = RE_SINGLE_IMG.exec(trimmed);
      if (imgM) {
        flushPara();
        const alt = imgM[1] || imgM[3] || '';
        const url = imgM[2] || imgM[4];
        seenImgs.add(url);
        blocks.push({ type: 'illust', alt, url, role });
        continue;
      }
      const htmlImgM = RE_SINGLE_HTML_IMG.exec(trimmed);
      if (htmlImgM) {
        flushPara();
        seenImgs.add(htmlImgM[1]);
        blocks.push({ type: 'illust', alt: '', url: htmlImgM[1], role });
        continue;
      }
      if (RE_MD_IMG_LINKS_LINE.test(trimmed)) {
        flushPara();
        let lm;
        RE_IMG_LINK_MD.lastIndex = 0;
        while ((lm = RE_IMG_LINK_MD.exec(trimmed))) {
          seenImgs.add(lm[1]);
          blocks.push({ type: 'illust', alt: '', url: lm[1], role });
        }
        continue;
      }
      const rawImgM = RE_RAW_IMG_URL.exec(trimmed);
      if (rawImgM) {
        flushPara();
        seenImgs.add(rawImgM[1]);
        blocks.push({ type: 'illust', alt: '', url: rawImgM[1], role });
        continue;
      }

      // 문장 중간에 섞인 마크다운 이미지 분리
      if (trimmed.includes('![')) {
        RE_LINKED_OR_PLAIN_IMG_MD.lastIndex = 0;
        if (RE_LINKED_OR_PLAIN_IMG_MD.test(trimmed)) {
          flushPara();
          let last = 0, m;
          RE_LINKED_OR_PLAIN_IMG_MD.lastIndex = 0;
          while ((m = RE_LINKED_OR_PLAIN_IMG_MD.exec(trimmed))) {
            const before = trimmed.slice(last, m.index).trim();
            if (before) blocks.push({ type: 'p', text: before, isDialogue: /^["“]/.test(before), role, speaker: currentSpeaker });
            const alt = m[1] || m[3] || '';
            const url = m[2] || m[4];
            seenImgs.add(url);
            blocks.push({ type: 'illust', alt, url, role });
            last = m.index + m[0].length;
          }
          const after = trimmed.slice(last).trim();
          if (after) blocks.push({ type: 'p', text: after, isDialogue: /^["“]/.test(after), role, speaker: currentSpeaker });
          continue;
        }
      }

      // 2) 장면 구분선
      if (RE_HR_LINE.test(trimmed)) {
        flushPara();
        blocks.push({ type: 'hr', role });
        continue;
      }

      // 3) HUD / 상태창 줄 (이름｜옷｜장소 다중 파이프 줄 또는 머리줄)
      if (RE_MULTI_PIPE_STATUS.test(trimmed) || (i < 4 && (RE_HUD_LINE.test(trimmed) || (trimmed.startsWith('>') && trimmed.length < 140)))) {
        flushPara();
        const cleanHud = trimmed.replace(/^>\s*/, '').replace(/^```|```$/g, '').trim();
        blocks.push({ type: 'hud', text: cleanHud, role });
        continue;
      }

      // 4) 크랙 표준 파이프 대사 태그 (`김숙자 | 안녕?` 또는 `김숙자｜"안녕?"`)
      const pipeM = RE_PIPE_DIALOGUE.exec(trimmed);
      if (pipeM) {
        flushPara();
        const spName = (pipeM[1] || pipeM[2] || '').trim();
        const spoken = (pipeM[3] || '').trim();
        currentSpeaker = spName;
        blocks.push({ type: 'pipe_dlg', speaker: spName, text: spoken, isDialogue: true, role });
        continue;
      }

      // 5) 줄바꿈 화자 태그
      const spM = RE_SPEAKER_LINE.exec(trimmed);
      if (spM) {
        flushPara();
        currentSpeaker = (spM[1] || spM[2] || '').trim();
        blocks.push({ type: 'speaker', text: currentSpeaker, role });
        continue;
      }

      // 5) 일반 서술/대사 줄: 대사가 새로 시작되거나 직전 줄이 완결된 문단이면 자연스럽게 문단 분리
      if (paraBuf.length && (/^["“‘]/.test(trimmed) || /["”’]\s*$/.test(paraBuf[paraBuf.length - 1]))) {
        flushPara();
      }
      paraBuf.push(trimmed);
    }
    flushPara();

    for (const u of (attachedImages || [])) {
      if (u && !seenImgs.has(u)) {
        seenImgs.add(u);
        blocks.push({ type: 'illust', alt: '', url: u, role });
      }
    }
    return blocks;
  }

  // 책을 N턴 단위 회차(챕터)로 나누기
  function splitBookChapters(book, turnsPerChapter = 20) {
    const turns = book?.turns || [];
    if (!turns.length) return [];
    const size = Math.max(5, Number(turnsPerChapter) || 20);
    const chapters = [];
    let idx = 0;

    // 프롤로그가 있으면 첫 회차에 포함하거나 단독 프롤로그 회차로 구성
    if (turns[0]?.prologue && turns.length > 1) {
      chapters.push({
        index: 0,
        title: '프롤로그',
        subtitle: extractFirstHud(turns[0]) || book.subtitle || '',
        turns: [turns[0]],
      });
      idx = 1;
    }

    let ep = 1;
    for (let i = idx; i < turns.length; i += size) {
      const slice = turns.slice(i, i + size);
      const firstNo = slice[0]?.no ?? (i + 1);
      const lastNo = slice[slice.length - 1]?.no ?? (i + slice.length);
      const hudHint = extractFirstHud(slice[0]);
      chapters.push({
        index: chapters.length,
        title: `제 ${ep}화`,
        subtitle: `${firstNo === lastNo ? `${firstNo}턴` : `${firstNo} ~ ${lastNo}턴`}${hudHint ? ` · ${hudHint}` : ''}`,
        turns: slice,
      });
      ep++;
    }
    return chapters;
  }

  function extractFirstHud(turn) {
    if (!turn) return '';
    const firstMsg = turn.replies?.[0] || turn.user;
    if (!firstMsg) return '';
    const lines = stripHiddenBlocks(firstMsg.content).split('\n').slice(0, 3);
    for (const l of lines) {
      const t = l.trim();
      if (/^p\.\s*\d+/i.test(t)) return t.replace(/^p\.\s*\d+\s*[·|/-]?\s*/i, '').slice(0, 36);
    }
    return '';
  }

  global.CrackParser = {
    uid,
    escHtml,
    COVER_PALETTES,
    stripHiddenBlocks,
    finalizeBook,
    parseAnyFile,
    parseJsonText,
    parseTxtText,
    parseMdText,
    parseHtmlText,
    parseMessageBlocks,
    formatNovelInline,
    splitBookChapters,
    collectBookImages,
  };
})(window);
