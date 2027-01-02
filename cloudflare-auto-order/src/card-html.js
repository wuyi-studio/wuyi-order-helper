/**
 * Generates clean HTML for:
 * 1. Headless Chromium (Cloudflare Browser Run) to screenshot into WUYI Confirmation Card PNG
 * 2. Mobile-friendly edit / photo-pick page (/edit/:draftId)
 * 3. PIN-protected Admin Pending Orders Dashboard (/admin)
 */

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderCardHtml(draft, imageDataUrls = []) {
  const flowerText = (draft.flowerText && draft.flowerText !== '無') ? draft.flowerText.trim() : '';
  const cakeText = (draft.cakeText && draft.cakeText !== '無') ? draft.cakeText.trim() : '';
  const sections = [];
  if (flowerText) sections.push({ type: 'flower', text: flowerText });
  if (cakeText) sections.push({ type: 'cake', text: cakeText });
  if (sections.length === 0) sections.push({ type: 'cake', text: (draft.cleanText || '').trim() });

  const NUM_EMOJIS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣'];

  // Determine which section gets the reference photos:
  // For combined orders (flower + cake), default to 'cake' (2️⃣) matching WUYI sample #4,
  // unless admin explicitly switched imagePlacement to 'flower' (1️⃣).
  let imgSectionIdx = 0;
  if (sections.length > 1) {
    const pref = draft.imagePlacement || 'cake';
    const foundIdx = sections.findIndex((s) => s.type === pref);
    imgSectionIdx = foundIdx >= 0 ? foundIdx : sections.length - 1;
  }

  const renderLines = (txt) => {
    return txt.split('\n').map((rawLine) => {
      const line = rawLine.trimEnd();
      const trimmed = line.trim();
      if (!trimmed) return '<div class="sp"></div>';
      if (/^(?:需加購|加購)[：:]/i.test(trimmed)) {
        return `<div class="addon-hi">${escapeHtml(trimmed)}</div>`;
      }
      return `<div class="ln">${escapeHtml(line)}</div>`;
    }).join('');
  };

  const imgGrid = imageDataUrls.length > 0
    ? `<div class="img-grid count-${Math.min(imageDataUrls.length, 3)}">${imageDataUrls
        .map((src) => `<div class="photo"><img src="${src}" /></div>`)
        .join('')}</div>`
    : '';

  const bodyHtml = sections.map((sec, idx) => {
    const emoji = NUM_EMOJIS[idx] || `${idx + 1}️⃣`;
    const cleanSec = sec.text.replace(/^[1-9🔟]️⃣\s*/, '').trim();
    const lines = cleanSec.split('\n');
    const firstLine = (lines[0] || '').trim();
    const sectionImgHtml = idx === imgSectionIdx ? imgGrid : '';

    let headerTitle = '';
    let bodyText = cleanSec;

    if (sec.type === 'flower') {
      const isFlowerTitleLine = /^(?:💐|精緻包裝|透包|透明包裝|線條包裝|永生|乾燥|鮮花|花束|盆花|花禮|花盒)/.test(firstLine)
        && !/色系|預算|襯紙|提袋/.test(firstLine);
      if (isFlowerTitleLine) {
        headerTitle = firstLine;
        bodyText = lines.slice(1).join('\n').trim();
      } else {
        headerTitle = '💐精緻包裝花束';
      }
    } else {
      const isCakeTitleLine = /^(?:🎂|客製化蛋糕|蛋糕款)/.test(firstLine);
      if (isCakeTitleLine) {
        headerTitle = firstLine;
        bodyText = lines.slice(1).join('\n').trim();
      } else {
        headerTitle = '🎂客製化蛋糕';
      }
    }

    return `
      <div class="section">
        <div class="sec-head">${emoji} ${escapeHtml(headerTitle)}</div>
        ${sectionImgHtml}
        ${bodyText ? `<div class="sec-body">${renderLines(bodyText)}</div>` : ''}
      </div>
    `;
  }).join('');

  return `<!DOCTYPE html>
<html lang="zh-TW">
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 580px;
    background: #FFFFFF;
    color: #1E293B;
    font-family: "Noto Sans CJK TC", "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif;
    font-size: 18px;
    font-weight: 400;
    line-height: 1.65;
    padding: 36px;
  }
  .section { margin-bottom: 26px; }
  .section:last-child { margin-bottom: 0; }
  .sec-head { font-size: 20px; font-weight: 400; color: #0F172A; margin-bottom: 12px; }
  .img-grid { display: flex; flex-wrap: wrap; gap: 12px; margin: 6px 0 18px 0; }
  .photo {
    width: 240px; height: 240px;
    border-radius: 12px; overflow: hidden;
    border: 1px solid #E2E8F0; background: #F8FAFC;
  }
  .img-grid.count-2 .photo { width: 248px; height: 248px; }
  .img-grid.count-3 .photo { width: 161px; height: 161px; }
  .photo img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .ln { word-break: break-word; }
  .sp { height: 12px; }
  .addon-hi {
    display: inline-block;
    background: #F3E8FF;
    color: #7E22CE;
    font-weight: 500;
    padding: 4px 12px;
    border-radius: 6px;
    margin: 6px 0;
  }
</style>
</head>
<body>${bodyHtml}</body>
</html>`;
}

