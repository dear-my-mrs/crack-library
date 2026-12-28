// ==UserScript==
// @name         크랙 라이브러리 연동
// @namespace    https://github.com/dear-my-mrs/crack-library
// @version      1.2.2
// @icon         data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='5.5' x2='0' y2='122.5' gradientUnits='userSpaceOnUse'%3E%3Cstop offset='0' stop-color='%232C9BFF'/%3E%3Cstop offset='1' stop-color='%23047CFF'/%3E%3C/linearGradient%3E%3C/defs%3E%3Cpath d='M122.5 64.0 L122.4 68.9 L122.0 73.2 L121.5 77.2 L120.7 81.1 L119.7 84.8 L118.4 88.4 L117.0 91.9 L115.3 95.2 L113.5 98.3 L111.4 101.3 L109.1 104.1 L106.7 106.7 L104.1 109.1 L101.3 111.4 L98.3 113.5 L95.2 115.3 L91.9 117.0 L88.4 118.4 L84.8 119.7 L81.1 120.7 L77.2 121.5 L73.2 122.0 L68.9 122.4 L64.0 122.5 L59.1 122.4 L54.8 122.0 L50.8 121.5 L46.9 120.7 L43.2 119.7 L39.6 118.4 L36.1 117.0 L32.8 115.3 L29.7 113.5 L26.7 111.4 L23.9 109.1 L21.3 106.7 L18.9 104.1 L16.6 101.3 L14.5 98.3 L12.7 95.2 L11.0 91.9 L9.6 88.4 L8.3 84.8 L7.3 81.1 L6.5 77.2 L6.0 73.2 L5.6 68.9 L5.5 64.0 L5.6 59.1 L6.0 54.8 L6.5 50.8 L7.3 46.9 L8.3 43.2 L9.6 39.6 L11.0 36.1 L12.7 32.8 L14.5 29.7 L16.6 26.7 L18.9 23.9 L21.3 21.3 L23.9 18.9 L26.7 16.6 L29.7 14.5 L32.8 12.7 L36.1 11.0 L39.6 9.6 L43.2 8.3 L46.9 7.3 L50.8 6.5 L54.8 6.0 L59.1 5.6 L64.0 5.5 L68.9 5.6 L73.2 6.0 L77.2 6.5 L81.1 7.3 L84.8 8.3 L88.4 9.6 L91.9 11.0 L95.2 12.7 L98.3 14.5 L101.3 16.6 L104.1 18.9 L106.7 21.3 L109.1 23.9 L111.4 26.7 L113.5 29.7 L115.3 32.8 L117.0 36.1 L118.4 39.6 L119.7 43.2 L120.7 46.9 L121.5 50.8 L122.0 54.8 L122.4 59.1Z' fill='url%28%23g%29'/%3E%3Cpath d='M28.5 38.5C39.5 34.8 50.8 36.6 60.5 43.2V91.8C50.8 85.4 39.5 83.8 28.5 87.4C26 88.2 24 86.4 24 83.8V42.4C24 40.3 25.9 39.4 28.5 38.5Z' fill='%23fff'/%3E%3Cpath d='M99.5 38.5C88.5 34.8 77.2 36.6 67.5 43.2V91.8C77.2 85.4 88.5 83.8 99.5 87.4C102 88.2 104 86.4 104 83.8V42.4C104 40.3 102.1 39.4 99.5 38.5Z' fill='%23fff'/%3E%3C/svg%3E
// @description  크랙(crack.wrtn.ai) 2,000턴+ 장편 채팅과 크랙 페인터(AI 삽화)까지 1턴부터 빠짐없이 읽어 macOS 웹소설 리더·다이어리 「크랙 라이브러리」 서재로 보내거나 파일로 저장해요.
// @author       dear-my-mrs
// @match        https://crack.wrtn.ai/*
// @downloadURL  https://raw.githubusercontent.com/dear-my-mrs/crack-library/main/userscript/crack-library.user.js
// @updateURL    https://raw.githubusercontent.com/dear-my-mrs/crack-library/main/userscript/crack-library.user.js
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-idle
// ==/UserScript==

