/* 크랙 라이브러리 — 메인 애플리케이션 (서재 · 웹소설 리더 · 표지/발췌 다꾸 스튜디오 · 플레이 다이어리 · 로컬 폴더 소장) */
(function () {
  'use strict';

  const P = window.CrackParser;
  const S = window.CrackStorage;
  const K = window.CrackStickers;
  const X = window.CrackStandalone;
  const Q = window.CrackQrSync;
  const $ = id => document.getElementById(id);
  const esc = P.escHtml;

  let deferredInstallPrompt = null;
  let activeQrSession = null;

  function isRunningStandalone() {
    return Boolean(
      window.matchMedia?.('(display-mode: standalone)').matches ||
      window.matchMedia?.('(display-mode: window-controls-overlay)').matches ||
      window.navigator?.standalone
    );
  }

  function closeActiveQrSession() {
    if (activeQrSession) {
      try { activeQrSession.close(); } catch (_) {}
      activeQrSession = null;
    }
  }

  const DEFAULT_PREFS = {
    appTheme: 'auto', // auto | light | dark
    libView: 'grid',  // grid | list
    libSort: 'recent', // recent | added | title | length
    paper: 'cream',   // white | cream | sepia | dark | oled
    layout: 'scroll', // scroll | paged2 | paged1
    font: 'serif',    // serif | noto | sans | system
    size: 17.5,
    lineHeight: 1.92,
    indent: false,
    dialogueHl: true,
    userMode: 'blend', // blend | subtle | hide
    showHud: true,
    showImages: true,
    imageSize: 'medium', // small | medium | full
    turnsPerChapter: 20,
  };

  const state = {
    nav: 'all', // all | reading | fav | scraps | diary | quoteStudio | settings | tag:<name>
    books: [],
    diaryMap: new Map(), // YYYY-MM-DD -> entry
    customStickers: [],
    prefs: { ...DEFAULT_PREFS },
    folderStatus: { state: 'none', name: '' },
    searchQuery: '',

    // 리더 상태
    readingBookId: null,
    chapterIdx: 0,
    pagedIndex: 0,
    pagedTotal: 1,
    drawerOpen: false,
    drawerTab: 'toc', // toc | hl | mem
    readerSearch: '',
    aaOpen: false,
    stickerTrayOpen: false,
    stickerTrayTarget: 'reader', // reader | diary | quote
    stickerCat: 'all',
    selectedStickerId: null,

    // 다이어리 상태
    calYear: new Date().getFullYear(),
    calMonth: new Date().getMonth(),
    selDate: fmtYmd(new Date()),

    // 발췌 카드 스튜디오 상태
    quoteDraft: {
      quote: '책 본문에서 문단을 눌러 [카드]를 고르거나, 여기에 간직하고 싶은 문장을 직접 적어 보세요.',
      speaker: '',
      bookTitle: '',
      dateLabel: fmtDotDate(new Date()),
      themeId: 'cream',
      align: 'left',
      stickers: [
        { id: 'qs_1', stickerId: 'tape_pink', x: 50, y: 5, size: 110, rot: -2 },
        { id: 'qs_2', stickerId: 'wax_rose', x: 89, y: 14, size: 54, rot: 8 },
      ],
    },
  };

  function fmtYmd(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function fmtDotDate(d) {
    const dt = d instanceof Date ? d : new Date(d);
    if (isNaN(dt)) return '';
    return `${dt.getFullYear()}. ${dt.getMonth() + 1}. ${dt.getDate()}.`;
  }

  let toastTimer = 0;
  function showToast(msg, ms = 3200) {
    const el = $('toast');
    el.innerHTML = `<span class="dot ok"></span><span>${esc(msg)}</span>`;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, ms);
  }

  function applyAppTheme() {
    const t = state.prefs.appTheme;
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
    else document.documentElement.removeAttribute('data-theme');
  }

  async function savePrefs() {
    applyAppTheme();
    await S.idb.setKv('readerPrefs', state.prefs);
  }

  async function reloadDataFromIdb() {
    state.books = await S.idb.getAll('books');
    const diaryList = await S.idb.getAll('diary');
    state.diaryMap = new Map(diaryList.map(d => [d.date, d]));
    state.customStickers = await S.idb.getAll('stickers');
    updateSidebarCounts();
  }

  // 기존 책과 같은 chatId(또는 제목+프롤로그 일치)면 꾸미기·형광펜·표지를 보존한 채 새 턴만 병합 업데이트!
  async function upsertImportedBook(incoming) {
    let match = null;
    if (incoming.chatId) {
      match = state.books.find(b => b.chatId && b.chatId === incoming.chatId);
    }
    if (!match) {
      match = state.books.find(b => b.id === incoming.id);
    }
    if (match) {
      const merged = {
        ...incoming,
        id: match.id,
        title: match.title || incoming.title,
        subtitle: match.subtitle || incoming.subtitle,
        author: match.author || incoming.author,
        tags: match.tags?.length ? match.tags : incoming.tags,
        favorite: match.favorite,
        cover: match.cover || incoming.cover,
        highlights: { ...(incoming.highlights || {}), ...(match.highlights || {}) },
        stickers: match.stickers?.length ? match.stickers : (incoming.stickers || []),
        offlineImages: { ...(incoming.offlineImages || {}), ...(match.offlineImages || {}) },
        progress: match.progress || incoming.progress,
      };
      await S.saveBook(merged);
      await reloadDataFromIdb();
      return { book: merged, updated: true };
    }
    await S.saveBook(incoming);
    await reloadDataFromIdb();
    return { book: incoming, updated: false };
  }

  // ---------- 사이드바 & 폴더 상태 갱신 ----------
  function updateSidebarCounts() {
    $('cntAll').textContent = state.books.length;
    $('cntReading').textContent = state.books.filter(b => (b.progress?.ratio || 0) > 0 && (b.progress?.ratio || 0) < 0.98).length;
    $('cntFav').textContent = state.books.filter(b => b.favorite).length;
    let scrapCnt = 0;
    for (const b of state.books) scrapCnt += Object.keys(b.highlights || {}).length;
    $('cntScraps').textContent = scrapCnt;
    $('cntDiary').textContent = state.diaryMap.size;

    // 태그 목록
    const tagCounts = new Map();
    for (const b of state.books) {
      for (const tg of (b.tags || [])) {
        if (tg) tagCounts.set(tg, (tagCounts.get(tg) || 0) + 1);
      }
    }
    const tagSec = $('tagNavSec');
    const tagList = $('tagNavList');
    if (tagCounts.size) {
      tagSec.hidden = false;
      tagList.innerHTML = [...tagCounts.entries()].map(([tg, cnt]) => `
        <button class="nav ${state.nav === 'tag:' + tg ? 'on' : ''}" data-nav="tag:${esc(tg)}">
          <svg viewBox="0 0 20 20"><path d="M3.5 10.2V4.5h5.7l7.3 7.3-5.7 5.7z"/><circle cx="6.8" cy="6.8" r="1.1"/></svg>
          <span>${esc(tg)}</span>
          <span class="nav-n">${cnt}</span>
        </button>
      `).join('');
    } else {
      tagSec.hidden = true;
    }

    // 폴더 연결 알약
    const dot = $('folderDot');
    const fTitle = $('folderTitle');
    const fSub = $('folderSub');
    const liveName = S.getFolderName();
    if (liveName) {
      dot.className = 'dot ok';
      fTitle.textContent = `폴더 연결됨: ${liveName}`;
      fSub.textContent = '내 하드디스크에 자동 영구 저장 중';
    } else if (state.folderStatus.state === 'needs-permission') {
      dot.className = 'dot warn';
      fTitle.textContent = `폴더 재연결: ${state.folderStatus.name}`;
      fSub.textContent = '클릭해서 자동 저장을 다시 켜 주세요';
    } else {
      dot.className = 'dot idle';
      fTitle.textContent = '내 PC 폴더 연결하기';
      fSub.textContent = '연결하면 캐시 삭제에도 영구 소장돼요';
    }
  }

  function syncIosTabbar() {
    $('app').classList.toggle('is-reading', Boolean(state.readingBookId));
    const bar = $('iosTabbar');
    if (!bar) return;
    const isLibGroup = state.nav === 'all' || state.nav === 'reading' || state.nav === 'fav' || state.nav.startsWith('tag:');
    bar.querySelectorAll('.ios-tab[data-ios-nav]').forEach(btn => {
      const target = btn.dataset.iosNav;
      const active = target === 'all' ? isLibGroup : state.nav === target;
      btn.classList.toggle('on', active);
    });
  }

  function setNav(nav) {
    closePopovers();
    state.readingBookId = null;
    state.drawerOpen = false;
    state.nav = nav;
    $('readerStage').hidden = true;
    $('mainView').hidden = false;
    $('btnBackToLib').hidden = true;
    document.querySelectorAll('.sidebar .nav').forEach(b => b.classList.toggle('on', b.dataset.nav === nav));
    syncIosTabbar();
    renderMain();
  }

  function renderMain() {
    updateSidebarCounts();
    if (state.readingBookId) {
      renderReader();
      return;
    }
    if (state.nav === 'diary') return renderDiaryView();
    if (state.nav === 'scraps') return renderScrapsView();
    if (state.nav === 'quoteStudio') return renderQuoteStudioView();
    if (state.nav === 'settings') return renderSettingsView();
    renderLibraryView();
  }

  // ---------- 표지 아트워크 HTML 빌더 ----------
  function renderBookCoverArt(book) {
    const cov = book.cover || {};
    const pal = P.COVER_PALETTES.find(p => p.id === cov.palette) || P.COVER_PALETTES[0];
    const rawImg = cov.imageUrl || '';
    const resolvedImg = (rawImg && book.offlineImages?.[rawImg]) ? book.offlineImages[rawImg] : rawImg;
    const hasImg = Boolean(resolvedImg);
    const hasObi = Boolean(cov.obiText && cov.obiText.trim());
    const fontVar = cov.font === 'sans' ? 'var(--font)' : 'var(--font-serif)';
    const layout = cov.layout || 'classic';

    const style = [
      `--cov-ink:${hasImg ? '#ffffff' : pal.ink}`,
      `--cov-font:${fontVar}`,
      hasImg ? `background-image:url('${esc(resolvedImg)}')` : `background:${pal.bg}`,
    ].filter(Boolean).join(';');

    const cls = [
      'book-cover-art',
      hasImg ? 'has-img' : '',
      hasObi ? 'has-obi' : '',
      layout === 'illust' ? 'is-illust' : '',
    ].filter(Boolean).join(' ');

    const innerBox = layout === 'frame'
      ? `<div class="cov-center"><div class="cov-frame-box"><h4 class="cov-title">${esc(book.title)}</h4>${book.subtitle ? `<div class="cov-sub">${esc(book.subtitle)}</div>` : ''}</div></div>`
      : `<div class="cov-center"><h4 class="cov-title">${esc(book.title)}</h4>${book.subtitle ? `<div class="cov-sub">${esc(book.subtitle)}</div>` : ''}</div>`;

    return `
      <div class="${cls}" style="${style}">
        <div class="cov-badge">${esc(cov.badge || 'CRACK LIBRARY')}</div>
        ${innerBox}
        <div class="cov-bottom">
          ${book.author ? `<div class="cov-author">${esc(book.author)}</div>` : ''}
          ${hasObi ? `<div class="cov-obi"><span class="cov-obi-txt">${esc(cov.obiText)}</span></div>` : ''}
        </div>
      </div>
    `;
  }

  // ---------- 1. 서재 화면 (Apple Books 그리드 / 목록) ----------
  function renderLibraryView() {
    const titles = {
      all: ['전체 도서', '크랙 채팅 로그를 웹소설 책으로 조판하고 표지·형광펜·다이어리로 소장해요'],
      reading: ['읽는 중', '읽던 위치가 저장된 책들이에요'],
      fav: ['즐겨찾기', '별표로 아껴 둔 소장 도서예요'],
    };
    const isTag = state.nav.startsWith('tag:');
    const [h, sub] = isTag ? [`#${state.nav.slice(4)}`, '태그로 묶인 컬렉션 도서예요'] : (titles[state.nav] || titles.all);
    $('tbHeading').textContent = h;
    $('tbSub').textContent = sub;

    $('tbTools').innerHTML = `
      <label class="search mac-only">
        <svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg>
        <input id="libSearchInp" type="search" placeholder="제목 · 작가 · 본문 검색" value="${esc(state.searchQuery)}">
      </label>
      <select class="inp mac-only" id="libSortSel" aria-label="정렬">
        <option value="recent" ${state.prefs.libSort === 'recent' ? 'selected' : ''}>최근 읽은/수정한 순</option>
        <option value="added" ${state.prefs.libSort === 'added' ? 'selected' : ''}>최근 추가한 순</option>
        <option value="title" ${state.prefs.libSort === 'title' ? 'selected' : ''}>제목순</option>
        <option value="length" ${state.prefs.libSort === 'length' ? 'selected' : ''}>분량 많은 순</option>
      </select>
      <div class="seg mac-only" id="libViewSeg">
        <button data-v="grid" class="${state.prefs.libView === 'grid' ? 'on' : ''}">책장</button>
        <button data-v="list" class="${state.prefs.libView === 'list' ? 'on' : ''}">목록</button>
      </div>
      <button class="btn ios-only" id="btnTbQrIos" title="아이폰 · 안드로이드 · PC QR 무선 전송">QR</button>
      <button class="btn primary ios-only" id="btnTbImportIos">+ 추가</button>
      <button class="btn mac-only" id="btnTbQr" title="아이폰 · 안드로이드 · 태블릿과 QR로 책 주고받기">QR 전송</button>
      <button class="btn primary mac-only" id="btnTbImport">파일 추가</button>
    `;

    $('libSearchInp').oninput = e => { state.searchQuery = e.target.value; paintBooksList(); };
    $('libSortSel').onchange = e => { state.prefs.libSort = e.target.value; savePrefs(); paintBooksList(); };
    $('libViewSeg').onclick = e => {
      const v = e.target.dataset?.v; if (!v) return;
      state.prefs.libView = v; savePrefs(); renderLibraryView();
    };
    $('btnTbQr').onclick = () => openQrSyncSheet({ mode: state.books.length ? 'send' : 'receive' });
    $('btnTbQrIos').onclick = () => openQrSyncSheet({ mode: state.books.length ? 'send' : 'receive' });
    $('btnTbImport').onclick = () => $('fileInput').click();
    $('btnTbImportIos').onclick = () => $('fileInput').click();

    paintBooksList();
  }

  function paintBooksList() {
    const view = $('mainView');
    let list = [...state.books];

    if (state.nav === 'reading') list = list.filter(b => (b.progress?.ratio || 0) > 0 && (b.progress?.ratio || 0) < 0.98);
    else if (state.nav === 'fav') list = list.filter(b => b.favorite);
    else if (state.nav.startsWith('tag:')) {
      const tg = state.nav.slice(4);
      list = list.filter(b => (b.tags || []).includes(tg));
    }

    const q = state.searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(b =>
        b.title.toLowerCase().includes(q) ||
        (b.subtitle || '').toLowerCase().includes(q) ||
        (b.author || '').toLowerCase().includes(q) ||
        (b.tags || []).some(t => t.toLowerCase().includes(q)) ||
        b.turns.some(t => (t.user?.content || '').toLowerCase().includes(q) || (t.replies || []).some(r => r.content.toLowerCase().includes(q)))
      );
    }

    const sort = state.prefs.libSort;
    list.sort((a, b) => {
      if (sort === 'title') return a.title.localeCompare(b.title, 'ko');
      if (sort === 'length') return (b.stats?.charCount || 0) - (a.stats?.charCount || 0);
      if (sort === 'added') return new Date(b.importedAt || 0) - new Date(a.importedAt || 0);
      const ta = new Date(a.progress?.lastReadAt || a.updatedAt || 0).getTime();
      const tb = new Date(b.progress?.lastReadAt || b.updatedAt || 0).getTime();
      return tb - ta;
    });

    const allTags = [...new Set(state.books.flatMap(b => b.tags || []).filter(Boolean))];
    const iosSubbar = `
      <div class="ios-lib-subbar">
        <label class="ios-search-box">
          <svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg>
          <input id="iosLibSearchInp" type="search" placeholder="제목 · 작가 · 본문 검색" value="${esc(state.searchQuery)}">
        </label>
        <div class="ios-pills-row" id="iosFilterPills">
          <button type="button" class="ios-pill ${state.nav === 'all' ? 'on' : ''}" data-inav="all">전체 (${state.books.length})</button>
          <button type="button" class="ios-pill ${state.nav === 'reading' ? 'on' : ''}" data-inav="reading">읽는 중</button>
          <button type="button" class="ios-pill ${state.nav === 'fav' ? 'on' : ''}" data-inav="fav">★ 즐겨찾기</button>
          ${allTags.map(tg => `<button type="button" class="ios-pill ${state.nav === 'tag:' + tg ? 'on' : ''}" data-inav="tag:${esc(tg)}">#${esc(tg)}</button>`).join('')}
        </div>
      </div>
    `;

    const reconnectBanner = (!S.getFolderName() && state.folderStatus.state === 'needs-permission') ? `
      <div class="lib-hero" style="border-left:3px solid var(--accent)">
        <div class="lib-hero-txt">
          <h2>내 컴퓨터 폴더 「${esc(state.folderStatus.name)}」 다시 연결하기</h2>
          <p>브라우저를 새로 열었을 때는 한 번만 권한 확인을 눌러 주시면 내 폴더 자동 저장이 바로 이어져요.</p>
        </div>
        <div class="lib-hero-actions">
          <button class="btn primary" id="btnReconnectNow">폴더 권한 허용하고 동기화</button>
        </div>
      </div>
    ` : '';

    if (!list.length) {
      view.innerHTML = iosSubbar + reconnectBanner + `
        <div class="empty-state">
          <div class="em-ico">
            <svg width="26" height="26" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 3.5h8.5a3 3 0 0 1 3 3v10H6.5a2.5 2.5 0 0 0-2.5 2.5V3.5z"/><path d="M4 15.5h11.5"/></svg>
          </div>
          <h3>${q ? '검색 결과가 없어요' : '아직 서재에 꽂힌 책이 없어요'}</h3>
          <p>${q ? '다른 검색어로 찾아보시겠어요?' : '크랙 채팅 파일(TXT · JSON · MD · HTML · EPUB)을 화면에 끌어다 놓거나, 다른 기기(PC · 아이폰 · 안드로이드)의 서재에서 QR 코드로 3초 만에 받아 보세요!'}</p>
          ${q ? '' : `
            <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
              <button class="btn primary big" id="btnEmptyImport">채팅 파일 불러오기</button>
              <button class="btn big" id="btnEmptyQr">QR · 코드로 기기에서 받기</button>
              <button class="btn big mac-only" id="btnEmptyFolder">내 PC 폴더 연결</button>
            </div>
          `}
        </div>
      `;
      bindBannerAndEmpty();
      return;
    }

    if (state.prefs.libView === 'list') {
      view.innerHTML = iosSubbar + reconnectBanner + `
        <div style="overflow-x:auto;border-radius:10px;box-shadow:var(--shadow-card)">
        <table class="books-table" style="box-shadow:none;min-width:580px">
          <thead>
            <tr><th>제목</th><th>작가 / 구분</th><th>분량</th><th>진도</th><th>최근 읽은 날</th><th style="text-align:right">작업</th></tr>
          </thead>
          <tbody>
            ${list.map(b => {
              const pct = Math.round((b.progress?.ratio || 0) * 100);
              return `
                <tr data-bid="${esc(b.id)}">
                  <td>
                    <div style="display:flex;align-items:center;gap:7px">
                      <button class="tbtn icon act-fav" title="즐겨찾기" style="color:${b.favorite ? '#f5a623' : 'var(--label-3)'}">${b.favorite ? '★' : '☆'}</button>
                      <div>
                        <div style="font-weight:620;cursor:pointer" class="act-read">${esc(b.title)}</div>
                        ${b.subtitle ? `<div class="small sub">${esc(b.subtitle)}</div>` : ''}
                      </div>
                    </div>
                  </td>
                  <td class="sub">${esc(b.author || '—')}</td>
                  <td class="num sub">${b.stats?.turnCount || 0}턴 · ${((b.stats?.charCount || 0) / 1000).toFixed(1)}천 자</td>
                  <td class="num sub">${pct}%</td>
                  <td class="num sub">${fmtDotDate(b.progress?.lastReadAt || b.updatedAt)}</td>
                  <td style="text-align:right">
                    <button class="btn act-read">읽기</button>
                    <button class="btn act-cover">표지</button>
                    <button class="btn act-qr">QR</button>
                    <button class="btn act-html">소장본</button>
                    <button class="btn danger act-del">삭제</button>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
        </div>
      `;
    } else {
      view.innerHTML = iosSubbar + reconnectBanner + `
        <div class="books-grid">
          ${list.map(b => {
            const pct = Math.round((b.progress?.ratio || 0) * 100);
            const hlCnt = Object.keys(b.highlights || {}).length;
            return `
              <article class="book-card" data-bid="${esc(b.id)}">
                <div class="book-cover-wrap act-read">
                  ${b.favorite ? `<span class="book-fav-pin" title="즐겨찾기">★</span>` : ''}
                  ${renderBookCoverArt(b)}
                  <div class="book-hover-bar">
                    <button type="button" class="act-read">읽기</button>
                    <button type="button" class="act-cover">표지</button>
                    <button type="button" class="act-more" title="소장본 · 관리">⋯</button>
                  </div>
                </div>
                <div class="book-meta">
                  <div class="book-title-row">
                    <h3 class="book-title act-read" title="${esc(b.title)}">${esc(b.title)}</h3>
                    <button type="button" class="book-more-mini act-more" title="표지 · 소장본 · 도서 관리" aria-label="도서 메뉴">⋯</button>
                  </div>
                  <div class="book-info">
                    <span>${b.stats?.turnCount || 0}턴 · ${((b.stats?.charCount || 0) / 1000).toFixed(1)}천 자${hlCnt ? ` · ✎${hlCnt}` : ''}</span>
                    <span class="num">${pct ? `${pct}%` : ''}</span>
                  </div>
                  ${pct > 0 ? `<div class="book-prog"><i style="width:${pct}%"></i></div>` : ''}
                </div>
              </article>
            `;
          }).join('')}
        </div>
      `;
    }

    bindBannerAndEmpty();
    view.querySelectorAll('[data-bid]').forEach(card => {
      const bid = card.dataset.bid;
      const book = state.books.find(x => x.id === bid);
      if (!book) return;
      card.querySelectorAll('.act-read').forEach(el => el.addEventListener('click', e => { e.stopPropagation(); openBookReader(bid); }));
      card.querySelectorAll('.act-cover').forEach(el => el.addEventListener('click', e => { e.stopPropagation(); openCoverStudio(book); }));
      card.querySelectorAll('.act-qr').forEach(el => el.addEventListener('click', e => { e.stopPropagation(); openQrSyncSheet({ mode: 'send', singleBook: book }); }));
      card.querySelectorAll('.act-html').forEach(el => el.addEventListener('click', e => { e.stopPropagation(); openStandaloneExportSheet(book); }));
      card.querySelectorAll('.act-fav').forEach(el => el.addEventListener('click', async e => {
        e.stopPropagation();
        book.favorite = !book.favorite;
        await S.saveBook(book);
        renderMain();
      }));
      card.querySelectorAll('.act-del').forEach(el => el.addEventListener('click', e => { e.stopPropagation(); confirmDeleteBook(book); }));
      card.querySelectorAll('.act-more').forEach(el => el.addEventListener('click', e => { e.stopPropagation(); openBookDetailSheet(book); }));
    });
  }

  function bindBannerAndEmpty() {
    if ($('btnReconnectNow')) $('btnReconnectNow').onclick = handleReconnectFolder;
    if ($('btnEmptyImport')) $('btnEmptyImport').onclick = () => $('fileInput').click();
    if ($('btnEmptyQr')) $('btnEmptyQr').onclick = () => openQrSyncSheet({ mode: 'receive' });
    if ($('btnEmptyFolder')) $('btnEmptyFolder').onclick = handleConnectFolder;
    if ($('iosLibSearchInp')) {
      $('iosLibSearchInp').oninput = e => {
        state.searchQuery = e.target.value;
        const pos = e.target.selectionStart;
        paintBooksList();
        const next = $('iosLibSearchInp');
        if (next) { next.focus(); if (pos != null) next.setSelectionRange(pos, pos); }
      };
    }
    if ($('iosFilterPills')) {
      $('iosFilterPills').onclick = e => {
        const pill = e.target.closest('[data-inav]');
        if (pill) setNav(pill.dataset.inav);
      };
    }
  }

  // ---------- 2. 웹소설 리더 화면 ----------
  function openBookReader(bookId, jumpChapter = null) {
    const book = state.books.find(b => b.id === bookId);
    if (!book) return;
    closePopovers();
    state.readingBookId = bookId;
    const chapters = P.splitBookChapters(book, state.prefs.turnsPerChapter);
    state.chapterIdx = jumpChapter != null ? jumpChapter : Math.min(book.progress?.chapter || 0, Math.max(0, chapters.length - 1));
    state.pagedIndex = 0;
    state.readerSearch = '';

    $('mainView').hidden = true;
    $('readerStage').hidden = false;
    $('btnBackToLib').hidden = false;
    syncIosTabbar();
    renderReader();
  }

  function resolveBookImg(book, url) {
    if (!url) return '';
    return (book.offlineImages && book.offlineImages[url]) || url;
  }

  function renderReader() {
    const book = state.books.find(b => b.id === state.readingBookId);
    if (!book) { setNav('all'); return; }

    const chapters = P.splitBookChapters(book, state.prefs.turnsPerChapter);
    if (!chapters.length) return;
    if (state.chapterIdx >= chapters.length) state.chapterIdx = chapters.length - 1;
    const curCh = chapters[state.chapterIdx];

    // 진도 저장
    book.progress = {
      chapter: state.chapterIdx,
      ratio: Number(((state.chapterIdx + 1) / chapters.length).toFixed(3)),
      lastReadAt: new Date().toISOString(),
    };
    S.saveBook(book);

    $('tbHeading').textContent = book.title;
    $('tbSub').textContent = `${curCh.title}${curCh.subtitle ? ` · ${curCh.subtitle}` : ''} (${state.chapterIdx + 1} / ${chapters.length}화)`;

    $('tbTools').innerHTML = `
      <button class="tbtn ${state.drawerOpen ? 'on' : ''}" id="btnRdDrawer" title="목차 · 형광펜 · 장기기억">
        <svg viewBox="0 0 16 16"><path d="M2.5 4h11M2.5 8h11M2.5 12h7"/></svg>
        <span class="mac-only">목차</span>
      </button>
      <label class="search mac-only" style="min-width:136px">
        <svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg>
        <input id="rdSearchInp" type="search" placeholder="책 안 검색" value="${esc(state.readerSearch)}">
      </label>
      <button class="tbtn mac-only ${book.favorite ? 'on' : ''}" id="btnRdFav" title="즐겨찾기">${book.favorite ? '★' : '☆'}</button>
      <button class="tbtn ${state.stickerTrayOpen && state.stickerTrayTarget === 'reader' ? 'on' : ''}" id="btnRdSticker" title="페이지 여백에 다꾸 스티커·마스킹테이프 붙이기">
        <svg viewBox="0 0 16 16"><path d="M3 3.5h10v6.5L9.5 13H3z"/><path d="M9.5 13V9.5H13"/></svg>
        <span class="mac-only">다꾸 스티커</span>
      </button>
      <button class="tbtn ${state.aaOpen ? 'on' : ''}" id="btnRdAa" title="글꼴 · 종이 색 · 책장 넘기기 조판 설정">
        <span style="font-family:var(--font-serif);font-weight:700;font-size:14px">Aa</span>
        <span class="mac-only">조판</span>
      </button>
      <button class="tbtn mac-only" id="btnRdCover" title="표지 꾸미기">표지</button>
      <button class="tbtn mac-only" id="btnRdQr" title="아이폰 · 안드로이드 · 태블릿으로 이 책 QR 전송">QR 전송</button>
      <button class="btn soft mac-only" id="btnRdExportHtml" title="인터넷 없이 평생 열리는 단독 소장본 HTML 파일로 저장">소장본 .html</button>
      <button class="tbtn ios-only" id="btnRdMoreIos" title="검색 · 표지 · QR 전송 · 소장본" style="font-weight:700;font-size:16px">⋯</button>
    `;

    $('btnRdDrawer').onclick = e => { e.stopPropagation(); state.aaOpen = false; state.stickerTrayOpen = false; $('popoverHost').innerHTML = ''; state.drawerOpen = !state.drawerOpen; renderReader(); };
    $('rdSearchInp').oninput = e => { state.readerSearch = e.target.value; paintReaderStage(book, chapters); };
    $('btnRdFav').onclick = async () => { book.favorite = !book.favorite; await S.saveBook(book); renderReader(); };
    $('btnRdSticker').onclick = e => { e.stopPropagation(); state.drawerOpen = false; toggleStickerTray('reader'); renderReader(); };
    $('btnRdAa').onclick = e => { e.stopPropagation(); state.drawerOpen = false; toggleAaPopover(); renderReader(); };
    $('btnRdCover').onclick = () => openCoverStudio(book);
    $('btnRdQr').onclick = () => openQrSyncSheet({ mode: 'send', singleBook: book });
    $('btnRdExportHtml').onclick = () => openStandaloneExportSheet(book);
    $('btnRdMoreIos').onclick = () => openIosReaderMenuSheet(book, chapters);

    paintReaderStage(book, chapters);
  }

  function fontStackFor(code) {
    if (code === 'sans') return '"Pretendard Variable", "Pretendard", "Apple SD Gothic Neo", sans-serif';
    if (code === 'noto') return '"Noto Serif KR", "AppleMyungjo", Georgia, serif';
    if (code === 'system') return 'var(--font)';
    return '"Gowun Batang", "RIDIBatang", "Noto Serif KR", Georgia, serif';
  }

  function buildChapterBodyHtml(book, chapter) {
    const q = state.readerSearch.trim().toLowerCase();
    const parts = [];

    for (const turn of chapter.turns) {
      if (q) {
        const hay = ((turn.user?.content || '') + '\n' + (turn.replies || []).map(r => r.content).join('\n')).toLowerCase();
        if (!hay.includes(q)) continue;
      }

      const blocks = [];
      if (turn.user && state.prefs.userMode !== 'hide') {
        blocks.push(...P.parseMessageBlocks(turn.user.content, turn.user.images, 'user'));
      }
      for (const r of (turn.replies || [])) {
        blocks.push(...P.parseMessageBlocks(r.content, r.images, 'assistant'));
      }

      let pCounter = 0;
      const turnHtml = blocks.map(b => {
        if (b.type === 'hud') {
          return state.prefs.showHud ? `<div class="nv-hud">${esc(b.text)}</div>` : '';
        }
        if (b.type === 'speaker') {
          return `<div class="nv-speaker"><span class="nv-sp-name">${esc(b.text)}</span></div>`;
        }
        if (b.type === 'hr') {
          return `<hr class="nv-hr">`;
        }
        if (b.type === 'illust') {
          if (state.prefs.showImages === false) return '';
          const src = resolveBookImg(book, b.url);
          const maxH = state.prefs.imageSize === 'small' ? '260px' : state.prefs.imageSize === 'full' ? '680px' : '420px';
          const maxW = state.prefs.imageSize === 'full' ? '100%' : state.prefs.imageSize === 'small' ? '72%' : '92%';
          return `<figure class="nv-illust"><img src="${esc(src)}" data-orig="${esc(b.url)}" loading="lazy" alt="${esc(b.alt || '')}" style="max-height:${maxH};max-width:${maxW}">${b.alt ? `<figcaption>${esc(b.alt)}</figcaption>` : ''}</figure>`;
        }
        const pKey = `${turn.id}:${pCounter++}`;
        const hl = book.highlights?.[pKey];
        if (b.type === 'pipe_dlg') {
          const spokenHtml = state.prefs.dialogueHl
            ? `<span class="nv-dlg">${P.formatNovelInline(b.text, { highlightDialogue: false })}</span>`
            : P.formatNovelInline(b.text, { highlightDialogue: false });
          return `<p class="nv-p nv-pipe-dlg" data-pkey="${esc(pKey)}" data-speaker="${esc(b.speaker || '')}" ${hl?.color ? `data-hl="${esc(hl.color)}"` : ''}><span class="nv-sp-name">${esc(b.speaker)}</span><span class="nv-sp-bar">|</span><span class="nv-sp-line">${spokenHtml}</span></p>`
            + (hl?.memo ? `<span class="nv-memo-note" data-pkey="${esc(pKey)}">✎ ${esc(hl.memo)}</span>` : '');
        }
        const cls = [
          'nv-p',
          b.isDialogue ? 'is-dialogue' : '',
          b.role === 'user' && state.prefs.userMode === 'subtle' ? 'is-user-subtle' : '',
        ].filter(Boolean).join(' ');
        const formatted = P.formatNovelInline(b.text, { highlightDialogue: state.prefs.dialogueHl });
        return `<p class="${cls}" data-pkey="${esc(pKey)}" data-speaker="${esc(b.speaker || '')}" ${hl?.color ? `data-hl="${esc(hl.color)}"` : ''}>${formatted}</p>`
          + (hl?.memo ? `<span class="nv-memo-note" data-pkey="${esc(pKey)}">✎ ${esc(hl.memo)}</span>` : '');
      }).join('');

      if (turnHtml) {
        parts.push(`<section class="novel-turn" data-turn-no="${turn.no ?? ''}">${turnHtml}</section>`);
      }
    }

    if (!parts.length) {
      return `<p style="text-align:center;color:var(--paper-sub);padding:48px 0">이 회차에 일치하는 본문이 없어요.</p>`;
    }
    return parts.join('');
  }

  function paintReaderStage(book, chapters) {
    const stage = $('readerStage');
    stage.setAttribute('data-paper', state.prefs.paper);
    const curCh = chapters[state.chapterIdx];

    const drawerHtml = state.drawerOpen
      ? `<div class="ios-sheet-dim" id="drawerDim"></div>` + buildReaderDrawerHtml(book, chapters)
      : '';
    const typoVars = [
      `--novel-font:${fontStackFor(state.prefs.font)}`,
      `--novel-size:${state.prefs.size}px`,
      `--novel-lh:${state.prefs.lineHeight}`,
      `--novel-indent:${state.prefs.indent ? '1em' : '0em'}`,
      `--dlg-bg:${state.prefs.dialogueHl ? 'var(--paper-quote)' : 'transparent'}`,
    ].join(';');

    const chHeader = `
      <header class="novel-chapter-hd">
        <div class="ch-kicker">${esc(book.title)}</div>
        <h2>${esc(curCh.title)}</h2>
        ${curCh.subtitle ? `<div class="ch-sub">${esc(curCh.subtitle)}</div>` : ''}
      </header>
    `;
    const bodyHtml = buildChapterBodyHtml(book, curCh);
    const chStickers = (book.stickers || []).filter(s => (s.chapter ?? 0) === state.chapterIdx);

    if (state.prefs.layout === 'paged2' || state.prefs.layout === 'paged1') {
      const colClass = state.prefs.layout === 'paged2' ? 'two-col' : 'one-col';
      stage.innerHTML = `
        ${drawerHtml}
        <div class="reader-paged-wrap">
          <div class="book-spread ${colClass}" id="stickerCanvasHost">
            <div class="page-nav-zone prev" id="pgPrevZone" title="이전 페이지 (←)"></div>
            <div class="page-nav-zone next" id="pgNextZone" title="다음 페이지 (→)"></div>
            <div class="paged-viewport" id="pagedViewport">
              <div class="paged-columns novel-body" id="pagedCols" style="${typoVars}">
                ${chHeader}
                ${bodyHtml}
              </div>
            </div>
            <div class="sticker-layer" id="readerStickerLayer">${renderPlacedStickersHtml(chStickers)}</div>
            <footer class="paged-footer">
              <div>
                <button class="tbtn" id="btnPrevCh" ${state.chapterIdx <= 0 ? 'disabled' : ''}>‹ 이전 화</button>
                <span style="margin:0 8px">${esc(curCh.title)}</span>
                <button class="tbtn" id="btnNextCh" ${state.chapterIdx >= chapters.length - 1 ? 'disabled' : ''}>다음 화 ›</button>
              </div>
              <div style="display:flex;align-items:center;gap:8px">
                <button class="tbtn" id="btnPrevPg">◀</button>
                <span class="num" id="pgCounter">1 / 1</span>
                <button class="tbtn" id="btnNextPg">▶</button>
              </div>
            </footer>
          </div>
        </div>
      `;
      requestAnimationFrame(() => updatePagedMetrics(chapters));
    } else {
      stage.innerHTML = `
        ${drawerHtml}
        <div class="reader-scroll-wrap" id="readerScrollWrap">
          <article class="novel-paper" id="stickerCanvasHost">
            <div class="sticker-layer" id="readerStickerLayer">${renderPlacedStickersHtml(chStickers)}</div>
            <div class="novel-body" id="novelBody" style="${typoVars}">
              ${chHeader}
              ${bodyHtml}
            </div>
            <footer style="display:flex;justify-content:space-between;align-items:center;margin-top:48px;padding-top:20px;border-top:1px solid var(--paper-line)">
              <button class="btn big" id="btnPrevCh" ${state.chapterIdx <= 0 ? 'disabled' : ''}>‹ 이전 화</button>
              <span class="sub small">${state.chapterIdx + 1} / ${chapters.length}화</span>
              <button class="btn primary big" id="btnNextCh" ${state.chapterIdx >= chapters.length - 1 ? 'disabled' : ''}>다음 화 ›</button>
            </footer>
          </article>
        </div>
      `;
    }

    bindReaderInteractions(book, chapters);
  }

  function updatePagedMetrics(chapters) {
    const vp = $('pagedViewport');
    const cols = $('pagedCols');
    if (!vp || !cols) return;
    const step = vp.clientWidth + 72; // 한 스프레드 폭 + column-gap
    const total = Math.max(1, Math.ceil((cols.scrollWidth + 10) / step));
    state.pagedTotal = total;
    if (state.pagedIndex >= total) state.pagedIndex = total - 1;
    if (state.pagedIndex < 0) state.pagedIndex = 0;
    cols.style.transform = `translateX(${-state.pagedIndex * step}px)`;
    if ($('pgCounter')) $('pgCounter').textContent = `${state.pagedIndex + 1} / ${total}쪽`;
  }

  function turnPage(delta, chapters) {
    const next = state.pagedIndex + delta;
    if (next < 0) {
      if (state.chapterIdx > 0) {
        state.chapterIdx--;
        state.pagedIndex = 9999;
        renderReader();
      }
      return;
    }
    if (next >= state.pagedTotal) {
      if (state.chapterIdx < chapters.length - 1) {
        state.chapterIdx++;
        state.pagedIndex = 0;
        renderReader();
      }
      return;
    }
    state.pagedIndex = next;
    updatePagedMetrics(chapters);
  }

  function buildReaderDrawerHtml(book, chapters) {
    const hls = Object.entries(book.highlights || {});
    const mems = book.memories || [];
    let listHtml = '';

    if (state.drawerTab === 'toc') {
      listHtml = chapters.map((c, i) => `
        <button class="toc-item ${i === state.chapterIdx ? 'on' : ''}" data-go-ch="${i}">
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.title)} <span class="sub small">${esc(c.subtitle)}</span></span>
        </button>
      `).join('');
    } else if (state.drawerTab === 'hl') {
      listHtml = hls.length ? hls.map(([k, v]) => `
        <div class="group" style="margin-bottom:8px;padding:9px 11px;cursor:pointer" data-hl-jump="${esc(k)}">
          <div class="small" style="display: -webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;line-height:1.45">${esc(v.text || '')}</div>
          ${v.memo ? `<div class="small sub" style="margin-top:4px">✎ ${esc(v.memo)}</div>` : ''}
        </div>
      `).join('') : `<p class="sub small" style="padding:18px;text-align:center">본문 문단을 클릭하면 형광펜과 메모를 남길 수 있어요.</p>`;
    } else {
      listHtml = `
        ${book.userNote ? `<div class="group" style="padding:10px 12px;margin-bottom:10px"><div style="font-weight:600;margin-bottom:4px" class="small">유저노트</div><div class="small sub" style="white-space:pre-wrap">${esc(book.userNote)}</div></div>` : ''}
        ${mems.length ? mems.map(m => `<div class="group" style="padding:9px 11px;margin-bottom:7px">${m.title ? `<div class="small" style="font-weight:600">${esc(m.title)}</div>` : ''}<div class="small sub">${esc(m.summary || '')}</div></div>`).join('') : `<p class="sub small" style="padding:18px;text-align:center">저장된 장기기억이 없어요.</p>`}
      `;
    }

    return `
      <aside class="reader-drawer" id="readerDrawer">
        <div class="drawer-tabs">
          <div class="seg" style="width:100%">
            <button style="flex:1" data-dtab="toc" class="${state.drawerTab === 'toc' ? 'on' : ''}">목차</button>
            <button style="flex:1" data-dtab="hl" class="${state.drawerTab === 'hl' ? 'on' : ''}">형광펜(${hls.length})</button>
            <button style="flex:1" data-dtab="mem" class="${state.drawerTab === 'mem' ? 'on' : ''}">기억</button>
          </div>
        </div>
        <div class="drawer-list">${listHtml}</div>
      </aside>
    `;
  }

  function bindReaderInteractions(book, chapters) {
    const prevCh = $('btnPrevCh'), nextCh = $('btnNextCh');
    if (prevCh) prevCh.onclick = () => { if (state.chapterIdx > 0) { state.chapterIdx--; state.pagedIndex = 0; renderReader(); $('readerScrollWrap')?.scrollTo(0, 0); } };
    if (nextCh) nextCh.onclick = () => { if (state.chapterIdx < chapters.length - 1) { state.chapterIdx++; state.pagedIndex = 0; renderReader(); $('readerScrollWrap')?.scrollTo(0, 0); } };

    if ($('btnPrevPg')) $('btnPrevPg').onclick = () => turnPage(-1, chapters);
    if ($('btnNextPg')) $('btnNextPg').onclick = () => turnPage(1, chapters);
    if ($('pgPrevZone')) $('pgPrevZone').onclick = () => turnPage(-1, chapters);
    if ($('pgNextZone')) $('pgNextZone').onclick = () => turnPage(1, chapters);

    if ($('drawerDim')) $('drawerDim').onclick = () => { state.drawerOpen = false; renderReader(); };
    const drawer = $('readerDrawer');
    if (drawer) {
      drawer.querySelectorAll('[data-dtab]').forEach(b => b.onclick = () => { state.drawerTab = b.dataset.dtab; renderReader(); });
      drawer.querySelectorAll('[data-go-ch]').forEach(b => b.onclick = () => {
        state.chapterIdx = Number(b.dataset.goCh);
        state.pagedIndex = 0;
        if (isMobileViewport()) state.drawerOpen = false;
        renderReader();
      });
      drawer.querySelectorAll('[data-hl-jump]').forEach(el => el.onclick = () => {
        const turnId = el.dataset.hlJump.split(':')[0];
        const chIdx = chapters.findIndex(c => c.turns.some(t => t.id === turnId));
        if (chIdx >= 0) {
          state.chapterIdx = chIdx;
          state.pagedIndex = 0;
          if (isMobileViewport()) state.drawerOpen = false;
          renderReader();
        }
      });
    }

    // 문단 클릭 -> 스티커 편집 중이었으면 내려놓기만 하고 형광펜 창은 띄우지 않음
    const stage = $('readerStage');
    stage.querySelectorAll('.nv-p[data-pkey]').forEach(pEl => {
      pEl.addEventListener('click', e => {
        if (state.selectedStickerId || Date.now() - lastStickerDeselectAt < 420) {
          deselectAllStickers();
          e.stopPropagation();
          return;
        }
        e.stopPropagation();
        openHighlightPopover(book, pEl, e.clientX, e.clientY);
      });
    });

    // 삽화 클릭 -> 스티커 편집 중이었으면 내려놓기만 하고 확대 창은 띄우지 않음
    stage.querySelectorAll('.nv-illust img').forEach(img => {
      img.addEventListener('click', e => {
        if (state.selectedStickerId || Date.now() - lastStickerDeselectAt < 420) {
          deselectAllStickers();
          e.stopPropagation();
          return;
        }
        e.stopPropagation();
        openImageLightbox(book, img.src, img.dataset.orig || img.src);
      });
    });

    // 페이지 스티커 드래그/회전/크기
    bindStickerLayer($('readerStickerLayer'), $('stickerCanvasHost'), book.stickers, async () => {
      await S.saveBook(book);
    });
  }

  // ---------- 형광펜 · 메모 · 발췌 팝오버 ----------
  function openHighlightPopover(book, pEl, cx, cy) {
    const pKey = pEl.dataset.pkey;
    const speaker = pEl.dataset.speaker || '';
    const plain = pEl.innerText.trim();
    const cur = book.highlights?.[pKey] || null;
    const host = $('popoverHost');

    const top = Math.max(58, Math.min(window.innerHeight - 120, cy - 52));
    const left = Math.max(14, Math.min(window.innerWidth - 340, cx - 150));

    host.innerHTML = `
      <div class="hl-popover" id="hlPop" style="top:${top}px;left:${left}px">
        <button class="hl-dot" data-col="yellow" style="background:#ffe066" title="노랑 형광펜"></button>
        <button class="hl-dot" data-col="pink" style="background:#ff9ebb" title="분홍 형광펜"></button>
        <button class="hl-dot" data-col="mint" style="background:#7ce0b8" title="민트 형광펜"></button>
        <button class="hl-dot" data-col="purple" style="background:#c8a2ff" title="라벤더 형광펜"></button>
        <button class="hl-dot" data-col="blue" style="background:#85c1ff" title="하늘 형광펜"></button>
        ${cur ? `<button class="tbtn small" id="hlClear" title="형광펜 지우기">✕</button>` : ''}
        <span style="width:1px;height:16px;background:var(--sep-strong)"></span>
        <button class="tbtn small" id="hlMemoBtn">✎ 메모</button>
        <button class="tbtn small" id="hlQuoteBtn">🎴 카드</button>
        <button class="tbtn small" id="hlDiaryBtn" title="오늘 다이어리에 이 문장 담기">📅 일기</button>
      </div>
    `;

    const pop = $('hlPop');
    pop.onclick = e => e.stopPropagation();

    pop.querySelectorAll('[data-col]').forEach(btn => {
      btn.onclick = async () => {
        if (!book.highlights) book.highlights = {};
        book.highlights[pKey] = {
          ...(book.highlights[pKey] || {}),
          color: btn.dataset.col,
          text: plain,
          speaker,
          createdAt: new Date().toISOString(),
        };
        pEl.setAttribute('data-hl', btn.dataset.col);
        await S.saveBook(book);
        updateSidebarCounts();
        host.innerHTML = '';
      };
    });

    if ($('hlClear')) {
      $('hlClear').onclick = async () => {
        delete book.highlights[pKey];
        pEl.removeAttribute('data-hl');
        await S.saveBook(book);
        host.innerHTML = '';
        renderReader();
      };
    }

    $('hlMemoBtn').onclick = () => {
      const prevMemo = cur?.memo || '';
      pop.innerHTML = `
        <input class="inp" id="hlMemoInp" placeholder="여백 감상 메모 적기…" value="${esc(prevMemo)}" style="width:210px">
        <button class="btn primary" id="hlMemoSave">저장</button>
      `;
      const inp = $('hlMemoInp');
      inp.focus();
      const saveFn = async () => {
        if (!book.highlights) book.highlights = {};
        book.highlights[pKey] = {
          color: cur?.color || 'yellow',
          memo: inp.value.trim(),
          text: plain,
          speaker,
          createdAt: new Date().toISOString(),
        };
        await S.saveBook(book);
        host.innerHTML = '';
        renderReader();
      };
      $('hlMemoSave').onclick = saveFn;
      inp.onkeydown = e => { if (e.key === 'Enter') saveFn(); if (e.key === 'Escape') host.innerHTML = ''; };
    };

    $('hlQuoteBtn').onclick = () => {
      state.quoteDraft = {
        ...state.quoteDraft,
        quote: plain,
        speaker: speaker || '',
        bookTitle: book.title,
        dateLabel: fmtDotDate(new Date()),
      };
      host.innerHTML = '';
      setNav('quoteStudio');
    };

    $('hlDiaryBtn').onclick = async () => {
      const today = fmtYmd(new Date());
      const entry = state.diaryMap.get(today) || createEmptyDiary(today);
      if (!entry.bookIds.includes(book.id)) entry.bookIds.push(book.id);
      entry.quotes.push({ bookId: book.id, bookTitle: book.title, speaker, text: plain.slice(0, 260) });
      state.diaryMap.set(today, entry);
      await S.saveDiaryEntry(entry);
      host.innerHTML = '';
      showToast('오늘의 플레이 다이어리에 문장을 스크랩했어요!');
    };
  }

  // ---------- 조판 설정 팝오버 (Aa) ----------
  function toggleAaPopover() {
    state.aaOpen = !state.aaOpen;
    if (!state.aaOpen) { $('popoverHost').innerHTML = ''; renderReader(); return; }
    state.stickerTrayOpen = false;
    paintAaPopover();
  }

  function paintAaPopover() {
    const p = state.prefs;
    $('popoverHost').innerHTML = `
      <div class="aa-popover" id="aaPop">
        <div class="aa-row">
          <span class="small sub">보기 방식</span>
          <div class="seg" id="aaLayout">
            <button data-v="scroll" class="${p.layout === 'scroll' ? 'on' : ''}">스크롤</button>
            <button data-v="paged2" class="${p.layout === 'paged2' ? 'on' : ''}">양면 책장</button>
            <button data-v="paged1" class="${p.layout === 'paged1' ? 'on' : ''}">단면 책장</button>
          </div>
        </div>
        <div class="aa-row">
          <span class="small sub">종이 색</span>
          <div class="paper-chips" id="aaPaper">
            <button class="paper-chip ${p.paper === 'white' ? 'on' : ''}" data-p="white" style="background:#ffffff" title="맥 화이트"></button>
            <button class="paper-chip ${p.paper === 'cream' ? 'on' : ''}" data-p="cream" style="background:#fbf8f1" title="따뜻한 미색 종이"></button>
            <button class="paper-chip ${p.paper === 'sepia' ? 'on' : ''}" data-p="sepia" style="background:#f3ead8" title="세피아"></button>
            <button class="paper-chip ${p.paper === 'dark' ? 'on' : ''}" data-p="dark" style="background:#242427" title="맥 다크"></button>
            <button class="paper-chip ${p.paper === 'oled' ? 'on' : ''}" data-p="oled" style="background:#0f0f10" title="칠흑 밤독서"></button>
          </div>
        </div>
        <div class="aa-row">
          <span class="small sub">글꼴</span>
          <select class="inp" id="aaFont">
            <option value="serif" ${p.font === 'serif' ? 'selected' : ''}>고운바탕 (웹소설 명조)</option>
            <option value="noto" ${p.font === 'noto' ? 'selected' : ''}>본명조 (Noto Serif)</option>
            <option value="sans" ${p.font === 'sans' ? 'selected' : ''}>프리텐다드 (깔끔 고딕)</option>
            <option value="system" ${p.font === 'system' ? 'selected' : ''}>애플 · 시스템 기본</option>
          </select>
        </div>
        <div class="aa-row">
          <span class="small sub">글자 크기</span>
          <div style="display:flex;align-items:center;gap:8px">
            <button class="btn" id="aaSm">A−</button>
            <span class="num small" style="min-width:38px;text-align:center">${p.size}px</span>
            <button class="btn" id="aaLg">A+</button>
          </div>
        </div>
        <div class="aa-row">
          <span class="small sub">줄 간격</span>
          <input type="range" id="aaLh" min="1.55" max="2.25" step="0.05" value="${p.lineHeight}" style="width:130px">
        </div>
        <div class="aa-row">
          <span class="small sub">내 채팅(유저)</span>
          <div class="seg" id="aaUser">
            <button data-u="blend" class="${p.userMode === 'blend' ? 'on' : ''}" title="내 대사·지문을 소설 문단으로 자연스럽게 이어 줘요">합본</button>
            <button data-u="subtle" class="${p.userMode === 'subtle' ? 'on' : ''}" title="왼쪽에 은은한 선으로 표시해요">구분</button>
            <button data-u="hide" class="${p.userMode === 'hide' ? 'on' : ''}" title="AI 서술만 읽어요">숨김</button>
          </div>
        </div>
        <div class="aa-row">
          <span class="small sub">대사 강조 ("…")</span>
          <input type="checkbox" class="switch" id="aaDlg" ${p.dialogueHl ? 'checked' : ''}>
        </div>
        <div class="aa-row">
          <span class="small sub">문단 들여쓰기</span>
          <input type="checkbox" class="switch" id="aaIndent" ${p.indent ? 'checked' : ''}>
        </div>
        <div class="aa-row">
          <span class="small sub">채팅 삽화 이미지</span>
          <div style="display:flex;align-items:center;gap:6px">
            <div class="seg" id="aaImgSize">
              <button data-is="small" class="${p.imageSize === 'small' ? 'on' : ''}">작게</button>
              <button data-is="medium" class="${(p.imageSize || 'medium') === 'medium' ? 'on' : ''}">보통</button>
              <button data-is="full" class="${p.imageSize === 'full' ? 'on' : ''}">크게</button>
            </div>
            <input type="checkbox" class="switch" id="aaShowImg" ${p.showImages !== false ? 'checked' : ''}>
          </div>
        </div>
        <div class="aa-row">
          <span class="small sub">장면 상태줄</span>
          <input type="checkbox" class="switch" id="aaHud" ${p.showHud ? 'checked' : ''}>
        </div>
        <div class="aa-row">
          <span class="small sub">1화당 턴 수</span>
          <select class="inp" id="aaChSize">
            <option value="15" ${p.turnsPerChapter === 15 ? 'selected' : ''}>15턴씩</option>
            <option value="20" ${p.turnsPerChapter === 20 ? 'selected' : ''}>20턴씩 (권장)</option>
            <option value="40" ${p.turnsPerChapter === 40 ? 'selected' : ''}>40턴씩</option>
            <option value="9999" ${p.turnsPerChapter >= 9999 ? 'selected' : ''}>한 권 통째로</option>
          </select>
        </div>
      </div>
    `;

    const pop = $('aaPop');
    pop.onclick = e => e.stopPropagation();
    const apply = async () => { await savePrefs(); renderReader(); paintAaPopover(); };

    $('aaLayout').onclick = e => { const v = e.target.dataset?.v; if (v) { p.layout = v; state.pagedIndex = 0; apply(); } };
    $('aaPaper').onclick = e => { const v = e.target.dataset?.p; if (v) { p.paper = v; apply(); } };
    $('aaFont').onchange = e => { p.font = e.target.value; apply(); };
    $('aaSm').onclick = () => { p.size = Math.max(13.5, Number((p.size - 0.5).toFixed(1))); apply(); };
    $('aaLg').onclick = () => { p.size = Math.min(26, Number((p.size + 0.5).toFixed(1))); apply(); };
    $('aaLh').oninput = e => { p.lineHeight = Number(e.target.value); savePrefs(); renderReader(); };
    $('aaUser').onclick = e => { const v = e.target.dataset?.u; if (v) { p.userMode = v; apply(); } };
    $('aaDlg').onchange = e => { p.dialogueHl = e.target.checked; apply(); };
    $('aaIndent').onchange = e => { p.indent = e.target.checked; apply(); };
    $('aaShowImg').onchange = e => { p.showImages = e.target.checked; apply(); };
    $('aaImgSize').onclick = e => { const v = e.target.dataset?.is; if (v) { p.imageSize = v; p.showImages = true; apply(); } };
    $('aaHud').onchange = e => { p.showHud = e.target.checked; apply(); };
    $('aaChSize').onchange = e => { p.turnsPerChapter = Number(e.target.value); state.chapterIdx = 0; apply(); };
  }

  // ---------- 다꾸 스티커 트레이 & 드래그 앤 드롭 배치 ----------
  let lastStickerDeselectAt = 0;
  function deselectAllStickers() {
    if (!state.selectedStickerId && !document.querySelector('.placed-sticker.editing')) return false;
    state.selectedStickerId = null;
    lastStickerDeselectAt = Date.now();
    document.querySelectorAll('.placed-sticker.editing').forEach(el => el.classList.remove('editing'));
    return true;
  }

  function renderPlacedStickersHtml(list) {
    return (list || []).map(st => {
      const def = K.findSticker(st.stickerId, state.customStickers);
      const uri = st.customSrc || (def ? K.stickerDataUri(def) : '');
      if (!uri) return '';
      const rot = st.rot || 0;
      const nearTop = (st.y ?? 20) < 12 ? 'near-top' : '';
      return `
        <div class="placed-sticker ${nearTop} ${state.selectedStickerId === st.id ? 'editing' : ''}" data-stid="${esc(st.id)}"
             style="left:${st.x}%;top:${st.y}%;width:${st.size || 72}px;--unrot:${-rot}deg;transform:translate(-50%,-50%) rotate(${rot}deg)">
          <div class="st-ctrl">
            <button type="button" data-stact="rotL" title="왼쪽 회전">↺</button>
            <button type="button" data-stact="rotR" title="오른쪽 회전">↻</button>
            <button type="button" data-stact="sm" title="작게">−</button>
            <button type="button" data-stact="lg" title="크게">+</button>
            <button type="button" data-stact="del" title="떼기">✕</button>
            <button type="button" class="st-done" data-stact="done" title="이 자리에 내려놓기">✓</button>
          </div>
          <img src="${esc(uri)}" alt="" draggable="false" style="width:100%;height:auto;display:block;pointer-events:none">
        </div>
      `;
    }).join('');
  }

  function bindStickerLayer(layerEl, hostEl, stickerArray, onChanged) {
    if (!layerEl || !hostEl || !Array.isArray(stickerArray)) return;

    layerEl.querySelectorAll('.placed-sticker').forEach(el => {
      const id = el.dataset.stid;
      const item = stickerArray.find(x => x.id === id);
      if (!item) return;

      el.addEventListener('click', e => e.stopPropagation());

      el.querySelectorAll('[data-stact]').forEach(btn => {
        btn.addEventListener('pointerdown', e => e.stopPropagation());
        btn.addEventListener('click', async e => {
          e.stopPropagation();
          const act = btn.dataset.stact;
          if (act === 'done') {
            deselectAllStickers();
            return;
          }
          if (act === 'rotL') item.rot = (item.rot || 0) - 12;
          else if (act === 'rotR') item.rot = (item.rot || 0) + 12;
          else if (act === 'sm') item.size = Math.max(28, (item.size || 72) - 10);
          else if (act === 'lg') item.size = Math.min(260, (item.size || 72) + 10);
          else if (act === 'del') {
            const idx = stickerArray.findIndex(x => x.id === id);
            if (idx >= 0) stickerArray.splice(idx, 1);
            if (state.selectedStickerId === id) state.selectedStickerId = null;
            el.remove();
            await onChanged();
            return;
          }
          el.style.width = `${item.size}px`;
          el.style.setProperty('--unrot', `${-(item.rot || 0)}deg`);
          el.style.transform = `translate(-50%,-50%) rotate(${item.rot || 0}deg)`;
          await onChanged();
        });
      });

      el.addEventListener('pointerdown', e => {
        if (e.target.closest('.st-ctrl')) return;
        e.preventDefault();
        e.stopPropagation();

        const wasSelected = state.selectedStickerId === id && el.classList.contains('editing');
        state.selectedStickerId = id;
        document.querySelectorAll('.placed-sticker.editing').forEach(n => n.classList.toggle('editing', n === el));
        el.classList.add('editing');

        const pointerId = e.pointerId;
        try { el.setPointerCapture(pointerId); } catch (_) {}

        const rect = hostEl.getBoundingClientRect();
        const startX = e.clientX, startY = e.clientY;
        const origX = item.x, origY = item.y;
        let moved = false;
        let finished = false;

        const onMove = ev => {
          if (ev.pointerId !== pointerId) return;
          const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
          if (dist > 4) moved = true;
          if (!moved) return;
          const dx = ((ev.clientX - startX) / Math.max(1, rect.width)) * 100;
          const dy = ((ev.clientY - startY) / Math.max(1, rect.height)) * 100;
          item.x = Math.max(2, Math.min(98, Number((origX + dx).toFixed(2))));
          item.y = Math.max(1, Math.min(99, Number((origY + dy).toFixed(2))));
          el.style.left = `${item.x}%`;
          el.style.top = `${item.y}%`;
          el.classList.toggle('near-top', item.y < 12);
        };

        const finishDrag = async ev => {
          if (finished || (ev && ev.pointerId != null && ev.pointerId !== pointerId)) return;
          finished = true;
          try { el.releasePointerCapture(pointerId); } catch (_) {}
          el.removeEventListener('pointermove', onMove);
          el.removeEventListener('pointerup', finishDrag);
          el.removeEventListener('pointercancel', finishDrag);
          el.removeEventListener('lostpointercapture', finishDrag);

          // 이미 선택된 스티커를 드래그 없이 제자리에서 톡 누르면 바로 내려놓기(선택 해제)
          if (wasSelected && !moved) {
            deselectAllStickers();
            return;
          }
          if (moved) await onChanged();
        };

        el.addEventListener('pointermove', onMove);
        el.addEventListener('pointerup', finishDrag);
        el.addEventListener('pointercancel', finishDrag);
        el.addEventListener('lostpointercapture', finishDrag);
      });
    });
  }

  function toggleStickerTray(target) {
    if (state.stickerTrayOpen && state.stickerTrayTarget === target) {
      state.stickerTrayOpen = false;
      $('popoverHost').innerHTML = '';
      return;
    }
    state.aaOpen = false;
    state.stickerTrayOpen = true;
    state.stickerTrayTarget = target;
    paintStickerTray();
  }

  function paintStickerTray() {
    const cat = state.stickerCat;
    const builtins = K.BUILTIN_STICKERS.filter(s => cat === 'all' || s.cat === cat);
    const customs = cat === 'all' || cat === 'custom' ? state.customStickers : [];

    $('popoverHost').innerHTML = `
      <div class="sticker-tray" id="stTray">
        <div class="sheet-hd" style="padding:9px 12px">
          <span style="font-weight:650;font-size:12.5px">다꾸 스티커 · 마스킹테이프</span>
          <div style="display:flex;gap:5px">
            <button class="btn small" id="btnAddCustomSticker" title="내 컴퓨터의 투명 PNG 스티커 추가">+ 내 PNG</button>
            <button class="tbtn icon" id="btnCloseTray">✕</button>
          </div>
        </div>
        <div style="padding:8px 12px 0">
          <div class="seg" style="width:100%" id="stCatSeg">
            <button style="flex:1" data-c="all" class="${cat === 'all' ? 'on' : ''}">전체</button>
            <button style="flex:1" data-c="tape" class="${cat === 'tape' ? 'on' : ''}">테이프</button>
            <button style="flex:1" data-c="cute" class="${cat === 'cute' ? 'on' : ''}">귀여움</button>
            <button style="flex:1" data-c="vintage" class="${cat === 'vintage' ? 'on' : ''}">빈티지</button>
            <button style="flex:1" data-c="custom" class="${cat === 'custom' ? 'on' : ''}">내것(${state.customStickers.length})</button>
          </div>
        </div>
        <div class="sticker-grid">
          ${customs.map(cs => `
            <button class="sticker-pick" data-pick-custom="${esc(cs.id)}" title="${esc(cs.name)} (우클릭: 삭제)">
              <img src="${esc(cs.dataUrl)}" alt="${esc(cs.name)}">
            </button>
          `).join('')}
          ${builtins.map(bs => `
            <button class="sticker-pick" data-pick="${esc(bs.id)}" title="${esc(bs.name)}">
              ${bs.svg}
            </button>
          `).join('')}
        </div>
        <div class="small sub" style="padding:6px 12px 10px;border-top:.5px solid var(--sep)">
          누르면 붙어요 · 옮긴 뒤 <b>✓</b> 또는 빈 화면을 터치하면 내려놓아져요
        </div>
      </div>
    `;

    const tray = $('stTray');
    tray.onclick = e => e.stopPropagation();
    $('btnCloseTray').onclick = () => { state.stickerTrayOpen = false; $('popoverHost').innerHTML = ''; };
    $('btnAddCustomSticker').onclick = () => $('stickerUploadInput').click();
    $('stCatSeg').onclick = e => { const c = e.target.dataset?.c; if (c) { state.stickerCat = c; paintStickerTray(); } };

    tray.querySelectorAll('[data-pick]').forEach(btn => {
      btn.onclick = () => placeStickerToActiveTarget(btn.dataset.pick, null);
    });
    tray.querySelectorAll('[data-pick-custom]').forEach(btn => {
      const cs = state.customStickers.find(x => x.id === btn.dataset.pickCustom);
      if (!cs) return;
      btn.onclick = () => placeStickerToActiveTarget(cs.id, cs.dataUrl);
      btn.oncontextmenu = async e => {
        e.preventDefault();
        await S.deleteCustomSticker(cs.id);
        await reloadDataFromIdb();
        paintStickerTray();
      };
    });
  }

  function computeVisibleSpawnY(hostEl) {
    if (!hostEl) return 28;
    const rect = hostEl.getBoundingClientRect();
    if (rect.height <= 0) return 28;
    // 현재 화면 가운데쯤에 해당하는 host 내부 Y 비율 계산
    const targetClientY = window.innerHeight * 0.42;
    const relY = ((targetClientY - rect.top) / rect.height) * 100;
    return Math.max(6, Math.min(94, Number(relY.toFixed(2))));
  }

  async function placeStickerToActiveTarget(stickerId, customSrc) {
    const def = K.findSticker(stickerId, state.customStickers);
    const hostMap = {
      reader: $('stickerCanvasHost'),
      diary: $('diaryPageHost'),
      quote: $('qsPreviewHost'),
    };
    const spawnY = computeVisibleSpawnY(hostMap[state.stickerTrayTarget]);
    const newSt = {
      id: 'st_' + P.uid(),
      stickerId,
      customSrc: customSrc || undefined,
      x: Math.round(54 + (Math.random() * 18 - 9)),
      y: spawnY,
      size: def?.defaultW || 72,
      rot: Math.round(Math.random() * 12 - 6),
    };
    state.selectedStickerId = newSt.id;
    const closeTrayOnMobile = () => {
      if (isMobileViewport()) {
        state.stickerTrayOpen = false;
        $('popoverHost').innerHTML = '';
      } else {
        paintStickerTray();
      }
    };

    if (state.stickerTrayTarget === 'reader' && state.readingBookId) {
      const book = state.books.find(b => b.id === state.readingBookId);
      if (!book) return;
      newSt.chapter = state.chapterIdx;
      if (!book.stickers) book.stickers = [];
      book.stickers.push(newSt);
      await S.saveBook(book);
      renderReader();
      closeTrayOnMobile();
    } else if (state.stickerTrayTarget === 'diary') {
      const entry = state.diaryMap.get(state.selDate) || createEmptyDiary(state.selDate);
      entry.stickers.push(newSt);
      state.diaryMap.set(state.selDate, entry);
      await S.saveDiaryEntry(entry);
      renderDiaryView();
      closeTrayOnMobile();
    } else if (state.stickerTrayTarget === 'quote') {
      state.quoteDraft.stickers.push(newSt);
      renderQuoteStudioView();
      closeTrayOnMobile();
    }
  }

  // ---------- 3. 발췌 · 형광펜 모아보기 화면 ----------
  function renderScrapsView() {
    $('tbHeading').textContent = '발췌 · 형광펜';
    $('tbSub').textContent = '책에서 밑줄 그어 둔 문장과 여백 감상 메모를 한눈에 모아 봐요';
    $('tbTools').innerHTML = `<button class="btn primary" id="btnGoQuoteMaker">새 발췌 카드 만들기</button>`;
    $('btnGoQuoteMaker').onclick = () => setNav('quoteStudio');

    const items = [];
    for (const b of state.books) {
      for (const [pKey, hl] of Object.entries(b.highlights || {})) {
        items.push({ book: b, pKey, hl });
      }
    }
    items.sort((a, b) => new Date(b.hl.createdAt || 0) - new Date(a.hl.createdAt || 0));

    const view = $('mainView');
    if (!items.length) {
      view.innerHTML = `
        <div class="empty-state">
          <h3>아직 밑줄 그은 문장이 없어요</h3>
          <p>책을 읽다가 마음에 드는 문단을 클릭하면 5색 파스텔 형광펜과 감상 메모를 남길 수 있어요!</p>
        </div>
      `;
      return;
    }

    const colMap = { yellow: '#ffe066', pink: '#ff9ebb', mint: '#7ce0b8', purple: '#c8a2ff', blue: '#85c1ff' };
    view.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:16px;max-width:1180px;margin:0 auto">
        ${items.map((it, idx) => `
          <div class="group" style="padding:16px 18px;display:flex;flex-direction:column;justify-content:space-between;gap:12px;border-top:3.5px solid ${colMap[it.hl.color] || colMap.yellow}">
            <div>
              <div style="font-family:var(--font-serif);font-size:14.5px;line-height:1.75;word-break:keep-all">${esc(it.hl.text || '')}</div>
              ${it.hl.memo ? `<div class="small sub" style="margin-top:10px;padding:7px 10px;background:var(--row-alt);border-radius:7px">✎ ${esc(it.hl.memo)}</div>` : ''}
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:8px;border-top:.5px solid var(--sep)">
              <span class="small sub" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">『${esc(it.book.title)}』${it.hl.speaker ? ` · ${esc(it.hl.speaker)}` : ''}</span>
              <div style="display:flex;gap:5px;flex:none">
                <button class="btn small" data-sc-read="${idx}">본문 보기</button>
                <button class="btn soft small" data-sc-card="${idx}">다꾸 카드</button>
              </div>
            </div>
          </div>
        `).join('')}
      </div>
    `;

    view.querySelectorAll('[data-sc-read]').forEach(btn => {
      btn.onclick = () => {
        const it = items[Number(btn.dataset.scRead)];
        const turnId = it.pKey.split(':')[0];
        const chs = P.splitBookChapters(it.book, state.prefs.turnsPerChapter);
        const ci = Math.max(0, chs.findIndex(c => c.turns.some(t => t.id === turnId)));
        openBookReader(it.book.id, ci);
      };
    });
    view.querySelectorAll('[data-sc-card]').forEach(btn => {
      btn.onclick = () => {
        const it = items[Number(btn.dataset.scCard)];
        state.quoteDraft = {
          ...state.quoteDraft,
          quote: it.hl.text || '',
          speaker: it.hl.speaker || '',
          bookTitle: it.book.title,
          dateLabel: fmtDotDate(it.hl.createdAt || new Date()),
        };
        setNav('quoteStudio');
      };
    });
  }

  // ---------- 4. 다꾸 발췌 카드 스튜디오 ----------
  function renderQuoteStudioView() {
    $('tbHeading').textContent = '다꾸 발췌 카드 스튜디오';
    $('tbSub').textContent = '좋아하는 대사와 지문에 마스킹테이프·스티커를 붙여 고화질 이미지로 저장해요';
    $('tbTools').innerHTML = `
      <button class="btn" id="btnQsSticker">스티커 붙이기</button>
      <button class="btn" id="btnQsCopy">클립보드 복사</button>
      <button class="btn primary" id="btnQsDownload">PNG 이미지 저장</button>
    `;

    const d = state.quoteDraft;
    const th = K.QUOTE_THEMES.find(t => t.id === d.themeId) || K.QUOTE_THEMES[0];

    $('mainView').innerHTML = `
      <div class="quote-studio-grid" style="max-width:1040px;margin:0 auto">
        <div class="quote-canvas-wrap">
          <div class="quote-preview-card" id="qsPreviewHost"
               style="background:${th.bg};color:${th.ink};border:1px solid ${th.border};text-align:${d.align}">
            ${th.macLights ? `<div class="lights" style="margin-bottom:14px"><span class="light r"></span><span class="light y"></span><span class="light g"></span></div>` : ''}
            <div class="sticker-layer" id="qsStickerLayer">${renderPlacedStickersHtml(d.stickers)}</div>
            <div style="position:relative;z-index:2;font-family:${th.font === 'serif' ? 'var(--font-serif)' : 'var(--font)'};font-size:16.5px;line-height:1.82;white-space:pre-wrap;word-break:keep-all;margin-bottom:26px">${esc(d.quote)}</div>
            <div style="position:relative;z-index:2;border-top:1px solid ${th.border};padding-top:11px;display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 10px;font-size:12px;color:${th.sub};word-break:keep-all">
              <span>${esc([d.speaker || '', d.bookTitle ? `『${d.bookTitle}』` : ''].filter(Boolean).join(' · ') || '크랙 라이브러리')}</span>
              <span style="flex:none">${esc(d.dateLabel)}</span>
            </div>
          </div>
        </div>

        <div class="group" style="padding:14px;display:flex;flex-direction:column;gap:11px">
          <div>
            <div class="small sub" style="margin-bottom:5px">카드 종이 테마</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px" id="qsThemeGrid">
              ${K.QUOTE_THEMES.map(t => `<button class="btn ${t.id === d.themeId ? 'primary' : ''}" data-qt="${t.id}">${esc(t.name)}</button>`).join('')}
            </div>
          </div>
          <div>
            <div class="small sub" style="margin-bottom:4px">발췌 문장</div>
            <textarea class="inp" id="qsQuoteInp" rows="5" style="width:100%">${esc(d.quote)}</textarea>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
            <div>
              <div class="small sub" style="margin-bottom:4px">화자 이름</div>
              <input class="inp" id="qsSpeakerInp" value="${esc(d.speaker)}" style="width:100%" placeholder="선택">
            </div>
            <div>
              <div class="small sub" style="margin-bottom:4px">날짜 표기</div>
              <input class="inp" id="qsDateInp" value="${esc(d.dateLabel)}" style="width:100%">
            </div>
          </div>
          <div>
            <div class="small sub" style="margin-bottom:4px">작품 제목</div>
            <input class="inp" id="qsBookInp" value="${esc(d.bookTitle)}" style="width:100%">
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between">
            <span class="small sub">정렬</span>
            <div class="seg" id="qsAlignSeg">
              <button data-a="left" class="${d.align === 'left' ? 'on' : ''}">왼쪽</button>
              <button data-a="center" class="${d.align === 'center' ? 'on' : ''}">가운데</button>
            </div>
          </div>
          <button class="btn soft" id="btnQsClearSt">붙인 스티커 모두 떼기</button>
        </div>
      </div>
    `;

    $('btnQsSticker').onclick = e => { e.stopPropagation(); toggleStickerTray('quote'); };
    $('qsThemeGrid').onclick = e => { const qt = e.target.dataset?.qt; if (qt) { d.themeId = qt; renderQuoteStudioView(); } };
    $('qsAlignSeg').onclick = e => { const a = e.target.dataset?.a; if (a) { d.align = a; renderQuoteStudioView(); } };
    $('qsQuoteInp').oninput = e => { d.quote = e.target.value; renderQuoteStudioViewKeepFocus('qsQuoteInp'); };
    $('qsSpeakerInp').oninput = e => { d.speaker = e.target.value; renderQuoteStudioViewKeepFocus('qsSpeakerInp'); };
    $('qsDateInp').oninput = e => { d.dateLabel = e.target.value; renderQuoteStudioViewKeepFocus('qsDateInp'); };
    $('qsBookInp').oninput = e => { d.bookTitle = e.target.value; renderQuoteStudioViewKeepFocus('qsBookInp'); };
    $('btnQsClearSt').onclick = () => { d.stickers = []; renderQuoteStudioView(); };

    bindStickerLayer($('qsStickerLayer'), $('qsPreviewHost'), d.stickers, async () => {});

    $('btnQsDownload').onclick = async () => {
      const blob = await X.renderQuoteCardPng({ ...d, customStickers: state.customStickers });
      S.downloadBlob(blob, `발췌카드_${S.fileSafeName(d.bookTitle || '크랙라이브러리')}_${Date.now().toString().slice(-5)}.png`);
      showToast('고해상도 발췌 카드 PNG 이미지를 저장했어요!');
    };
    $('btnQsCopy').onclick = async () => {
      try {
        const blob = await X.renderQuoteCardPng({ ...d, customStickers: state.customStickers });
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        showToast('발췌 카드 이미지를 클립보드에 복사했어요!');
      } catch (_) {
        showToast('이 브라우저에서는 클립보드 복사가 막혀 있어 PNG 저장을 써 주세요.');
      }
    };
  }

  function renderQuoteStudioViewKeepFocus(id) {
    const el = $(id);
    const pos = el?.selectionStart;
    renderQuoteStudioView();
    const next = $(id);
    if (next) { next.focus(); if (pos != null) next.setSelectionRange(pos, pos); }
  }

  // ---------- 5. 플레이 다이어리 (macOS 달력 + 다꾸 일기장) ----------
  function createEmptyDiary(date) {
    return {
      date,
      title: '',
      content: '',
      paper: 'grid', // plain | grid | lined | dots
      stamps: [],
      bookIds: [],
      quotes: [],
      stickers: [],
    };
  }

  function renderDiaryView() {
    $('tbHeading').textContent = '플레이 다이어리';
    $('tbSub').textContent = '날짜별로 읽은 회차와 감정 스탬프, 명대사 스크랩, 다꾸 일기를 기록해요';
    $('tbTools').innerHTML = `
      <button class="btn" id="btnDiaryToday">오늘로 이동</button>
      <button class="btn soft" id="btnDiarySticker">다이어리 스티커 붙이기</button>
    `;

    const y = state.calYear, m = state.calMonth;
    const firstDay = new Date(y, m, 1).getDay();
    const lastDate = new Date(y, m + 1, 0).getDate();
    const todayStr = fmtYmd(new Date());
    const entry = state.diaryMap.get(state.selDate) || createEmptyDiary(state.selDate);

    const cells = [];
    for (let i = 0; i < firstDay; i++) cells.push(`<span></span>`);
    for (let d = 1; d <= lastDate; d++) {
      const ds = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const ent = state.diaryMap.get(ds);
      const firstStamp = ent?.stamps?.[0] ? K.DIARY_STAMPS.find(s => s.id === ent.stamps[0])?.icon : (ent && (ent.content || ent.quotes?.length) ? '•' : '');
      const cls = ['cal-day', ds === todayStr ? 'today' : '', ds === state.selDate ? 'sel' : ''].filter(Boolean).join(' ');
      cells.push(`<button class="${cls}" data-ymd="${ds}"><span>${d}</span><span class="cal-stamp">${firstStamp || ''}</span></button>`);
    }

    const [sy, sm, sd] = state.selDate.split('-').map(Number);
    const weekNames = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
    const dow = weekNames[new Date(sy, sm - 1, sd).getDay()];

    $('mainView').innerHTML = `
      <div class="diary-layout">
        <div class="cal-card">
          <div class="cal-hd">
            <h3>${y}년 ${m + 1}월</h3>
            <div style="display:flex;gap:4px">
              <button class="btn small" id="calPrev">‹</button>
              <button class="btn small" id="calToday">오늘</button>
              <button class="btn small" id="calNext">›</button>
            </div>
          </div>
          <div class="cal-weekdays"><span>일</span><span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span>토</span></div>
          <div class="cal-days" id="calDays">${cells.join('')}</div>

          <div style="margin-top:16px;padding-top:12px;border-top:.5px solid var(--sep)">
            <div class="small sub" style="margin-bottom:6px">최근 기록한 일기</div>
            <div style="display:flex;flex-direction:column;gap:4px;max-height:210px;overflow-y:auto">
              ${[...state.diaryMap.values()]
                .filter(x => x.content || x.title || x.stamps?.length || x.quotes?.length)
                .sort((a, b) => b.date.localeCompare(a.date))
                .slice(0, 12)
                .map(x => {
                  const icons = (x.stamps || []).map(id => K.DIARY_STAMPS.find(s => s.id === id)?.icon || '').join('');
                  return `<button class="toc-item ${x.date === state.selDate ? 'on' : ''}" data-ymd="${esc(x.date)}"><span>${esc(x.date)} ${icons}</span><span class="small sub" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:120px">${esc(x.title || x.content.slice(0, 18) || '스크랩')}</span></button>`;
                }).join('') || `<div class="small faint">달력에서 날짜를 골라 첫 일기를 적어 보세요.</div>`}
            </div>
          </div>
        </div>

        <section class="diary-page paper-${esc(entry.paper || 'grid')}" id="diaryPageHost">
          <div class="sticker-layer" id="diaryStickerLayer">${renderPlacedStickersHtml(entry.stickers || [])}</div>

          <div style="position:relative;z-index:2">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:10px">
              <div>
                <div class="small sub">${sy}년 ${sm}월 ${sd}일 ${dow}</div>
                <input class="inp" id="diaryTitleInp" value="${esc(entry.title || '')}" placeholder="오늘의 플레이 한 줄 제목…"
                       style="font-size:17px;font-weight:650;border:0;background:transparent;padding:2px 0;width:min(440px,80vw)">
              </div>
              <div class="seg" id="diaryPaperSeg">
                <button data-pp="grid" class="${entry.paper === 'grid' ? 'on' : ''}">모눈</button>
                <button data-pp="lined" class="${entry.paper === 'lined' ? 'on' : ''}">줄노트</button>
                <button data-pp="dots" class="${entry.paper === 'dots' ? 'on' : ''}">도트</button>
                <button data-pp="plain" class="${entry.paper === 'plain' ? 'on' : ''}">무지</button>
              </div>
            </div>

            <div class="stamp-bar" id="diaryStampBar">
              ${K.DIARY_STAMPS.map(s => `
                <button class="stamp-chip ${(entry.stamps || []).includes(s.id) ? 'on' : ''}" data-stamp="${s.id}">
                  ${s.icon} ${esc(s.label)}
                </button>
              `).join('')}
            </div>

            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:14px">
              <select class="inp" id="diaryLinkBookSel">
                <option value="">+ 오늘 함께한 책 연결하기…</option>
                ${state.books.map(b => `<option value="${esc(b.id)}">${esc(b.title)}</option>`).join('')}
              </select>
              ${(entry.bookIds || []).map(bid => {
                const bk = state.books.find(x => x.id === bid);
                return bk ? `<span class="tag blue" style="cursor:pointer" data-open-bk="${esc(bid)}">📖 ${esc(bk.title)} <b data-rm-bk="${esc(bid)}" style="margin-left:4px;cursor:pointer">×</b></span>` : '';
              }).join('')}
            </div>

            ${(entry.quotes || []).length ? `
              <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:14px">
                ${entry.quotes.map((q, qi) => `
                  <div style="background:var(--accent-soft);border-left:3px solid var(--accent);padding:9px 12px;border-radius:0 8px 8px 0;position:relative">
                    <div style="font-family:var(--font-serif);font-size:13.5px;line-height:1.65">${esc(q.text)}</div>
                    <div class="small sub" style="margin-top:3px">『${esc(q.bookTitle || '')}』${q.speaker ? ` · ${esc(q.speaker)}` : ''}</div>
                    <button class="tbtn icon small" data-rm-qt="${qi}" style="position:absolute;top:4px;right:4px">✕</button>
                  </div>
                `).join('')}
              </div>
            ` : ''}

            <textarea class="inp" id="diaryBodyInp" rows="12" placeholder="오늘 캐릭터와 어떤 장면이 가장 좋았나요? 자유롭게 플레이 일기를 남겨 보세요…"
                      style="width:100%;background:color-mix(in srgb, var(--panel) 78%, transparent);font-size:14px;line-height:1.85;padding:12px 14px">${esc(entry.content || '')}</textarea>
          </div>
        </section>
      </div>
    `;

    const persist = async () => {
      state.diaryMap.set(state.selDate, entry);
      await S.saveDiaryEntry(entry);
      updateSidebarCounts();
    };

    $('btnDiaryToday').onclick = $('calToday').onclick = () => {
      const now = new Date();
      state.calYear = now.getFullYear(); state.calMonth = now.getMonth(); state.selDate = fmtYmd(now);
      renderDiaryView();
    };
    $('btnDiarySticker').onclick = e => { e.stopPropagation(); toggleStickerTray('diary'); };
    $('calPrev').onclick = () => { state.calMonth--; if (state.calMonth < 0) { state.calMonth = 11; state.calYear--; } renderDiaryView(); };
    $('calNext').onclick = () => { state.calMonth++; if (state.calMonth > 11) { state.calMonth = 0; state.calYear++; } renderDiaryView(); };

    $('mainView').querySelectorAll('[data-ymd]').forEach(b => {
      b.onclick = () => { state.selDate = b.dataset.ymd; renderDiaryView(); };
    });
    $('diaryPaperSeg').onclick = async e => {
      const pp = e.target.dataset?.pp; if (!pp) return;
      entry.paper = pp; await persist(); renderDiaryView();
    };
    $('diaryStampBar').onclick = async e => {
      const btn = e.target.closest('[data-stamp]'); if (!btn) return;
      const sid = btn.dataset.stamp;
      const idx = entry.stamps.indexOf(sid);
      if (idx >= 0) entry.stamps.splice(idx, 1); else entry.stamps.push(sid);
      await persist(); renderDiaryView();
    };
    $('diaryLinkBookSel').onchange = async e => {
      const bid = e.target.value; if (!bid) return;
      if (!entry.bookIds.includes(bid)) entry.bookIds.push(bid);
      await persist(); renderDiaryView();
    };
    $('mainView').querySelectorAll('[data-open-bk]').forEach(el => {
      el.onclick = e => {
        if (e.target.dataset?.rmBk) return;
        openBookReader(el.dataset.openBk);
      };
    });
    $('mainView').querySelectorAll('[data-rm-bk]').forEach(el => {
      el.onclick = async e => {
        e.stopPropagation();
        entry.bookIds = entry.bookIds.filter(x => x !== el.dataset.rmBk);
        await persist(); renderDiaryView();
      };
    });
    $('mainView').querySelectorAll('[data-rm-qt]').forEach(el => {
      el.onclick = async () => {
        entry.quotes.splice(Number(el.dataset.rmQt), 1);
        await persist(); renderDiaryView();
      };
    });

    let saveDebounce = 0;
    const debouncedSave = () => { clearTimeout(saveDebounce); saveDebounce = setTimeout(persist, 350); };
    $('diaryTitleInp').oninput = e => { entry.title = e.target.value; debouncedSave(); };
    $('diaryBodyInp').oninput = e => { entry.content = e.target.value; debouncedSave(); };

    bindStickerLayer($('diaryStickerLayer'), $('diaryPageHost'), entry.stickers, persist);
  }

  // ---------- 6. 표지 꾸미기 스튜디오 (맥 시트) ----------
  function openCoverStudio(book) {
    const draft = JSON.parse(JSON.stringify(book.cover || {}));
    let draftTitle = book.title;
    let draftSub = book.subtitle || '';
    let draftAuthor = book.author || '';
    let draftTags = (book.tags || []).join(', ');
    const bookImages = P.collectBookImages(book.turns);

    const host = $('sheetHost');
    const paint = () => {
      const previewBook = { ...book, title: draftTitle, subtitle: draftSub, author: draftAuthor, cover: draft };
      host.innerHTML = `
        <div class="sheet-backdrop" id="covBackdrop">
          <div class="sheet wide" onclick="event.stopPropagation()">
            <div class="sheet-hd">
              <div class="lights"><span class="light r" id="covCloseDot"></span><span class="light y"></span><span class="light g"></span></div>
              <h3>표지 · 도서 정보 꾸미기</h3>
              <span style="width:42px"></span>
            </div>
            <div class="sheet-bd cov-sheet-grid">
              <div style="display:flex;flex-direction:column;align-items:center;gap:10px">
                <div class="book-cover-wrap" id="covLivePreview" style="width:196px">${renderBookCoverArt(previewBook)}</div>
                <span class="small sub">실제 서재 표지 미리보기</span>
              </div>

              <div style="display:flex;flex-direction:column;gap:11px">
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
                  <div>
                    <div class="small sub" style="margin-bottom:3px">책 제목</div>
                    <input class="inp" id="cvTitle" value="${esc(draftTitle)}" style="width:100%">
                  </div>
                  <div>
                    <div class="small sub" style="margin-bottom:3px">부제 (회차 · 시작설정)</div>
                    <input class="inp" id="cvSub" value="${esc(draftSub)}" style="width:100%">
                  </div>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
                  <div>
                    <div class="small sub" style="margin-bottom:3px">작가 · 페르소나 표기</div>
                    <input class="inp" id="cvAuthor" value="${esc(draftAuthor)}" style="width:100%">
                  </div>
                  <div>
                    <div class="small sub" style="margin-bottom:3px">컬렉션 태그 (쉼표 구분)</div>
                    <input class="inp" id="cvTags" value="${esc(draftTags)}" placeholder="예: 로맨스, 완결, 최애" style="width:100%">
                  </div>
                </div>

                <div>
                  <div class="small sub" style="margin-bottom:4px">표지 레이아웃</div>
                  <div class="seg" id="cvLayoutSeg">
                    <button data-ly="classic" class="${draft.layout === 'classic' ? 'on' : ''}">하드커버</button>
                    <button data-ly="frame" class="${draft.layout === 'frame' ? 'on' : ''}">금박 프레임</button>
                    <button data-ly="illust" class="${draft.layout === 'illust' ? 'on' : ''}">일러스트 화보</button>
                  </div>
                </div>

                <div>
                  <div class="small sub" style="margin-bottom:4px">표지 색상 팔레트</div>
                  <div style="display:flex;gap:7px;flex-wrap:wrap" id="cvPalList">
                    ${P.COVER_PALETTES.map(pl => `
                      <button type="button" class="paper-chip ${draft.palette === pl.id ? 'on' : ''}" data-pal="${pl.id}" style="background:${pl.bg}"></button>
                    `).join('')}
                  </div>
                </div>

                <div style="display:grid;grid-template-columns:130px 1fr;gap:8px">
                  <div>
                    <div class="small sub" style="margin-bottom:3px">상단 배지</div>
                    <input class="inp" id="cvBadge" value="${esc(draft.badge || '')}" style="width:100%">
                  </div>
                  <div>
                    <div class="small sub" style="margin-bottom:3px">문고본 띠지 문구 (비우면 숨김)</div>
                    <input class="inp" id="cvObi" value="${esc(draft.obiText || '')}" placeholder="예: 빗소리와 홍차 향이 남는 밤의 기록" style="width:100%">
                  </div>
                </div>

                <div>
                  <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:5px">
                    <span class="small sub">표지 일러스트</span>
                    <div style="display:flex;gap:5px">
                      <button type="button" class="btn small" id="cvUploadImg">내 이미지 올리기</button>
                      ${draft.imageUrl ? `<button type="button" class="btn small danger" id="cvClearImg">그림 빼기</button>` : ''}
                    </div>
                  </div>
                  ${bookImages.length ? `
                    <div style="display:flex;gap:6px;overflow-x:auto;padding:4px 0">
                      ${bookImages.slice(0, 18).map(u => `
                        <img src="${esc(resolveBookImg(book, u))}" data-pick-img="${esc(u)}" alt=""
                             style="width:52px;height:68px;object-fit:cover;border-radius:6px;cursor:pointer;border:2px solid ${draft.imageUrl === u ? 'var(--accent)' : 'transparent'}">
                      `).join('')}
                    </div>
                  ` : `<div class="small faint">본문 속 삽화가 있으면 여기서 바로 표지로 고를 수 있어요.</div>`}
                </div>
              </div>
            </div>
            <div class="sheet-ft">
              <button class="btn" id="covCancel">취소</button>
              <button class="btn primary" id="covSave">표지 저장</button>
            </div>
          </div>
        </div>
      `;

      const refreshLiveCover = () => {
        const box = $('covLivePreview');
        if (box) box.innerHTML = renderBookCoverArt({ ...book, title: draftTitle, subtitle: draftSub, author: draftAuthor, cover: draft });
      };
      $('covBackdrop').onclick = $('covCancel').onclick = $('covCloseDot').onclick = () => { host.innerHTML = ''; };
      $('cvTitle').oninput = e => { draftTitle = e.target.value; refreshLiveCover(); };
      $('cvSub').oninput = e => { draftSub = e.target.value; refreshLiveCover(); };
      $('cvAuthor').oninput = e => { draftAuthor = e.target.value; refreshLiveCover(); };
      $('cvTags').oninput = e => { draftTags = e.target.value; };
      $('cvBadge').oninput = e => { draft.badge = e.target.value; refreshLiveCover(); };
      $('cvObi').oninput = e => { draft.obiText = e.target.value; refreshLiveCover(); };

      $('cvLayoutSeg').onclick = e => { const ly = e.target.dataset?.ly; if (ly) { draft.layout = ly; paint(); } };
      $('cvPalList').onclick = e => { const pl = e.target.dataset?.pal; if (pl) { draft.palette = pl; draft.imageUrl = ''; paint(); } };
      if ($('cvClearImg')) $('cvClearImg').onclick = () => { draft.imageUrl = ''; paint(); };
      $('cvUploadImg').onclick = () => {
        const inp = $('coverImgInput');
        inp.onchange = () => {
          const f = inp.files?.[0]; if (!f) return;
          const fr = new FileReader();
          fr.onload = () => { draft.imageUrl = fr.result; paint(); };
          fr.readAsDataURL(f);
          inp.value = '';
        };
        inp.click();
      };
      host.querySelectorAll('[data-pick-img]').forEach(img => {
        img.onclick = () => { draft.imageUrl = img.dataset.pickImg; paint(); };
      });

      $('covSave').onclick = async () => {
        book.title = draftTitle.trim() || book.title;
        book.subtitle = draftSub.trim();
        book.author = draftAuthor.trim();
        book.tags = draftTags.split(',').map(s => s.trim()).filter(Boolean);
        book.cover = draft;
        await S.saveBook(book);
        host.innerHTML = '';
        showToast('표지와 도서 정보를 저장했어요!');
        renderMain();
      };
    };
    paint();
  }

  // ---------- 단독 소장본 (.html) 내보내기 시트 ----------
  function openStandaloneExportSheet(book) {
    const imgCount = book.stats?.imageCount || 0;
    const host = $('sheetHost');
    host.innerHTML = `
      <div class="sheet-backdrop" id="expBackdrop">
        <div class="sheet" onclick="event.stopPropagation()">
          <div class="sheet-hd">
            <h3>단독 소장본 (.html) 파일로 박제하기</h3>
          </div>
          <div class="sheet-bd">
            <p style="margin:0 0 12px;line-height:1.6" class="sub">
              <b>『${esc(book.title)}』</b> 한 권을 맥 웹소설 리더 화면(종이 테마·글꼴·목차·검색·내가 꾸민 표지·형광펜·메모 포함)째로 <b>파일 딱 하나(.html)</b>에 구워 내보내요.<br>
              외장하드나 USB에 넣어 두면 10년 뒤 인터넷 없이 더블클릭만 해도 그대로 열리고, 이 파일을 다시 크랙 라이브러리에 끌어다 넣으면 서재로 복원도 돼요!
            </p>
            <div class="group">
              <div class="group-row">
                <div class="grow">
                  <div style="font-weight:550">본문 삽화 이미지까지 파일 안에 영구 박제 (${imgCount}장)</div>
                  <div class="small sub">켜면 크랙 원본 링크가 만료돼도 그림이 안 깨져요 (대신 사진 수만큼 파일 용량이 커져요)</div>
                </div>
                <input type="checkbox" class="switch" id="expEmbedSwitch" ${imgCount > 0 && imgCount <= 60 ? 'checked' : ''}>
              </div>
            </div>
            <div id="expProgBox" class="small sub" style="margin-top:10px" hidden></div>
          </div>
          <div class="sheet-ft">
            <button class="btn" id="expCancel">취소</button>
            <button class="btn primary" id="expRunBtn">소장본 .html 다운로드</button>
          </div>
        </div>
      </div>
    `;

    $('expBackdrop').onclick = $('expCancel').onclick = () => { host.innerHTML = ''; };
    $('expRunBtn').onclick = async () => {
      const embed = $('expEmbedSwitch').checked;
      const btn = $('expRunBtn');
      const prog = $('expProgBox');
      btn.disabled = true;
      prog.hidden = false;
      prog.textContent = '소장본 파일을 굽는 중이에요…';
      try {
        const blob = await X.buildStandaloneBookHtml(book, {
          embedImages: embed,
          customStickers: state.customStickers,
          readerPrefs: state.prefs,
          onProgress: (cur, tot) => { prog.textContent = `삽화 이미지를 박제하는 중… (${cur} / ${tot}장)`; },
        });
        S.downloadBlob(blob, `${S.fileSafeName(book.title)}_소장본.html`);
        host.innerHTML = '';
        showToast('단독 소장본 .html 파일을 저장했어요!');
      } catch (e) {
        prog.textContent = '오류: ' + e.message;
        btn.disabled = false;
      }
    };
  }

  function openIosReaderMenuSheet(book, chapters) {
    const host = $('sheetHost');
    host.innerHTML = `
      <div class="sheet-backdrop" id="iosRdBackdrop">
        <div class="sheet" onclick="event.stopPropagation()">
          <div class="sheet-hd"><h3>${esc(book.title)}</h3></div>
          <div class="sheet-bd" style="display:flex;flex-direction:column;gap:12px">
            <label class="ios-search-box" style="display:flex">
              <svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg>
              <input id="iosRdSearch" type="search" placeholder="이 책 안에서 대사·단어 검색…" value="${esc(state.readerSearch)}">
            </label>
            <div class="group">
              <div class="group-row" id="iosActFav" style="cursor:pointer">
                <div class="grow" style="font-weight:550">${book.favorite ? '★ 즐겨찾기 해제' : '☆ 즐겨찾기에 추가'}</div>
              </div>
              <div class="group-row" id="iosActCover" style="cursor:pointer">
                <div class="grow" style="font-weight:550">표지 · 띠지 꾸미기</div>
              </div>
              <div class="group-row" id="iosActQr" style="cursor:pointer">
                <div class="grow" style="font-weight:550;color:var(--accent)">QR로 다른 기기(아이폰 · 안드로이드 · PC)에 보내기</div>
              </div>
              <div class="group-row" id="iosActHtml" style="cursor:pointer">
                <div class="grow" style="font-weight:550">단독 소장본 (.html) 파일로 저장</div>
              </div>
              <div class="group-row" id="iosActManage" style="cursor:pointer">
                <div class="grow" style="font-weight:550">삽화 오프라인 보관 · 도서 관리</div>
              </div>
            </div>
          </div>
          <div class="sheet-ft"><button class="btn primary" id="iosRdDone" style="width:100%">완료</button></div>
        </div>
      </div>
    `;
    $('iosRdBackdrop').onclick = $('iosRdDone').onclick = () => { host.innerHTML = ''; };
    $('iosRdSearch').oninput = e => { state.readerSearch = e.target.value; paintReaderStage(book, chapters); };
    $('iosActFav').onclick = async () => { book.favorite = !book.favorite; await S.saveBook(book); host.innerHTML = ''; renderReader(); };
    $('iosActCover').onclick = () => { host.innerHTML = ''; openCoverStudio(book); };
    $('iosActQr').onclick = () => { host.innerHTML = ''; openQrSyncSheet({ mode: 'send', singleBook: book }); };
    $('iosActHtml').onclick = () => { host.innerHTML = ''; openStandaloneExportSheet(book); };
    $('iosActManage').onclick = () => { host.innerHTML = ''; openBookDetailSheet(book); };
  }

  function openBookDetailSheet(book) {
    const host = $('sheetHost');
    const cachedCnt = Object.keys(book.offlineImages || {}).length;
    host.innerHTML = `
      <div class="sheet-backdrop" id="dtBackdrop">
        <div class="sheet" onclick="event.stopPropagation()">
          <div class="sheet-hd"><h3>『${esc(book.title)}』 관리</h3></div>
          <div class="sheet-bd">
            <div class="group">
              <div class="group-row">
                <div class="grow">
                  <div style="font-weight:550">QR로 폰 · 태블릿 · PC에 바로 보내기</div>
                  <div class="small sub">아이폰 · 안드로이드 카메라로 QR만 비추면 표지·형광펜·스티커까지 3초 만에 옮겨져요</div>
                </div>
                <button class="btn primary" id="dtOpenQr">QR 보내기</button>
              </div>
              <div class="group-row">
                <div class="grow">
                  <div style="font-weight:550">표지 · 도서 정보 꾸미기</div>
                  <div class="small sub">표지 레이아웃·색상·띠지 문구·삽화 표지를 바꿔요</div>
                </div>
                <button class="btn" id="dtOpenCover">표지 꾸미기</button>
              </div>
              <div class="group-row">
                <div class="grow">
                  <div style="font-weight:550">단독 소장본 (.html) 파일로 내보내기</div>
                  <div class="small sub">리더 화면·표지·형광펜·삽화를 파일 하나로 박제해요</div>
                </div>
                <button class="btn" id="dtOpenHtml">소장본 .html</button>
              </div>
              <div class="group-row">
                <div class="grow">
                  <div style="font-weight:550">삽화 오프라인 영구 보관 (${cachedCnt} / ${book.stats?.imageCount || 0}장 완료)</div>
                  <div class="small sub">크랙 이미지 링크가 나중에 사라져도 내 서재/폴더에서 깨지지 않게 그림을 미리 받아 둬요</div>
                </div>
                <button class="btn" id="dtArchiveImgs">그림 박제하기</button>
              </div>
              <div class="group-row">
                <div class="grow">
                  <div style="font-weight:550">단일 도서 원본(.book.json) 내보내기</div>
                  <div class="small sub">형광펜·스티커·표지 설정이 모두 담긴 JSON 파일이에요</div>
                </div>
                <button class="btn" id="dtExportJson">JSON 저장</button>
              </div>
              <div class="group-row">
                <div class="grow">
                  <div style="font-weight:550;color:var(--down)">서재에서 이 책 지우기</div>
                  <div class="small sub">연결된 내 PC 폴더에서도 함께 삭제돼요</div>
                </div>
                <button class="btn danger" id="dtDelete">책 삭제</button>
              </div>
            </div>
          </div>
          <div class="sheet-ft"><button class="btn primary" id="dtClose">닫기</button></div>
        </div>
      </div>
    `;
    $('dtBackdrop').onclick = $('dtClose').onclick = () => { host.innerHTML = ''; };
    $('dtOpenQr').onclick = () => { host.innerHTML = ''; openQrSyncSheet({ mode: 'send', singleBook: book }); };
    $('dtOpenCover').onclick = () => { host.innerHTML = ''; openCoverStudio(book); };
    $('dtOpenHtml').onclick = () => { host.innerHTML = ''; openStandaloneExportSheet(book); };
    $('dtArchiveImgs').onclick = async () => {
      const btn = $('dtArchiveImgs');
      btn.disabled = true;
      const res = await S.archiveBookImages(book, (c, t) => { btn.textContent = `${c}/${t}장…`; });
      showToast(`삽화 ${res.ok}장을 오프라인 서재에 영구 보관했어요!`);
      openBookDetailSheet(book);
    };
    $('dtExportJson').onclick = () => {
      S.downloadBlob(new Blob([JSON.stringify(book, null, 2)], { type: 'application/json' }), `${S.fileSafeName(book.title)}.book.json`);
    };
    $('dtDelete').onclick = () => { host.innerHTML = ''; confirmDeleteBook(book); };
  }

  function confirmDeleteBook(book) {
    const host = $('sheetHost');
    host.innerHTML = `
      <div class="sheet-backdrop" id="delBackdrop">
        <div class="sheet" style="max-width:420px" onclick="event.stopPropagation()">
          <div class="sheet-hd"><h3>책을 삭제할까요?</h3></div>
          <div class="sheet-bd"><p style="margin:0" class="sub">『${esc(book.title)}』에 남긴 형광펜 메모와 표지 설정도 함께 지워져요.</p></div>
          <div class="sheet-ft">
            <button class="btn" id="delNo">취소</button>
            <button class="btn danger" id="delYes">삭제하기</button>
          </div>
        </div>
      </div>
    `;
    $('delBackdrop').onclick = $('delNo').onclick = () => { host.innerHTML = ''; };
    $('delYes').onclick = async () => {
      await S.deleteBook(book.id);
      await reloadDataFromIdb();
      host.innerHTML = '';
      showToast('서재에서 책을 삭제했어요.');
      renderMain();
    };
  }

  function openImageLightbox(book, src, origUrl) {
    const host = $('lightboxHost');
    host.innerHTML = `
      <div class="lightbox" id="lbWrap">
        <img src="${esc(src)}" alt="">
        <div style="display:flex;gap:8px">
          <button class="btn primary" id="lbSetCover">이 삽화를 책 표지로 지정</button>
          <button class="btn" id="lbClose">닫기 (Esc)</button>
        </div>
      </div>
    `;
    $('lbWrap').onclick = $('lbClose').onclick = () => { host.innerHTML = ''; };
    $('lbSetCover').onclick = async e => {
      e.stopPropagation();
      book.cover = { ...(book.cover || {}), imageUrl: origUrl, layout: 'illust' };
      await S.saveBook(book);
      host.innerHTML = '';
      showToast('선택한 삽화를 책 표지로 지정했어요!');
    };
  }

  // ---------- 6.5 QR 코드 & 6자리 코드 실시간 무선 전송 + 원클릭 앱 설치 ----------
  function syncInstallButtonsVisibility() {
    const sideBtn = $('btnInstallAppSide');
    if (sideBtn) sideBtn.hidden = isRunningStandalone();
  }

  async function triggerAppInstall() {
    if (isRunningStandalone()) {
      showToast('이미 독립 앱으로 설치되어 실행 중이에요!');
      return;
    }
    if (deferredInstallPrompt) {
      try {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice?.outcome === 'accepted') {
          deferredInstallPrompt = null;
          showToast('크랙 라이브러리를 앱으로 설치했어요!');
        }
        return;
      } catch (_) {}
    }
    openInstallGuideSheet();
  }

  function openInstallGuideSheet() {
    const host = $('sheetHost');
    const ua = navigator.userAgent || '';
    const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isAndroid = /Android/i.test(ua);
    const isIosChrome = isIOS && /CriOS/i.test(ua);

    host.innerHTML = `
      <div class="sheet-backdrop" id="instBackdrop">
        <div class="sheet" style="max-width:480px" onclick="event.stopPropagation()">
          <div class="sheet-hd"><h3>바탕화면 · 홈 화면에 앱으로 설치하기</h3></div>
          <div class="sheet-bd" style="display:flex;flex-direction:column;gap:12px">
            <div class="group">
              <div class="group-row" style="${!isIOS && !isAndroid ? 'background:color-mix(in srgb,var(--accent) 8%,transparent)' : ''}">
                <div class="grow">
                  <div style="font-weight:620">💻 PC 크롬 · 엣지 · 웨일 ${!isIOS && !isAndroid ? '(현재 기기)' : ''}</div>
                  <div class="small sub" style="margin-top:3px">브라우저 오른쪽 맨 위 <b>⋮ 메뉴 → [전송, 공유, 저장] → [페이지 앱으로 설치...]</b>를 누르면 바탕화면·독(Dock)에 진짜 앱으로 깔려요.<br><span style="opacity:.85">※ 시크릿 창에서는 크롬 정책상 설치 버튼이 숨겨지며, 이미 설치된 경우 주소창에 [앱에서 열기] 아이콘이 떠요!</span></div>
                </div>
              </div>
              <div class="group-row" style="${isIOS ? 'background:color-mix(in srgb,var(--accent) 8%,transparent)' : ''}">
                <div class="grow">
                  <div style="font-weight:620">📱 아이폰 · 아이패드 ${isIosChrome ? '(크롬 사용 중)' : isIOS ? '(사파리 사용 중)' : '(사파리 · 크롬)'}</div>
                  <div class="small sub" style="margin-top:3px">
                    • <b>아이폰 크롬</b>: 주소창 오른쪽 <b>공유(↑) 아이콘 → [더보기(⋯)] → [홈 화면에 추가]</b><br>
                    • <b>아이폰 사파리</b>: 화면 아래쪽 <b>공유(↑) 아이콘 → [홈 화면에 추가]</b>
                  </div>
                </div>
              </div>
              <div class="group-row" style="${isAndroid ? 'background:color-mix(in srgb,var(--accent) 8%,transparent)' : ''}">
                <div class="grow">
                  <div style="font-weight:620">🤖 안드로이드 (크롬 · 삼성 인터넷)</div>
                  <div class="small sub" style="margin-top:3px">오른쪽 위 <b>⋮ 메뉴 → [홈 화면에 추가] → [설치]</b>(삼성 인터넷은 하단 <b>≡ → 현재 페이지 추가 → 홈 화면</b>)를 누르면 앱처럼 설치돼요.</div>
                </div>
              </div>
            </div>
          </div>
          <div class="sheet-ft"><button class="btn primary" id="instClose" style="min-width:96px">확인</button></div>
        </div>
      </div>
    `;
    $('instBackdrop').onclick = $('instClose').onclick = () => { host.innerHTML = ''; };
  }

  function fmtByteSize(bytes) {
    if (!bytes || bytes < 1024) return `${bytes || 0} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  async function applyIncomingQrPayload(payload) {
    let added = 0, updated = 0, diaryCnt = 0, stCnt = 0;
    let firstBookId = null;

    if (Array.isArray(payload?.stickers)) {
      for (const st of payload.stickers) {
        if (st && st.id) { await S.idb.put('stickers', st); stCnt++; }
      }
    }
    if (Array.isArray(payload?.diary)) {
      for (const d of payload.diary) {
        if (d && d.date) { await S.saveDiaryEntry(d); diaryCnt++; }
      }
    }
    const books = payload?.kind === 'single-book' && payload.book
      ? [payload.book]
      : (Array.isArray(payload?.books) ? payload.books : []);

    for (const b of books) {
      if (!b || !Array.isArray(b.turns)) continue;
      const r = await upsertImportedBook(b);
      if (!firstBookId) firstBookId = r.book.id;
      if (r.updated) updated++; else added++;
    }
    await reloadDataFromIdb();
    return { added, updated, totalBooks: added + updated, diaryCnt, stCnt, firstBookId };
  }

  function openQrSyncSheet({ mode = 'send', singleBook = null, autoCode = '' } = {}) {
    closeActiveQrSession();
    const host = $('sheetHost');
    let curTab = autoCode ? 'receive' : (mode === 'receive' ? 'receive' : 'send');
    let sendScope = singleBook ? ('book:' + singleBook.id) : 'all';

    const inApp = Q.detectInAppBrowser();

    function closeSheet() {
      closeActiveQrSession();
      host.innerHTML = '';
    }

    function paint() {
      closeActiveQrSession();
      const hasBooks = state.books.length > 0;
      const hasAnyData = hasBooks || state.diaryMap.size > 0 || state.customStickers.length > 0;

      const inAppHtml = inApp.isInApp ? `
        <div class="qr-inapp-warn">
          <b>⚠️ 인앱 브라우저(${esc(inApp.appName)})로 열렸어요!</b><br>
          카톡·인스타 내장 창에서 받으면 앱을 닫았을 때 서재가 초기화될 수 있어요.
          ${inApp.isAndroid
            ? `<div style="margin-top:7px"><button type="button" class="btn primary" id="btnQrOpenChrome">크롬 브라우저로 열어서 안전하게 받기</button></div>`
            : `<br>아이폰 <b>기본 카메라 앱</b>으로 QR을 찍거나 오른쪽 아래 <b>[⋯ → Safari로 열기]</b>를 추천해요!`}
        </div>
      ` : '';

      let bodyInner = '';
      if (curTab === 'send') {
        if (!hasAnyData) {
          bodyInner = `
            <div class="qr-box-wrap" style="padding:28px 16px">
              <div style="font-weight:620">아직 보낼 책이나 일기가 없어요</div>
              <div class="small sub">먼저 이 기기에 채팅 로그를 불러오거나, 상단에서 <b>[받기 (코드 입력)]</b> 탭을 눌러 다른 기기에서 받아 보세요!</div>
              <button type="button" class="btn primary" id="qrSwitchToRecv">다른 기기에서 받기로 전환</button>
            </div>
          `;
        } else {
          bodyInner = `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <span class="small sub" style="font-weight:550">보낼 범위</span>
              <select class="inp" id="qrScopeSel" style="flex:1;min-width:190px">
                <option value="all" ${sendScope === 'all' ? 'selected' : ''}>전체 서재 통째로 (책 ${state.books.length}권 · 일기 ${state.diaryMap.size}개 · 내 스티커)</option>
                ${state.books.map(b => `<option value="book:${esc(b.id)}" ${sendScope === 'book:' + b.id ? 'selected' : ''}>이 책 1권만 — 『${esc(b.title)}』</option>`).join('')}
              </select>
            </div>
            <div class="qr-box-wrap">
              <div class="qr-svg-card" id="qrSvgMount">
                <span class="small sub">QR 준비 중…</span>
              </div>
              <div class="qr-code-pill">
                <span class="small sub">6자리 코드</span>
                <span class="qr-code-num" id="qrCodeLabel">--- - ---</span>
                <button type="button" class="btn" id="qrCopyLinkBtn" style="padding:2px 8px;font-size:11.5px">링크 복사</button>
              </div>
              <div style="width:100%;max-width:340px;display:flex;flex-direction:column;gap:6px">
                <div class="qr-prog-track" id="qrSendProgWrap" hidden><div class="qr-prog-bar" id="qrSendProgBar" style="width:0%"></div></div>
                <div class="small" id="qrSendStatus" style="font-weight:550;color:var(--label)">연결 채널을 여는 중…</div>
                <div class="small sub" id="qrSendMeta">아이폰 · 안드로이드 · 태블릿 기본 카메라로 QR을 비추면 바로 서재에 꽂혀요!</div>
              </div>
            </div>
            <div class="small sub" style="text-align:center;line-height:1.5">
              전송이 끝날 때까지 이 창을 켜 두세요 · AES-256 종단간 암호화 (서버에 대화 저장 0바이트)
            </div>
          `;
        }
      } else {
        bodyInner = `
          ${inAppHtml}
          <div class="qr-box-wrap" style="padding:22px 16px">
            <div style="font-weight:620;font-size:14.5px">보내는 기기 화면의 6자리 숫자 코드</div>
            <div class="small sub">아이폰 · 안드로이드는 기본 카메라로 QR을 바로 찍어도 되고, 아래에 6자리 숫자를 직접 쳐도 똑같이 받아져요!</div>
            <input id="qrPinInp" class="inp qr-pin-input" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="9" placeholder="000 - 000" value="${esc(autoCode ? Q.formatSixDigitCode(autoCode) : '')}">
            <div style="display:flex;gap:8px;width:100%;max-width:240px">
              <button type="button" class="btn primary" id="qrStartRecvBtn" style="width:100%;min-height:36px;font-weight:600">연결해서 바로 받기</button>
            </div>
            <div style="width:100%;max-width:340px;display:flex;flex-direction:column;gap:6px;margin-top:4px">
              <div class="qr-prog-track" id="qrRecvProgWrap" hidden><div class="qr-prog-bar" id="qrRecvProgBar" style="width:0%"></div></div>
              <div class="small" id="qrRecvStatus" style="font-weight:550;color:var(--label-2)"></div>
            </div>
          </div>
        `;
      }

      host.innerHTML = `
        <div class="sheet-backdrop" id="qrBackdrop">
          <div class="sheet" style="max-width:480px" onclick="event.stopPropagation()">
            <div class="sheet-hd" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <h3>📲 QR 무선 전송 <span class="small sub" style="font-weight:450">아이폰 · 안드로이드 · PC</span></h3>
              <div class="seg" id="qrTabSeg">
                <button type="button" data-qtab="send" class="${curTab === 'send' ? 'on' : ''}">보내기 (QR)</button>
                <button type="button" data-qtab="receive" class="${curTab === 'receive' ? 'on' : ''}">받기 (코드)</button>
              </div>
            </div>
            <div class="sheet-bd" style="display:flex;flex-direction:column;gap:12px">
              ${bodyInner}
            </div>
            <div class="sheet-ft">
              ${curTab === 'send' && hasAnyData ? `<button type="button" class="btn" id="qrRefreshBtn">새 QR 발급</button>` : ''}
              <button type="button" class="btn primary" id="qrCloseBtn" style="min-width:88px">닫기</button>
            </div>
          </div>
        </div>
      `;

      $('qrBackdrop').onclick = $('qrCloseBtn').onclick = closeSheet;
      $('qrTabSeg').onclick = e => {
        const t = e.target.dataset?.qtab;
        if (t && t !== curTab) { curTab = t; autoCode = ''; paint(); }
      };
      if ($('qrSwitchToRecv')) $('qrSwitchToRecv').onclick = () => { curTab = 'receive'; paint(); };
      if ($('qrRefreshBtn')) $('qrRefreshBtn').onclick = () => paint();
      if ($('qrScopeSel')) $('qrScopeSel').onchange = e => { sendScope = e.target.value; paint(); };
      if ($('btnQrOpenChrome')) {
        $('btnQrOpenChrome').onclick = () => {
          const targetUrl = autoCode ? `${location.origin}${location.pathname}#qr=${String(autoCode).replace(/\D/g, '')}` : location.href;
          Q.openExternalChromeOnAndroid(targetUrl);
        };
      }

      if (curTab === 'send' && hasAnyData) {
        bootSender();
      } else if (curTab === 'receive') {
        const inp = $('qrPinInp');
        const btn = $('qrStartRecvBtn');
        inp.oninput = () => {
          const digits = inp.value.replace(/\D/g, '').slice(0, 6);
          inp.value = digits.length > 3 ? `${digits.slice(0, 3)} - ${digits.slice(3)}` : digits;
        };
        inp.onkeydown = e => { if (e.key === 'Enter') btn.click(); };
        btn.onclick = () => bootReceiver(inp.value);
        if (autoCode && String(autoCode).replace(/\D/g, '').length === 6) {
          bootReceiver(autoCode);
        }
      }
    }

    async function bootSender() {
      let payloadObj = null;
      let summary = null;
      if (sendScope.startsWith('book:')) {
        const bid = sendScope.slice(5);
        const b = state.books.find(x => x.id === bid) || state.books[0];
        const usedCustomIds = new Set((b.stickers || []).map(s => s.stickerId));
        const relatedStickers = state.customStickers.filter(cs => usedCustomIds.has(cs.id));
        payloadObj = { kind: 'single-book', book: b, stickers: relatedStickers };
        summary = { kind: 'single-book', title: b.title, bookCount: 1, diaryCount: 0 };
      } else {
        payloadObj = {
          kind: 'full-library',
          books: state.books,
          diary: [...state.diaryMap.values()],
          stickers: state.customStickers,
        };
        summary = {
          kind: 'full-library',
          title: `전체 서재 (${state.books.length}권)`,
          bookCount: state.books.length,
          diaryCount: state.diaryMap.size,
        };
      }

      try {
        const sess = await Q.startSenderSession({
          payloadObj,
          summary,
          onState: st => {
            const stEl = $('qrSendStatus');
            const barWrap = $('qrSendProgWrap');
            const bar = $('qrSendProgBar');
            if (!stEl) return;
            if (st.phase === 'connecting') {
              stEl.textContent = '전송 채널 연결 중…';
            } else if (st.phase === 'waiting') {
              stEl.textContent = '📱 카메라로 QR을 비추거나 6자리 코드를 입력해 주세요';
            } else if (st.phase === 'preparing' || st.phase === 'sending') {
              if (barWrap) barWrap.hidden = false;
              if (bar) { bar.classList.remove('ok'); bar.style.width = `${st.progress || 5}%`; }
              stEl.textContent = `⚡ 받는 기기와 연결됨! 암호화 전송 중… (${st.progress || 0}%)`;
            } else if (st.phase === 'done') {
              if (barWrap) barWrap.hidden = false;
              if (bar) { bar.classList.add('ok'); bar.style.width = '100%'; }
              stEl.textContent = '✓ 전송 완료! 받는 기기 서재에 안전하게 저장되었어요.';
              showToast('QR 무선 전송이 완료되었어요!');
            } else if (st.phase === 'expired' || st.phase === 'error') {
              stEl.textContent = '⚠️ ' + (st.message || '연결 오류');
            }
          },
        });
        activeQrSession = sess;
        if ($('qrSvgMount')) $('qrSvgMount').innerHTML = sess.qrSvg;
        if ($('qrCodeLabel')) $('qrCodeLabel').textContent = sess.formattedCode;
        if ($('qrSendMeta')) {
          $('qrSendMeta').textContent = `${summary.kind === 'single-book' ? `『${summary.title}』 1권` : `책 ${summary.bookCount}권 · 일기 ${summary.diaryCount}개`} (${fmtByteSize(sess.rawBytesLength)}) · 아이폰 · 안드로이드 모두 호환`;
        }
        if ($('qrCopyLinkBtn')) {
          $('qrCopyLinkBtn').onclick = async () => {
            try {
              await navigator.clipboard.writeText(sess.qrUrl);
              showToast('바로 받기 링크를 복사했어요! 받는 기기 브라우저에서 열면 바로 받아져요.');
            } catch (_) {
              showToast('코드: ' + sess.formattedCode);
            }
          };
        }
      } catch (err) {
        if ($('qrSendStatus')) $('qrSendStatus').textContent = '오류: ' + err.message;
      }
    }

    async function bootReceiver(rawPin) {
      const digits = String(rawPin || '').replace(/\D/g, '');
      const stEl = $('qrRecvStatus');
      const barWrap = $('qrRecvProgWrap');
      const bar = $('qrRecvProgBar');
      const btn = $('qrStartRecvBtn');
      if (digits.length !== 6) {
        if (stEl) stEl.textContent = '6자리 숫자 코드를 모두 입력해 주세요!';
        return;
      }
      closeActiveQrSession();
      if (btn) btn.disabled = true;
      if (barWrap) barWrap.hidden = false;
      if (bar) { bar.classList.remove('ok'); bar.style.width = '4%'; }

      let importRes = null;
      try {
        activeQrSession = await Q.startReceiverSession({
          code: digits,
          onPayload: async payload => {
            importRes = await applyIncomingQrPayload(payload);
          },
          onState: st => {
            if (!stEl) return;
            if (st.phase === 'connecting' || st.phase === 'handshaking') {
              stEl.textContent = `보내는 기기(${st.code})와 암호화 연결 중…`;
            } else if (st.phase === 'receiving') {
              if (bar) bar.style.width = `${st.progress || 8}%`;
              const label = st.summary?.title ? `『${st.summary.title}』` : '서재 데이터';
              stEl.textContent = `📥 ${label} 받는 중… (${st.progress || 0}%)`;
            } else if (st.phase === 'done') {
              if (bar) { bar.classList.add('ok'); bar.style.width = '100%'; }
              stEl.textContent = '✓ 서재에 모두 저장했어요!';
              setTimeout(() => {
                closeSheet();
                if (importRes?.totalBooks === 1 && importRes.firstBookId && !importRes.diaryCnt) {
                  openBookReader(importRes.firstBookId);
                  showToast('QR로 받은 책을 서재에 꽂고 바로 펼쳤어요!');
                } else {
                  setNav('all');
                  showToast(`QR 전송 완료! (책 ${importRes?.totalBooks || 0}권${importRes?.diaryCnt ? ` · 일기 ${importRes.diaryCnt}개` : ''})`);
                }
              }, 550);
            } else if (st.phase === 'error') {
              if (btn) btn.disabled = false;
              stEl.textContent = '⚠️ ' + (st.message || '받기 실패');
            }
          },
        });
      } catch (err) {
        if (btn) btn.disabled = false;
        if (stEl) stEl.textContent = '⚠️ ' + err.message;
      }
    }

    paint();
  }

  function checkUrlQrHash() {
    const h = location.hash || '';
    const m = h.match(/(?:^|[#&])qr=(\d{6})\b/);
    if (!m) return false;
    const code = m[1];
    try {
      history.replaceState(null, '', location.pathname + location.search);
    } catch (_) {}
    openQrSyncSheet({ mode: 'receive', autoCode: code });
    return true;
  }

  // ---------- 7. 소장 · 연동 설정 화면 ----------
  function renderSettingsView() {
    $('tbHeading').textContent = '소장 · 연동 설정';
    $('tbSub').textContent = '내 컴퓨터 영구 소장 폴더, 전체 백업, 크랙 원클릭 연동 스크립트를 관리해요';
    $('tbTools').innerHTML = '';

    const liveFolder = S.getFolderName();
    const userscriptUrl = new URL('userscript/crack-library.user.js', location.href).href;

    $('mainView').innerHTML = `
      <div style="max-width:760px;margin:0 auto;display:flex;flex-direction:column;gap:22px">
        <div>
          <div style="font-weight:650;margin:0 2px 8px">1. 내 컴퓨터 폴더 영구 소장 (권장)</div>
          <div class="group">
            <div class="group-row">
              <div class="grow">
                <div style="font-weight:550">${liveFolder ? `연결됨: 📁 ${esc(liveFolder)}` : '내 PC의 서재 폴더 연결하기'}</div>
                <div class="small sub">지정한 내 컴퓨터 폴더 안에 모든 책(<code>books/</code>), 플레이 다이어리(<code>diary/</code>), 내 스티커가 파일로 실시간 자동 저장돼요. 브라우저 캐시를 지워도 절대 날아가지 않아요.</div>
              </div>
              <div style="display:flex;gap:6px">
                <button class="btn primary" id="stConnectFolder">${liveFolder ? '다른 폴더 고르기' : '폴더 선택하기'}</button>
                ${liveFolder ? `<button class="btn" id="stDisconnectFolder">연결 해제</button>` : ''}
              </div>
            </div>
          </div>
        </div>

        <div>
          <div style="font-weight:650;margin:0 2px 8px">2. 크랙(crack.wrtn.ai) 채팅방 원클릭 연동</div>
          <div class="group">
            <div class="group-row">
              <div class="grow">
                <div style="font-weight:550">크랙 라이브러리 연동 유저스크립트 설치 (Tampermonkey)</div>
                <div class="small sub">설치하면 크랙 채팅방 오른쪽 패널에 <b>「크랙 라이브러리로 보내기」</b> 버튼이 생겨요. 누르면 지금 채팅방 대화 전체를 읽어 이 서재로 바로 꽂아 줘요! (이어서 플레이한 뒤 다시 누르면 표지·형광펜은 그대로 두고 새 턴만 업데이트돼요)</div>
              </div>
              <a class="btn primary" href="${esc(userscriptUrl)}" target="_blank" rel="noopener">유저스크립트 설치</a>
            </div>
            <div class="group-row">
              <div class="grow">
                <div style="font-weight:550">파일로 직접 불러오기 (설치 없이 이용)</div>
                <div class="small sub">「크랙 채팅 편의 기능」 등에서 받은 TXT · JSON · MD · HTML · EPUB 파일을 서재 화면 어디에나 끌어다 놓으면 자동으로 책이 만들어져요.</div>
              </div>
              <button class="btn" onclick="document.getElementById('fileInput').click()">파일 고르기</button>
            </div>
          </div>
        </div>

        <div>
          <div style="font-weight:650;margin:0 2px 8px">3. PC ↔ 아이폰 · 안드로이드 · 태블릿 QR 무선 전송 & 백업</div>
          <div class="group">
            <div class="group-row">
              <div class="grow">
                <div style="font-weight:550">📲 QR 코드 · 6자리 코드 3초 무선 전송 (아이폰 · 안드로이드 공용)</div>
                <div class="small sub">ZIP 파일이나 카톡·파일 앱을 거칠 필요 없이, 보내는 기기에서 QR을 띄우고 <b>아이폰 · 안드로이드 · 아이패드 · 갤탭</b> 카메라로 비추면(또는 6자리 숫자 코드를 입력하면) 책·표지·형광펜·스티커·다이어리가 암호화 직통으로 바로 꽂혀요! 폰 → PC 역방향 전송도 그대로 돼요.</div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button class="btn primary" id="stQrSend">QR로 보내기</button>
                <button class="btn" id="stQrRecv">코드로 받기</button>
              </div>
            </div>
            <div class="group-row">
              <div class="grow">
                <div style="font-weight:550">전체 서재 + 다이어리 + 내 스티커 백업 (.zip)</div>
                <div class="small sub">지금 서재의 책 ${state.books.length}권과 일기 ${state.diaryMap.size}개, 커스텀 스티커 ${state.customStickers.length}개를 ZIP 파일 하나로 내려받아요.</div>
              </div>
              <button class="btn" id="stExportZip">전체 백업 ZIP 받기</button>
            </div>
            <div class="group-row">
              <div class="grow">
                <div style="font-weight:550">백업 · 소장본 파일 불러오기</div>
                <div class="small sub">내보낸 백업(.zip / .json)이나 단독 소장본(.html)을 넣어 복원해요.</div>
              </div>
              <button class="btn" onclick="document.getElementById('fileInput').click()">파일 불러오기</button>
            </div>
          </div>
        </div>

        <div>
          <div style="font-weight:650;margin:0 2px 8px">4. 바탕화면 · 홈 화면 앱 설치 & 테마</div>
          <div class="group">
            <div class="group-row">
              <div class="grow">
                <div style="font-weight:550">${isRunningStandalone() ? '✓ 현재 독립 앱으로 실행 중이에요' : '바탕화면 · 독(Dock) · 폰 홈 화면에 앱으로 설치'}</div>
                <div class="small sub">크롬 주소창 아이콘을 찾을 필요 없이 오른쪽 버튼을 누르면 바로 앱 설치 창(또는 현재 브라우저별 2초 설치 안내)이 열려요.</div>
              </div>
              <button class="btn primary" id="stInstallApp" ${isRunningStandalone() ? 'disabled' : ''}>${isRunningStandalone() ? '설치됨' : '앱으로 설치'}</button>
            </div>
            <div class="group-row">
              <div class="grow">
                <div style="font-weight:550">앱 화면 테마</div>
                <div class="small sub">서재와 다이어리 바깥 창의 밝기예요 (책 속 종이 색은 리더의 Aa에서 따로 골라요)</div>
              </div>
              <div class="seg" id="stThemeSeg">
                <button data-th="auto" class="${state.prefs.appTheme === 'auto' ? 'on' : ''}">시스템 맞춤</button>
                <button data-th="light" class="${state.prefs.appTheme === 'light' ? 'on' : ''}">맥 라이트</button>
                <button data-th="dark" class="${state.prefs.appTheme === 'dark' ? 'on' : ''}">맥 다크</button>
              </div>
            </div>
            <div class="group-row">
              <div class="grow">
                <div style="font-weight:550">100% 내 기기 로컬 동작 (서버 저장 0%)</div>
                <div class="small sub">크랙 라이브러리는 외부 서버에 대화 내용을 저장하지 않아요. QR 전송도 브라우저 안에서 AES-256으로 암호화되어 직통 전달돼요.</div>
              </div>
              <span class="tag green">오프라인 · 안전</span>
            </div>
          </div>
        </div>
      </div>
    `;

    $('stConnectFolder').onclick = handleConnectFolder;
    if ($('stDisconnectFolder')) $('stDisconnectFolder').onclick = async () => {
      await S.disconnectLocalFolder();
      state.folderStatus = { state: 'none', name: '' };
      showToast('폴더 연결을 해제했어요. (폴더 안의 파일들은 그대로 안전하게 남아 있어요)');
      renderMain();
    };
    $('stQrSend').onclick = () => openQrSyncSheet({ mode: 'send' });
    $('stQrRecv').onclick = () => openQrSyncSheet({ mode: 'receive' });
    $('stInstallApp').onclick = triggerAppInstall;
    $('stExportZip').onclick = async () => {
      const blob = await S.exportFullBackupZip();
      S.downloadBlob(blob, `크랙라이브러리_전체백업_${fmtYmd(new Date())}.zip`);
      showToast('전체 서재 백업 ZIP 파일을 저장했어요!');
    };
    $('stThemeSeg').onclick = async e => {
      const th = e.target.dataset?.th; if (!th) return;
      state.prefs.appTheme = th;
      await savePrefs();
      renderSettingsView();
    };
  }

  // ---------- 파일 불러오기 & 폴더 핸들러 ----------
  async function handleFiles(fileList) {
    const files = [...(fileList || [])];
    if (!files.length) return;
    let added = 0, updated = 0, backupRestored = false;

    for (const file of files) {
      try {
        const res = await P.parseAnyFile(file);
        if (res.kind === 'backup') {
          await S.importFullBackupPayload(res.payload);
          await reloadDataFromIdb();
          backupRestored = true;
        } else if (res.kind === 'books') {
          for (const b of res.books) {
            const r = await upsertImportedBook(b);
            if (r.updated) updated++; else added++;
          }
        } else if (res.kind === 'book') {
          const r = await upsertImportedBook(res.book);
          if (r.updated) updated++; else added++;
          if (files.length === 1) {
            openBookReader(r.book.id);
            showToast(r.updated ? `『${r.book.title}』에 새 대화 턴을 업데이트했어요!` : `『${r.book.title}』 책을 서재에 꽂았어요!`);
            return;
          }
        }
      } catch (e) {
        console.error(e);
        showToast(`${file.name} 파일을 읽지 못했어요: ${e.message}`, 4500);
      }
    }

    if (backupRestored) showToast('전체 서재 백업을 성공적으로 복원했어요!');
    else if (added || updated) showToast(`새 책 ${added}권 추가${updated ? `, 기존 책 ${updated}권 업데이트` : ''} 완료!`);
    renderMain();
  }

  async function handleConnectFolder() {
    try {
      const res = await S.connectLocalFolder();
      state.folderStatus = { state: 'connected', name: res.name };
      await reloadDataFromIdb();
      showToast(`내 컴퓨터 「${res.name}」 폴더와 연결되었어요! (총 ${res.totalBooks}권 동기화)`);
      renderMain();
    } catch (e) {
      if (e.name !== 'AbortError') showToast(e.message, 4500);
    }
  }

  async function handleReconnectFolder() {
    const res = await S.reconnectSavedFolder({ prompt: true });
    state.folderStatus = res;
    await reloadDataFromIdb();
    if (res.state === 'connected') showToast(`「${res.name}」 폴더 자동 저장이 다시 켜졌어요!`);
    renderMain();
  }

  function closePopovers() {
    state.aaOpen = false;
    state.stickerTrayOpen = false;
    $('popoverHost').innerHTML = '';
  }

  function isMobileViewport() {
    return window.innerWidth <= 860;
  }

  function setSideCollapsed(collapsed) {
    $('app').classList.toggle('side-collapsed', Boolean(collapsed));
    $('btnExpandSide').hidden = !collapsed;
  }

  // ---------- 이벤트 바인딩 & 크랙 유저스크립트 postMessage 브릿지 ----------
  function wireGlobalEvents() {
    // 사이드바 네비게이션
    $('sidebar').addEventListener('click', e => {
      const navBtn = e.target.closest('.nav[data-nav]');
      if (navBtn) {
        setNav(navBtn.dataset.nav);
        if (isMobileViewport()) setSideCollapsed(true);
      }
    });
    $('btnSideFolder').onclick = () => {
      if (isMobileViewport()) setSideCollapsed(true);
      if (!S.getFolderName() && state.folderStatus.state === 'needs-permission') handleReconnectFolder();
      else if (!S.getFolderName()) handleConnectFolder();
      else setNav('settings');
    };
    $('btnImportMain').onclick = () => {
      if (isMobileViewport()) setSideCollapsed(true);
      $('fileInput').click();
    };
    if ($('btnQrSide')) {
      $('btnQrSide').onclick = () => openQrSyncSheet({ mode: state.books.length ? 'send' : 'receive' });
    }
    if ($('btnInstallAppSide')) {
      $('btnInstallAppSide').onclick = triggerAppInstall;
    }
    window.addEventListener('beforeinstallprompt', e => {
      deferredInstallPrompt = e;
      syncInstallButtonsVisibility();
    });
    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      syncInstallButtonsVisibility();
    });
    window.addEventListener('hashchange', () => {
      checkUrlQrHash();
    });
    $('btnBackToLib').onclick = () => setNav('all');

    const toggleSide = () => {
      const nextCollapsed = !$('app').classList.contains('side-collapsed');
      setSideCollapsed(nextCollapsed);
    };
    $('btnCollapseSide').onclick = toggleSide;
    $('btnExpandSide').onclick = toggleSide;
    if ($('iosTabbar')) {
      $('iosTabbar').addEventListener('click', e => {
        const tab = e.target.closest('.ios-tab[data-ios-nav]');
        if (tab) setNav(tab.dataset.iosNav);
      });
    }

    // 파일 인풋
    $('fileInput').onchange = async e => { await handleFiles(e.target.files); e.target.value = ''; };
    $('stickerUploadInput').onchange = async e => {
      const files = [...(e.target.files || [])];
      for (const f of files) await S.addCustomSticker(f);
      await reloadDataFromIdb();
      e.target.value = '';
      if (state.stickerTrayOpen) { state.stickerCat = 'custom'; paintStickerTray(); }
      showToast(`내 PNG 스티커 ${files.length}개를 추가했어요!`);
    };

    // 화면 전체 드래그 앤 드롭
    let dragDepth = 0;
    window.addEventListener('dragenter', e => {
      if (e.dataTransfer?.types?.includes('Files')) {
        dragDepth++;
        $('dropOverlay').hidden = false;
      }
    });
    window.addEventListener('dragover', e => {
      if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
    });
    window.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) $('dropOverlay').hidden = true;
    });
    window.addEventListener('drop', async e => {
      dragDepth = 0;
      $('dropOverlay').hidden = true;
      if (e.dataTransfer?.files?.length) {
        e.preventDefault();
        await handleFiles(e.dataTransfer.files);
      }
    });

    // 빈 곳 터치/클릭 시 선택된 스티커 내려놓기 & 팝오버 닫기
    document.addEventListener('pointerdown', e => {
      if (state.selectedStickerId && !e.target.closest('.placed-sticker') && !e.target.closest('#stTray')) {
        deselectAllStickers();
      }
    });
    document.addEventListener('click', () => {
      if ($('popoverHost').innerHTML && !state.stickerTrayOpen) {
        closePopovers();
      }
    });

    // 단축키
    window.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleSide();
        return;
      }
      if (e.key === 'Escape') {
        if ($('lightboxHost').innerHTML) { $('lightboxHost').innerHTML = ''; return; }
        if ($('sheetHost').innerHTML) { closeActiveQrSession(); $('sheetHost').innerHTML = ''; return; }
        if ($('popoverHost').innerHTML) { closePopovers(); return; }
        if (state.readingBookId) { setNav('all'); return; }
      }
      if (state.readingBookId && (state.prefs.layout === 'paged2' || state.prefs.layout === 'paged1')) {
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
        const book = state.books.find(b => b.id === state.readingBookId);
        if (!book) return;
        const chs = P.splitBookChapters(book, state.prefs.turnsPerChapter);
        if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); turnPage(-1, chs); }
        else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); turnPage(1, chs); }
      }
    });

    window.addEventListener('resize', () => {
      if (state.readingBookId && (state.prefs.layout === 'paged2' || state.prefs.layout === 'paged1')) {
        const book = state.books.find(b => b.id === state.readingBookId);
        if (book) updatePagedMetrics(P.splitBookChapters(book, state.prefs.turnsPerChapter));
      }
    });

    // 크랙 연동 유저스크립트(crack-library.user.js)에서 바로 책 수신!
    window.addEventListener('message', async e => {
      const d = e.data;
      if (!d || typeof d !== 'object') return;
      if (d.type === 'CRACK_LIBRARY_PING') {
        e.source?.postMessage({ type: 'CRACK_LIBRARY_READY', version: '1.0.0' }, '*');
        return;
      }
      if (d.type === 'CRACK_LIBRARY_PUSH_BOOK' && d.payload) {
        try {
          const parsed = typeof d.payload === 'string' ? P.parseJsonText(d.payload) : P.parseJsonText(JSON.stringify(d.payload));
          if (parsed.kind === 'book') {
            const r = await upsertImportedBook(parsed.book);
            openBookReader(r.book.id);
            showToast(r.updated ? `크랙에서 『${r.book.title}』 새 대화 턴을 업데이트했어요!` : `크랙에서 『${r.book.title}』 대화를 서재로 가져왔어요!`);
            e.source?.postMessage({ type: 'CRACK_LIBRARY_IMPORT_OK', title: r.book.title }, '*');
          }
        } catch (err) {
          showToast('크랙에서 보낸 대화를 읽는 중 오류가 났어요: ' + err.message, 4500);
        }
      }
    });
    if (window.opener) {
      try { window.opener.postMessage({ type: 'CRACK_LIBRARY_READY', version: '1.0.0' }, '*'); } catch (_) {}
    }
  }

  async function init() {
    const savedPrefs = await S.idb.getKv('readerPrefs');
    if (savedPrefs) state.prefs = { ...DEFAULT_PREFS, ...savedPrefs };
    applyAppTheme();

    state.folderStatus = await S.reconnectSavedFolder({ prompt: false });
    await reloadDataFromIdb();

    // 이전 버전이 자동으로 넣어 두었던 샘플 예시 도서가 남아 있으면 자동 정리
    const autoSamples = state.books.filter(b =>
      b.id === 'sample_dearest_welcome' ||
      b.id === 'sample_welcome_book' ||
      /\(예시 도서\)\s*$/.test(b.title || '')
    );
    if (autoSamples.length) {
      for (const sb of autoSamples) await S.deleteBook(sb.id);
      await reloadDataFromIdb();
    }

    wireGlobalEvents();
    syncInstallButtonsVisibility();
    syncIosTabbar();
    renderMain();
    checkUrlQrHash();

    if ('serviceWorker' in navigator && /^https?:$/i.test(location.protocol)) {
      let refreshing = false;
      const hadController = Boolean(navigator.serviceWorker.controller);
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController && !refreshing) {
          refreshing = true;
          location.reload();
        }
      });
      navigator.serviceWorker.register('./sw.js?v=20261226-8').then(reg => reg.update()).catch(() => {});
    }
  }

  init();
})();