export function renderMobileEditPage(draft, workerOrigin) {
  const imgs = (draft.imageKeys || []).map((k) => `
    <label class="img-item">
      <input type="checkbox" name="keepImg" value="${escapeHtml(k)}" checked />
      <img src="${workerOrigin}/media/${encodeURIComponent(k)}" />
    </label>
  `).join('');
  const placement = draft.imagePlacement || 'cake';

  return `<!DOCTYPE html>
<html lang="zh-TW">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>梧藝 WUYI — 確認收款與微調出單</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", sans-serif; background: #FFF8F6; color: #1E293B; margin: 0; padding: 16px; }
  .wrap { max-width: 560px; margin: 0 auto; background: #fff; border: 1px solid #FECDD3; border-radius: 16px; padding: 18px; box-shadow: 0 8px 24px rgba(15,23,42,.06); }
  .topbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
  h1 { font-size: 18px; margin: 0; color: #9F1239; }
  a.back { font-size: 13px; color: #64748B; text-decoration: none; }
  label.fld { display: block; font-size: 12px; font-weight: 700; color: #64748B; margin: 10px 0 4px; }
  textarea, input[type="text"], input[type="number"], select { width: 100%; box-sizing: border-box; border: 1px solid #CBD5E1; border-radius: 10px; padding: 10px; font-size: 14px; font-family: inherit; background: #fff; }
  .imgs { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 6px; }
  .img-item { position: relative; display: block; width: 92px; height: 92px; border-radius: 10px; overflow: hidden; border: 2px solid #F43F5E; }
  .img-item input { position: absolute; top: 4px; left: 4px; width: 18px; height: 18px; }
  .img-item img { width: 100%; height: 100%; object-fit: cover; }
  .btn { width: 100%; margin-top: 16px; padding: 13px; border: none; border-radius: 12px; background: #059669; color: #fff; font-size: 15px; font-weight: 700; cursor: pointer; }
  .btn:disabled { opacity: 0.6; }
  #msg { margin-top: 12px; font-size: 13px; font-weight: 600; }
</style>
</head>
<body>
  <div class="wrap">
    <div class="topbar">
      <h1>🍰 梧藝確認收款・微調出單</h1>
      <a class="back" href="/admin">📋 待收款看板</a>
    </div>
    <div style="font-size:12px;color:#64748B;margin-bottom:8px;">狀態：${draft.status === 'sent' ? '✅ 已出單' : (draft.status === 'cancelled' ? '🗑 已棄單' : '⏳ 待收款')}</div>
    <label class="fld">💐 花束內容（無則留空）</label>
    <textarea id="flowerText" rows="4">${escapeHtml(draft.flowerText === '無' ? '' : (draft.flowerText || ''))}</textarea>
    <label class="fld">🎂 蛋糕內容（無則留空）</label>
    <textarea id="cakeText" rows="7">${escapeHtml(draft.cakeText === '無' ? '' : (draft.cakeText || ''))}</textarea>
    <label class="fld">💰 實收匯款金額（僅寫入試算表與收款訊息，不會印在確認單圖片上）</label>
    <input id="totalPrice" type="number" value="${Number(draft.totalPrice) || 0}" />
    <label class="fld">📍 合併單參考圖擺放位置</label>
    <select id="imagePlacement">
      <option value="cake" ${placement === 'cake' ? 'selected' : ''}>放在 2️⃣ 蛋糕下面（預設）</option>
      <option value="flower" ${placement === 'flower' ? 'selected' : ''}>放在 1️⃣ 花束下面</option>
    </select>
    <label class="fld">🖼️ 確認單附圖（勾選要印上小卡的圖片）</label>
    <div class="imgs">${imgs || '<span style="font-size:12px;color:#94A3B8;">目前無附圖，可由下方補上傳</span>'}</div>
    <label class="fld">➕ 補上傳圖片（選填）</label>
    <input id="extraFiles" type="file" accept="image/*" multiple />
    <button id="btnSend" class="btn">✅ 已收款・自動發送確認單給客人</button>
    <div id="msg"></div>
  </div>
  <script>
    const btn = document.getElementById('btnSend');
    const msg = document.getElementById('msg');
    btn.onclick = async () => {
      btn.disabled = true;
      msg.style.color = '#334155';
      msg.textContent = '⏳ 正在合成確認小卡並發送給客人、同步 Google Drive 與試算表...';
      try {
        const keepImages = Array.from(document.querySelectorAll('input[name="keepImg"]:checked')).map(el => el.value);
        const extraDataUrls = [];
        const files = Array.from(document.getElementById('extraFiles').files || []);
        for (const f of files) {
          const dataUrl = await new Promise((r) => {
            const fr = new FileReader();
            fr.onload = () => r(fr.result);
            fr.readAsDataURL(f);
          });
          if (dataUrl) extraDataUrls.push(dataUrl);
        }
        const res = await fetch('/api/draft/${encodeURIComponent(draft.id)}/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            flowerText: document.getElementById('flowerText').value.trim(),
            cakeText: document.getElementById('cakeText').value.trim(),
            totalPrice: Number(document.getElementById('totalPrice').value) || 0,
            imagePlacement: document.getElementById('imagePlacement').value,
            keepImages,
            extraDataUrls
          })
        });
        const data = await res.json();
        if (data.success) {
          msg.style.color = '#059669';
          msg.textContent = '✅ 已成功發送確認小卡＋收款訊息給客人，並完成 Google Drive 與試算表歸檔！';
        } else {
          msg.style.color = '#DC2626';
          msg.textContent = '❌ 失敗：' + (data.error || '未知錯誤');
          btn.disabled = false;
        }
      } catch (err) {
        msg.style.color = '#DC2626';
        msg.textContent = '❌ 連線失敗：' + err.message;
        btn.disabled = false;
      }
    };
  </script>
</body>
</html>`;
}