(() => {
  'use strict';

  const DEFAULT_LIBRARY_URL = 'https://dear-my-mrs.github.io/crack-library/';
  const API = 'https://crack-api.wrtn.ai/crack-gen';
  const PAGE_LIMITS = [500, 200, 100];
  const ROW_MARK = 'data-crack-library';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const getLibraryUrl = () => {
    try { return GM_getValue('libraryUrl', DEFAULT_LIBRARY_URL) || DEFAULT_LIBRARY_URL; }
    catch { return DEFAULT_LIBRARY_URL; }
  };

  function readToken() {
    const m = document.cookie.match(/(?:^|;\s*)access_token=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  }

  function routeChat(path = location.pathname) {
    const m = String(path).match(/\/stories\/([^/]+)\/episodes\/([0-9a-f]{24})/i);
    return m ? { storyId: m[1], chatId: m[2] } : null;
  }

  const idTime = id => /^[0-9a-f]{24}$/i.test(id || '') ? new Date(parseInt(id.slice(0, 8), 16) * 1000).toISOString() : null;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function wait(ms, signal) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(resolve, ms);
      signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
    });
  }

  async function api(path, signal, quick = false) {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(API + path, {
        headers: {
          accept: 'application/json, text/plain, */*',
          authorization: `Bearer ${readToken()}`,
          platform: 'web',
          'wrtn-locale': 'ko-KR',
        },
        signal,
      });
      if (res.ok) {
        const body = await res.json();
        return body && typeof body === 'object' && 'data' in body ? body.data : body;
      }
      if (res.status === 401 && attempt < 1) { await wait(1200, signal); continue; }
      if ((res.status === 429 || (res.status >= 500 && !quick)) && attempt < 5) {
        const after = Number(res.headers.get('retry-after'));
        await wait(after > 0 ? Math.min(after, 20) * 1000 : Math.min(8000, 700 * (2 ** attempt)), signal);
        continue;
      }
      const err = new Error(res.status === 401 ? '로그인이 풀렸어요. 크랙을 새로고침한 뒤 다시 눌러 주세요.' : `크랙 서버 응답 오류 (HTTP ${res.status})`);
      err.status = res.status;
      throw err;
    }
  }

  // 2,000턴+ 초장편 채팅방도 프롤로그·1턴까지 단 1개도 빠짐없이 안전하게 전체 조회
  async function fetchAllMessages(chatId, onProgress, signal) {
    const ends = [false, true].map(asc => ({ asc, list: [], cursor: null, cursors: new Set(), done: false }));
    const owner = new Map();
    let sizeIdx = 0, pages = 0;

    for (;;) {
      let got;
      try {
        got = await Promise.all(ends.map(e =>
          e.done || (e.asc && !pages)
            ? null
            : api(`/v3/chats/${chatId}/messages?limit=${PAGE_LIMITS[sizeIdx]}${e.asc ? '&sortOrder=asc' : ''}${e.cursor ? `&cursor=${encodeURIComponent(e.cursor)}` : ''}`, signal, sizeIdx < PAGE_LIMITS.length - 1)
        ));
      } catch (err) {
        if (signal?.aborted) throw err;
        if (sizeIdx < PAGE_LIMITS.length - 1) { sizeIdx++; continue; }
        throw err;
      }
      pages++;
      let met = false;
      for (const [i, e] of ends.entries()) {
        const data = got[i];
        if (!data) continue;
        const list = Array.isArray(data.messages) ? data.messages : [];
        for (const m of list) {
          if (!m || !m._id) continue;
          const has = owner.get(m._id);
          if (has === undefined) { owner.set(m._id, i); e.list.push(m); }
          else if (has !== i) met = true;
        }
        const next = data.nextCursor ? String(data.nextCursor) : '';
        if (!data.hasNext || !next || !list.length || e.cursors.has(next)) {
          e.done = true;
          if (!e.asc || ends[0].done) met = true;
          continue;
        }
        e.cursors.add(next);
        e.cursor = next;
      }
      onProgress?.(owner.size, pages);
      if (met || (ends[0].done && ends[1].done)) {
        return ends[0].list.concat(ends[1].list.reverse());
      }
      await wait(60, signal);
    }
  }

  async function fetchSummaries(chatId, signal) {
    const list = [];
    let cursor = '';
    for (let page = 0; page < 120; page++) {
      try {
        const data = await api(`/v3/chats/${chatId}/summaries?limit=20&type=longTerm&orderBy=oldest&filter=all${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, signal);
        const items = Array.isArray(data?.summaries) ? data.summaries : [];
        for (const s of items) {
          if (s?._id) list.push({ id: s._id, title: String(s.title || '').trim(), summary: String(s.summary || '').trim() });
        }
        if (!data?.nextCursor || !items.length) break;
        cursor = String(data.nextCursor);
      } catch {
        break;
      }
    }
    return list;
  }

  // ---------- 크랙 페인터(IndexedDB 'crack-painter') 로컬 AI 삽화 자동 병합 ----------
  // 크랙 페인터의 Site.fingerprint(djb2, base36)와 100% 동일한 해시
  function kpFingerprint(s) {
    const str = String(s || '');
    let h = 5381;
    for (let i = 0; i < str.length; i += 1) h = (Math.imul(h, 33) + str.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }

  function kpPlainText(md) {
    return String(md || '')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/\[CB-NOTE\][\s\S]*?\[\/CB-NOTE\]/gi, ' ')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_~`#>]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function insertIllustrationAtParagraph(rawContent, paraIdx, mdImgTag) {
    const text = String(rawContent ?? '').replace(/\r\n?/g, '\n');
    const parts = text.split(/\n{2,}/);
    const visIndices = [];
    for (let i = 0; i < parts.length; i++) {
      const tr = parts[i].trim();
      if (!tr) continue;
      if (/^<!--[\s\S]*-->$/.test(tr) || /^\[CB-NOTE\][\s\S]*\[\/CB-NOTE\]$/i.test(tr) || /^```[\s\S]*```$/.test(tr)) continue;
      visIndices.push(i);
    }
    if (!visIndices.length) return text ? `${text}\n\n${mdImgTag}` : mdImgTag;
    const targetVis = Math.max(0, Math.min(Number(paraIdx) || 0, visIndices.length - 1));
    const insertAfterPart = visIndices[targetVis];
    parts.splice(insertAfterPart + 1, 0, mdImgTag);
    return parts.join('\n\n');
  }

  async function openCrackPainterDbReadOnly() {
    if (typeof indexedDB === 'undefined') return null;
    if (typeof indexedDB.databases === 'function') {
      try {
        const dbs = await indexedDB.databases();
        if (!dbs.some(d => d && d.name === 'crack-painter')) return null;
      } catch {}
    }
    return await new Promise(resolve => {
      let abortedEmpty = false;
      let req;
      try { req = indexedDB.open('crack-painter'); } catch { resolve(null); return; }
      req.onupgradeneeded = ev => {
        if (ev.oldVersion === 0) {
          abortedEmpty = true;
          try { ev.target.transaction.abort(); } catch {}
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        if (abortedEmpty || !db.objectStoreNames.contains('records') || !db.objectStoreNames.contains('images')) {
          try { db.close(); } catch {}
          resolve(null);
          return;
        }
        resolve(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    });
  }

  function idbReq(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function blobToCompactDataUrl(blob, maxDim = 1440, quality = 0.88) {
    if (!(blob instanceof Blob)) return '';
    try {
      const bmp = await createImageBitmap(blob);
      const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      cv.getContext('2d').drawImage(bmp, 0, 0, w, h);
      bmp.close?.();
      return cv.toDataURL('image/webp', quality);
    } catch {
      return await new Promise((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result || ''));
        fr.onerror = () => rej(fr.error);
        fr.readAsDataURL(blob);
      });
    }
  }

  async function collectCrackPainterMap(chatId, allMessages, chain, onProgress) {
    const db = await openCrackPainterDbReadOnly();
    if (!db) return { contentOverrides: new Map(), offlineImages: {}, count: 0 };

    try {
      const recTx = db.transaction('records', 'readonly');
      const recStore = recTx.objectStore('records');
      let roomRecs = [];
      if (recStore.indexNames.contains('room')) {
        roomRecs = (await idbReq(recStore.index('room').getAll(chatId))) || [];
      } else {
        const all = (await idbReq(recStore.getAll())) || [];
        roomRecs = all.filter(r => r && r.roomId === chatId);
      }
      if (!roomRecs.length) return { contentOverrides: new Map(), offlineImages: {}, count: 0 };

      const recByKey = new Map();
      for (const r of roomRecs) {
        if (r && r.messageKey && Array.isArray(r.history) && r.history.length) {
          recByKey.set(r.messageKey, r);
        }
      }
      if (!recByKey.size) return { contentOverrides: new Map(), offlineImages: {}, count: 0 };

      // 같은 turnId(답변 재생성 n/m 묶음)에 속한 모든 메시지 _id 수집 -> data-message-group-id 완벽 매칭
      const turnIdToIds = new Map();
      for (const m of allMessages) {
        if (!m || !m.turnId) continue;
        let set = turnIdToIds.get(m.turnId);
        if (!set) { set = new Set(); turnIdToIds.set(m.turnId, set); }
        if (m._id) set.add(String(m._id));
        if (m.id) set.add(String(m.id));
        if (m.messageGroupId) set.add(String(m.messageGroupId));
      }

      // 현재 화면 DOM에 렌더링된 .kp-figure[data-key] 직접 매핑 보조
      const domIdToKey = new Map();
      for (const g of document.querySelectorAll('[data-message-group-id]')) {
        const gid = g.getAttribute('data-message-group-id');
        const fig = g.querySelector('.kp-figure[data-key]');
        if (gid && fig?.dataset?.key) domIdToKey.set(gid, fig.dataset.key);
      }

      const matched = [];
      for (const m of chain) {
        if (!m || m.role === 'user') continue;
        const candIds = new Set();
        if (m._id) candIds.add(String(m._id));
        if (m.id) candIds.add(String(m.id));
        if (m.messageGroupId) candIds.add(String(m.messageGroupId));
        if (m.turnId) {
          candIds.add(String(m.turnId));
          const sibs = turnIdToIds.get(m.turnId);
          if (sibs) for (const sid of sibs) candIds.add(sid);
        }

        let hit = null;
        for (const cid of candIds) {
          const domKey = domIdToKey.get(cid);
          if (domKey && recByKey.has(domKey)) { hit = recByKey.get(domKey); break; }
          const hashed = `msg_${kpFingerprint(cid)}`;
          if (recByKey.has(hashed)) { hit = recByKey.get(hashed); break; }
        }
        if (!hit) {
          const plain = kpPlainText(m.content).slice(0, 4000);
          if (plain) {
            const tKey = `text_${kpFingerprint(plain)}`;
            if (recByKey.has(tKey)) hit = recByKey.get(tKey);
          }
        }
        if (hit) matched.push({ msg: m, rec: hit });
      }

      const contentOverrides = new Map();
      const offlineImages = {};
      let count = 0;

      for (let i = 0; i < matched.length; i++) {
        const { msg, rec } = matched[i];
        const idx = Math.max(0, Math.min(rec.history.length - 1, Number(rec.index) || 0));
        const shot = rec.history[idx];
        if (!shot?.imageId) continue;
        try {
          const blob = await idbReq(db.transaction('images', 'readonly').objectStore('images').get(shot.imageId));
          if (!blob) continue;
          const dataUrl = await blobToCompactDataUrl(blob);
          if (!dataUrl) continue;
          const syntheticUrl = `https://crack-painter.local/img/${encodeURIComponent(shot.imageId)}.webp`;
          const safeAlt = String(rec.title || '').replace(/[\[\]\r\n]/g, ' ').trim();
          offlineImages[syntheticUrl] = dataUrl;
          contentOverrides.set(
            msg._id,
            insertIllustrationAtParagraph(msg.content, rec.paragraph, `![${safeAlt}](${syntheticUrl})`)
          );
          count++;
          onProgress?.(count, matched.length);
        } catch {}
      }

      return { contentOverrides, offlineImages, count };
    } finally {
      try { db.close(); } catch {}
    }
  }

  function extractActiveChain(messages) {
    if (!Array.isArray(messages) || !messages.length) return [];
    const byTurn = new Map();
    for (const m of messages) if (m?.turnId && !byTurn.has(m.turnId)) byTurn.set(m.turnId, m);
    const chain = [], seen = new Set();
    let cur = messages[0] || null;
    while (cur && cur.turnId && !seen.has(cur.turnId)) {
      seen.add(cur.turnId);
      chain.push(cur);
      cur = cur.parentTurnId ? byTurn.get(cur.parentTurnId) : null;
    }
    if (chain.length <= 1 && messages.length > 2) {
      return [...messages].reverse();
    }
    chain.reverse();
    return chain;
  }

  function buildBookPayload(route, chat, chain, memories, painterData = null) {
    const contentOverrides = painterData?.contentOverrides || new Map();
    const offlineImages = painterData?.offlineImages || {};

    const extractImgs = m => {
      const out = [];
      for (const src of [m.situationImages, m.images, m.imageUrls, m.media, m.attachments]) {
        if (!Array.isArray(src)) continue;
        for (const it of src) {
          const u = typeof it === 'string' ? it : (it?.url || it?.imageUrl || it?.origin || it?.src);
          if (u && /^https?:\/\//i.test(u) && !out.includes(String(u))) out.push(String(u));
        }
      }
      return out;
    };

    const turns = [];
    let tCur = null;
    for (const m of chain) {
      const role = m.role === 'user' ? 'user' : 'assistant';
      const isPrologue = role !== 'user' && (m.isPrologue === true || !m.parentTurnId);
      const rawContent = contentOverrides.has(m._id) ? contentOverrides.get(m._id) : String(m.content ?? '');
      const norm = {
        content: rawContent,
        images: extractImgs(m),
        createdAt: idTime(m._id),
        model: m.crackerModel || '',
      };
      if (role === 'user' || !tCur || tCur.replies.length > 0) {
        tCur = { no: null, prologue: isPrologue, user: role === 'user' ? norm : null, replies: [] };
        turns.push(tCur);
        if (role === 'user') continue;
      }
      tCur.replies.push(norm);
    }

    let n = 1;
    for (const t of turns) {
      if (t.prologue) { t.no = 0; t.label = '프롤로그'; }
      else { t.no = n++; t.label = `${t.no}턴`; }
    }

    const story = chat?.story || {};
    const title = story.name || chat?.title || document.title.replace(/\s*\|\s*크랙\s*$/, '').trim() || '크랙 대화';
    const userNote = typeof story.userNote === 'string' ? story.userNote : (story.userNote?.content || '');
    const coverImage = story.profileImage?.origin || story.profileImage?.url || story.profileImageUrl || story.thumbnail || story.coverImage || '';

    return {
      title,
      coverImage,
      offlineImages,
      meta: {
        title,
        chatTitle: chat?.title || '',
        coverImage,
        storyId: route.storyId,
        chatId: route.chatId,
        userNote,
        painterImages: painterData?.count || 0,
        savedAt: new Date().toISOString(),
        app: 'Crack Library Bridge 1.2.0',
      },
      memories,
      turns,
    };
  }

  // ---------- macOS 미니 진행/전송 창 (Shadow DOM) ----------
  let openHost = null;
  function openBridgeModal() {
    const route = routeChat();
    if (!route) {
      alert('크랙 라이브러리: 먼저 내보낼 크랙 채팅방을 열어 주세요!');
      return;
    }
    if (openHost) { openHost.remove(); openHost = null; }

    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        :host { all: initial; }
        .bg { position: fixed; inset: 0; z-index: 2147483640; background: rgba(0,0,0,.28); backdrop-filter: blur(2px); display: flex; align-items: flex-start; justify-content: center; padding-top: 64px; font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Pretendard Variable", "Apple SD Gothic Neo", sans-serif; }
        .win { width: 400px; max-width: calc(100vw - 28px); background: #f5f5f7; color: rgba(0,0,0,.88); border-radius: 12px; box-shadow: 0 22px 70px rgba(0,0,0,.32), 0 0 0 .5px rgba(0,0,0,.18); overflow: hidden; }
        @media (prefers-color-scheme: dark) {
          .win { background: #252528; color: rgba(255,255,255,.9); box-shadow: 0 22px 70px rgba(0,0,0,.65), 0 0 0 .5px rgba(255,255,255,.14); }
          .hd { border-color: rgba(255,255,255,.1) !important; background: rgba(38,38,42,.85) !important; }
          .box { background: #303034 !important; border-color: rgba(255,255,255,.1) !important; }
          .btn { background: #3c3c40 !important; color: #fff !important; border-color: rgba(255,255,255,.12) !important; }
          .sub { color: rgba(255,255,255,.58) !important; }
        }
        .hd { display: flex; align-items: center; justify-content: space-between; padding: 11px 14px; background: rgba(245,245,247,.88); border-bottom: .5px solid rgba(0,0,0,.1); }
        .lights { display: flex; gap: 7px; }
        .dot { width: 12px; height: 12px; border-radius: 50%; border: 0; padding: 0; cursor: pointer; }
        .dot.r { background: #ff5f57; } .dot.y { background: #febc2e; } .dot.g { background: #28c840; }
        .bd { padding: 16px; display: flex; flex-direction: column; gap: 12px; }
        .box { background: #fff; border: .5px solid rgba(0,0,0,.1); border-radius: 9px; padding: 11px 13px; }
        .sub { font-size: 12px; color: rgba(0,0,0,.56); }
        .row { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
        .btn { appearance: none; border: .5px solid rgba(0,0,0,.14); background: #fff; color: #111; border-radius: 7px; padding: 6px 13px; font: inherit; font-weight: 550; cursor: pointer; }
        .btn.pri { background: #007aff !important; color: #fff !important; border-color: transparent !important; }
        .btn:disabled { opacity: .45; cursor: default; }
      </style>
      <div class="bg" id="bg">
        <div class="win" onclick="event.stopPropagation()">
          <div class="hd">
            <div class="lights"><button class="dot r" id="closeDot" title="닫기"></button><span class="dot y"></span><span class="dot g"></span></div>
            <strong style="font-size:13px">크랙 라이브러리로 보내기</strong>
            <span style="width:36px"></span>
          </div>
          <div class="bd">
            <div class="box">
              <div style="font-weight:600;margin-bottom:4px">1턴부터 끝까지 전체 대화 + 삽화를 웹소설 책으로 담을까요?</div>
              <div class="sub" id="statusTxt">2,000턴+ 장편 대화는 물론 크랙 페인터(AI 삽화) 이미지까지 원래 문단 위치 그대로 함께 담아 와요. 이미 서재에 있는 방이면 표지·형광펜은 유지한 채 새 턴과 삽화만 합쳐 드려요.</div>
            </div>
            <div class="row">
              <button class="btn" id="btnJson">전체 파일(.json) 받기</button>
              <button class="btn pri" id="btnSend">서재 열어서 바로 읽기</button>
            </div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(host);
    openHost = host;

    let ctrl = null;
    const close = () => { ctrl?.abort(); host.remove(); openHost = null; };
    root.getElementById('bg').onclick = close;
    root.getElementById('closeDot').onclick = close;

    const statusEl = root.getElementById('statusTxt');
    const btnSend = root.getElementById('btnSend');
    const btnJson = root.getElementById('btnJson');

    let cachedPayload = null;
    async function collectPayload() {
      if (cachedPayload) return cachedPayload;
      ctrl = new AbortController();
      btnSend.disabled = true;
      btnJson.disabled = true;
      statusEl.textContent = '1턴부터 최신 턴까지 채팅 내역을 모두 불러오는 중이에요…';
      const [chat, messages, memories] = await Promise.all([
        api(`/v3/chats/${route.chatId}`, ctrl.signal).catch(() => null),
        fetchAllMessages(route.chatId, (cnt, pages) => {
          statusEl.textContent = `메시지 ${cnt.toLocaleString('ko-KR')}개 읽는 중… (${pages}페이지)`;
        }, ctrl.signal),
        fetchSummaries(route.chatId, ctrl.signal),
      ]);
      const chain = extractActiveChain(messages);
      const painterData = await collectCrackPainterMap(route.chatId, messages, chain, (cur, tot) => {
        statusEl.textContent = `크랙 페인터 AI 삽화 구워 담는 중… (${cur} / ${tot}장)`;
      }).catch(() => ({ contentOverrides: new Map(), offlineImages: {}, count: 0 }));

      const payload = buildBookPayload(route, chat, chain, memories, painterData);
      const realTurns = payload.turns.filter(t => !t.prologue).length;
      statusEl.textContent = `총 ${realTurns.toLocaleString('ko-KR')}턴${painterData.count ? ` · AI 삽화 ${painterData.count}장` : ''} 완료!`;
      cachedPayload = payload;
      return payload;
    }

    btnSend.onclick = async () => {
      const targetUrl = getLibraryUrl();
      let targetOrigin = '';
      try {
        const parsedUrl = new URL(targetUrl);
        if (!/^https?:$/i.test(parsedUrl.protocol)) throw new Error('지원하지 않는 주소 형식이에요.');
        targetOrigin = parsedUrl.origin;
      } catch {
        statusEl.textContent = '서재 주소가 올바르지 않아요. Tampermonkey 메뉴에서 서재 주소를 확인해 주세요.';
        return;
      }
      const win = window.open(targetUrl, 'crack_library_window');
      if (!win) {
        statusEl.textContent = '브라우저 팝업이 차단되었어요. 팝업 허용 후 다시 누르거나 [전체 파일(.json) 받기]를 써 주세요!';
        return;
      }

      let ready = false;
      let importConfirmed = false;
      const onMsg = ev => {
        if (ev.origin !== targetOrigin || ev.source !== win) return;
        if (ev.data?.type === 'CRACK_LIBRARY_READY') ready = true;
        if (ev.data?.type === 'CRACK_LIBRARY_IMPORT_OK') importConfirmed = true;
      };
      window.addEventListener('message', onMsg);

      try {
        const payload = await collectPayload();
        if (win.closed) {
          throw new Error('서재 탭이 닫혔어요. 아래 [전체 파일(.json) 받기]를 누르면 다시 불러오지 않고 즉시 파일로 저장돼요!');
        }
        statusEl.textContent = '서재 화면으로 책을 넘기는 중…';
        for (let i = 0; i < 40 && !ready && !win.closed; i++) {
          try { win.postMessage({ type: 'CRACK_LIBRARY_PING' }, targetOrigin); } catch {}
          await new Promise(r => setTimeout(r, 250));
        }
        if (win.closed) {
          throw new Error('서재 탭이 닫혔어요. [전체 파일(.json) 받기]로 바로 저장할 수 있어요!');
        }
        if (!ready) {
          throw new Error('서재 창과의 출처 확인(origin)에 실패했어요. [전체 파일(.json) 받기]로 안전하게 저장해 주세요!');
        }
        win.postMessage({ type: 'CRACK_LIBRARY_PUSH_BOOK', payload }, targetOrigin);
        for (let i = 0; i < 16 && !importConfirmed && !win.closed; i++) {
          await new Promise(r => setTimeout(r, 250));
        }
        window.removeEventListener('message', onMsg);
        if (!importConfirmed) {
          statusEl.textContent = '서재 창 응답을 확인하지 못했어요. 서재에 책이 보이지 않으면 [전체 파일(.json) 받기]로 즉시 내려받아 넣어 주세요!';
          btnSend.disabled = false;
          btnJson.disabled = false;
          return;
        }
        close();
      } catch (err) {
        window.removeEventListener('message', onMsg);
        if (err.name !== 'AbortError') {
          statusEl.textContent = '오류: ' + err.message;
          btnSend.disabled = false;
          btnJson.disabled = false;
        }
      }
    };

    btnJson.onclick = async () => {
      try {
        const payload = await collectPayload();
        const turnCnt = payload.turns.filter(t => !t.prologue).length;
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${String(payload.title || '크랙대화').replace(/[\\/:*?"<>|]/g, ' ').trim()}_전체${turnCnt}턴.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        close();
      } catch (err) {
        if (err.name !== 'AbortError') {
          statusEl.textContent = '오류: ' + err.message;
          btnSend.disabled = false;
          btnJson.disabled = false;
        }
      }
    };
  }

  // ---------- 크랙 오른쪽 패널에 「크랙 라이브러리로 보내기」 줄 넣기 ----------
  // 문서 줄무늬 없는 깔끔한 대칭 펼친 책(Material Symbols Outlined import_contacts, weight 400) + 크랙 기본 SVG 속성 그대로 복제
  const OPEN_BOOK_PATH = 'M260-320q47 0 91.5 10.5T440-278v-394q-41-24-87-36t-93-12q-36 0-71.5 7T120-692v396q35-12 69.5-18t70.5-6Zm260 42q44-21 88.5-31.5T700-320q36 0 70.5 6t69.5 18v-396q-33-14-68.5-21t-71.5-7q-47 0-93 12t-87 36v394Zm-40 118q-48-38-104-59t-116-21q-42 0-82.5 11T100-198q-21 11-40.5-1T40-234v-482q0-11 5.5-21T62-752q46-24 96-36t102-12q58 0 113.5 15T480-740q51-30 106.5-45T700-800q52 0 102 12t96 36q11 5 16.5 15t5.5 21v482q0 23-19.5 35t-40.5 1q-37-20-77.5-31T700-240q-60 0-116 21t-104 59ZM280-494Z';

  function buildMatchedBookSvg(sampleSvg) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    if (sampleSvg) {
      for (const attr of ['width', 'height', 'color', 'class']) {
        if (sampleSvg.hasAttribute(attr)) svg.setAttribute(attr, sampleSvg.getAttribute(attr));
      }
      const sampleFill = sampleSvg.getAttribute('fill');
      svg.setAttribute('fill', sampleFill && sampleFill !== 'none' ? sampleFill : 'var(--icon_secondary, currentColor)');
    } else {
      svg.setAttribute('width', '24');
      svg.setAttribute('height', '24');
      svg.setAttribute('fill', 'var(--icon_secondary, currentColor)');
    }
    svg.setAttribute('viewBox', '0 -960 960 960');
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', OPEN_BOOK_PATH);
    svg.appendChild(p);
    return svg;
  }

  function placeRow() {
    if (!routeChat()) return;
    for (const panel of document.querySelectorAll('div.bg-background.border-l')) {
      if (panel.querySelector(`[${ROW_MARK}]`)) continue;

      let anchor = panel.querySelector('[data-ccu-capture-row]') || panel.querySelector('[data-crack-transcript]');
      if (!anchor) {
        const heading = [...panel.querySelectorAll('span,p')].find(e => !e.children.length && e.textContent.trim() === '채팅방 설정');
        for (let el = heading?.nextElementSibling; el && el.querySelector?.('[role="button"]'); el = el.nextElementSibling) anchor = el;
      }
      if (!anchor) {
        anchor = [...panel.querySelectorAll('[role="button"]')].find(r => /^(키보드 단축키|요약 메모리|유저 노트)$/.test(r.textContent.trim()))?.parentElement || null;
      }
      const sample = anchor?.querySelector('[role="button"]');
      if (!sample) continue;

      const wrap = document.createElement('div');
      wrap.className = anchor.className;
      wrap.setAttribute(ROW_MARK, '');

      const row = document.createElement('div');
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      row.className = sample.className;

      const inner = document.createElement('span');
      inner.className = sample.firstElementChild?.className || 'flex space-x-2 items-center';
      const labelCls = sample.querySelector('span span')?.className || 'whitespace-nowrap overflow-hidden text-ellipsis typo-text-sm_leading-none_medium';
      inner.appendChild(buildMatchedBookSvg(sample.querySelector('svg')));
      const txt = document.createElement('span');
      txt.className = labelCls;
      txt.textContent = '크랙 라이브러리로 보내기';
      inner.appendChild(txt);
      row.appendChild(inner);

      row.addEventListener('click', e => { e.stopPropagation(); openBridgeModal(); });
      row.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openBridgeModal(); } });
      wrap.appendChild(row);
      anchor.after(wrap);
    }
  }

  try {
    GM_registerMenuCommand('크랙 라이브러리로 지금 채팅 보내기', openBridgeModal);
    GM_registerMenuCommand('크랙 라이브러리 열기', () => window.open(getLibraryUrl(), 'crack_library_window'));
    GM_registerMenuCommand('서재 주소 변경 (로컬 테스트용)', () => {
      const next = prompt('크랙 라이브러리 웹 주소를 입력해 주세요:', getLibraryUrl());
      if (next && next.trim()) GM_setValue('libraryUrl', next.trim());
    });
  } catch {}

  let timer = 0, until = 0, lastPath = location.pathname;
  const tick = () => {
    timer = 0;
    if (location.pathname !== lastPath) { lastPath = location.pathname; until = Math.max(until, Date.now() + 10000); }
    placeRow();
    if (Date.now() < until) timer = setTimeout(tick, 500);
  };
  const soon = (ms = 3000) => { until = Math.max(until, Date.now() + ms); if (!timer) timer = setTimeout(tick, 250); };
  document.addEventListener('click', () => soon(), true);
  window.addEventListener('popstate', () => soon(10000));
  soon(10000);
})();