export function renderAdminDashboardPage() {
  return `<!DOCTYPE html>
<html lang="zh-TW">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>梧藝 WUYI — 待收款出單看板</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", sans-serif; background: #FFF8F6; color: #1E293B; margin: 0; padding: 14px; }
  .wrap { max-width: 680px; margin: 0 auto; }
  .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
  h1 { font-size: 19px; margin: 0; color: #9F1239; }
  .pin-box { background: #fff; border: 1px solid #FECDD3; border-radius: 16px; padding: 24px; text-align: center; margin-top: 40px; }
  .pin-box input { width: 180px; font-size: 20px; text-align: center; padding: 10px; border: 1px solid #CBD5E1; border-radius: 10px; letter-spacing: 4px; }
  .pin-box button { display: block; width: 180px; margin: 12px auto 0; padding: 11px; border: none; border-radius: 10px; background: #9F1239; color: #fff; font-size: 15px; font-weight: 700; cursor: pointer; }
  .controls { display: flex; gap: 8px; margin-bottom: 10px; flex-wrap: wrap; }
  .search { flex: 1; min-width: 180px; padding: 10px 12px; border: 1px solid #CBD5E1; border-radius: 10px; font-size: 14px; }
  .tabs { display: flex; gap: 6px; margin-bottom: 12px; }
  .tab { flex: 1; padding: 8px; border: 1px solid #E2E8F0; border-radius: 10px; background: #fff; font-size: 13px; font-weight: 700; color: #64748B; cursor: pointer; }
  .tab.active { background: #1E293B; color: #fff; border-color: #1E293B; }
  .card { background: #fff; border: 1px solid #E2E8F0; border-radius: 14px; padding: 14px; margin-bottom: 12px; box-shadow: 0 4px 12px rgba(15,23,42,.04); }
  .card.paid-alert { border-color: #F59E0B; border-width: 2px; }
  .card-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
  .card-title { font-size: 15px; font-weight: 700; color: #0F172A; }
  .badge { font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 99px; white-space: nowrap; }
  .b-pending { background: #FEF3C7; color: #92400E; }
  .b-paid { background: #FEE2E2; color: #B91C1C; }
  .b-sent { background: #D1FAE5; color: #065F46; }
  .b-cancelled { background: #F1F5F9; color: #64748B; }
  .meta { font-size: 12px; color: #475569; margin: 6px 0; line-height: 1.5; }
  .snippet { font-size: 12px; color: #334155; background: #F8FAFC; padding: 8px 10px; border-radius: 8px; white-space: pre-wrap; max-height: 92px; overflow: hidden; margin-bottom: 10px; }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .btn { flex: 1; min-width: 110px; padding: 9px 10px; border: none; border-radius: 9px; font-size: 13px; font-weight: 700; cursor: pointer; text-align: center; text-decoration: none; }
  .btn-ok { background: #059669; color: #fff; }
  .btn-edit { background: #E2E8F0; color: #1E293B; }
  .btn-del { background: #FEE2E2; color: #B91C1C; flex: 0 0 auto; min-width: 72px; }
  .btn:disabled { opacity: 0.5; }
  .empty { text-align: center; color: #94A3B8; padding: 40px 12px; font-size: 14px; }
</style>
</head>
<body>
  <div class="wrap">
    <div id="loginView" class="pin-box" style="display:none;">
      <h1 style="margin-bottom:8px;">🔐 梧藝待收款出單看板</h1>
      <div style="font-size:13px;color:#64748B;margin-bottom:14px;">輸入管理密碼（預設 8888，可於 LINE 輸入 /設定密碼 修改）</div>
      <input id="pinInput" type="password" inputmode="numeric" placeholder="輸入密碼" />
      <button id="btnLogin">進入看板</button>
      <div id="loginErr" style="color:#DC2626;font-size:13px;margin-top:10px;"></div>
    </div>

    <div id="appView" style="display:none;">
      <div class="header">
        <h1>🍰 梧藝待收款出單看板</h1>
        <button id="btnRefresh" class="btn-edit" style="border:none;padding:6px 12px;border-radius:8px;font-size:12px;font-weight:700;cursor:pointer;">↻ 重新整理</button>
      </div>
      <div class="controls">
        <input id="searchBox" class="search" type="search" placeholder="🔍 搜尋姓名、LINE、日期(0103)、電話..." />
      </div>
      <div class="tabs">
        <button class="tab active" data-status="pending">⏳ 待收款 (<span id="cntPending">0</span>)</button>
        <button class="tab" data-status="sent">✅ 已出單 (<span id="cntSent">0</span>)</button>
        <button class="tab" data-status="cancelled">🗑 已棄單 (<span id="cntCancelled">0</span>)</button>
      </div>
      <div id="list"></div>
    </div>
  </div>

  <script>
    let PIN = localStorage.getItem('wuyi_admin_pin') || '';
    let ALL_DRAFTS = [];
    let ACTIVE_TAB = 'pending';

    function esc(s) {
      return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    }

    async function loadDrafts() {
      const res = await fetch('/api/admin/drafts', { headers: { 'X-Admin-Pin': PIN } });
      if (res.status === 401) {
        localStorage.removeItem('wuyi_admin_pin');
        document.getElementById('appView').style.display = 'none';
        document.getElementById('loginView').style.display = 'block';
        document.getElementById('loginErr').textContent = '密碼錯誤，請重新輸入';
        return;
      }
      const data = await res.json();
      ALL_DRAFTS = data.drafts || [];
      document.getElementById('loginView').style.display = 'none';
      document.getElementById('appView').style.display = 'block';
      renderList();
    }

    function renderList() {
      const q = (document.getElementById('searchBox').value || '').trim().toLowerCase();
      document.getElementById('cntPending').textContent = ALL_DRAFTS.filter(d => d.status === 'pending').length;
      document.getElementById('cntSent').textContent = ALL_DRAFTS.filter(d => d.status === 'sent').length;
      document.getElementById('cntCancelled').textContent = ALL_DRAFTS.filter(d => d.status === 'cancelled').length;

      const filtered = ALL_DRAFTS.filter(d => {
        if (d.status !== ACTIVE_TAB) return false;
        if (!q) return true;
        const hay = [d.dateTag, d.pickupDate, d.pickupTime, d.customerName, d.lineName, d.phone, d.snippet].join(' ').toLowerCase();
        return hay.includes(q);
      });

      const el = document.getElementById('list');
      if (!filtered.length) {
        el.innerHTML = '<div class="empty">目前沒有符合條件的訂單 ✨</div>';
        return;
      }

      el.innerHTML = filtered.map(d => {
        const badge = d.status === 'sent'
          ? '<span class="badge b-sent">✅ 已出單</span>'
          : (d.status === 'cancelled'
            ? '<span class="badge b-cancelled">🗑 已棄單</span>'
            : (d.paymentReported
              ? '<span class="badge b-paid">💸 已回報匯款</span>'
              : '<span class="badge b-pending">⏳ 待收款</span>'));
        const priceStr = d.totalPrice > 0 ? '$' + Number(d.totalPrice).toLocaleString() : '$0 (未填)';
        return '<div class="card ' + (d.paymentReported && d.status === 'pending' ? 'paid-alert' : '') + '">'
          + '<div class="card-top">'
          + '<div class="card-title">' + esc(d.dateTag || d.pickupDate || '未指定日期') + ' ' + esc(d.pickupTime || '') + '｜' + esc(d.lineName || d.customerName || '顧客') + '</div>'
          + badge
          + '</div>'
          + '<div class="meta">💰 金額：<b>' + esc(priceStr) + '</b>　🖼️ 附圖：' + (d.imgCount || 0) + ' 張　👤 ' + esc(d.customerName || '') + '　📞 ' + esc(d.phone || '未填') + '</div>'
          + '<div class="snippet">' + esc(d.snippet || '') + '</div>'
          + '<div class="actions">'
          + (d.status === 'pending'
            ? '<button class="btn btn-ok" onclick="quickSend(\\'' + esc(d.id) + '\\', this)">✅ 已收款出單</button>'
            : '')
          + '<a class="btn btn-edit" href="/edit/' + encodeURIComponent(d.id) + '">✏️ 微調 / 補圖</a>'
          + (d.status === 'pending'
            ? '<button class="btn btn-del" onclick="cancelDraft(\\'' + esc(d.id) + '\\', this)">棄單</button>'
            : '')
          + '</div></div>';
      }).join('');
    }

    async function quickSend(id, btn) {
      if (!confirm('確認已收到款項，要立刻合成確認單並推播給客人嗎？')) return;
      btn.disabled = true;
      btn.textContent = '⏳ 出單中...';
      try {
        const res = await fetch('/api/admin/draft/' + encodeURIComponent(id) + '/send', {
          method: 'POST',
          headers: { 'X-Admin-Pin': PIN }
        });
        const data = await res.json();
        if (data.success) {
          alert('✅ 出單完成！已推播確認單與收款訊息給客人，並同步至 Google Drive 與試算表。');
          await loadDrafts();
        } else {
          alert('❌ 失敗：' + (data.error || '未知錯誤'));
          btn.disabled = false;
          btn.textContent = '✅ 已收款出單';
        }
      } catch (e) {
        alert('❌ 連線失敗：' + e.message);
        btn.disabled = false;
        btn.textContent = '✅ 已收款出單';
      }
    }

    async function cancelDraft(id, btn) {
      if (!confirm('確定要將此筆標記為「棄單」嗎？')) return;
      btn.disabled = true;
      await fetch('/api/admin/draft/' + encodeURIComponent(id) + '/cancel', {
        method: 'POST',
        headers: { 'X-Admin-Pin': PIN }
      });
      await loadDrafts();
    }

    document.getElementById('btnLogin').onclick = () => {
      PIN = document.getElementById('pinInput').value.trim();
      if (!PIN) return;
      localStorage.setItem('wuyi_admin_pin', PIN);
      document.getElementById('loginErr').textContent = '';
      loadDrafts();
    };
    document.getElementById('btnRefresh').onclick = loadDrafts;
    document.getElementById('searchBox').oninput = renderList;
    document.querySelectorAll('.tab').forEach(t => {
      t.onclick = () => {
        document.querySelectorAll('.tab').forEach(x => x.classList.remove('active'));
        t.classList.add('active');
        ACTIVE_TAB = t.dataset.status;
        renderList();
      };
    });

    if (PIN) {
      loadDrafts();
    } else {
      document.getElementById('loginView').style.display = 'block';
    }
  </script>
</body>
</html>`;
}
