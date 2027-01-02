/**
 * Generates clean HTML for:
 * 1. Headless Chromium (Cloudflare Browser Rendering) to screenshot into WUYI Confirmation Card PNG
 * 2. Mobile-friendly edit / photo-pick page (/edit/:draftId)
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
    const firstImgHtml = idx === 0 ? imgGrid : '';
    return `
      <div class="section">
        <div class="sec-head">${emoji} ${sec.type === 'flower' ? '' : (cleanSec.startsWith('【') || cleanSec.startsWith('🎂') ? '' : '🎂客製化蛋糕')}</div>
        ${firstImgHtml}
        <div class="sec-body">${renderLines(cleanSec)}</div>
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
    line-height: 1.65;
    padding: 36px;
  }
  .section { margin-bottom: 24px; }
  .section:last-child { margin-bottom: 0; }
  .sec-head { font-size: 20px; font-weight: 700; color: #0F172A; margin-bottom: 10px; }
  .img-grid { display: flex; flex-wrap: wrap; gap: 12px; margin: 12px 0 16px 0; }
  .photo {
    width: 220px; height: 220px;
    border-radius: 10px; overflow: hidden;
    border: 1px solid #E2E8F0; background: #F8FAFC;
  }
  .img-grid.count-2 .photo { width: 190px; height: 190px; }
  .img-grid.count-3 .photo { width: 156px; height: 156px; }
  .photo img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .ln { word-break: break-word; }
  .sp { height: 12px; }
  .addon-hi {
    display: inline-block;
    background: #F5D0FE;
    color: #701A75;
    font-weight: 700;
    padding: 2px 10px;
    border-radius: 6px;
    margin: 4px 0;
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

  return `<!DOCTYPE html>
<html lang="zh-TW">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>梧藝 WUYI — 確認收款與微調出單</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", sans-serif; background: #FFF8F6; color: #1E293B; margin: 0; padding: 16px; }
  .wrap { max-width: 560px; margin: 0 auto; background: #fff; border: 1px solid #FECDD3; border-radius: 16px; padding: 18px; box-shadow: 0 8px 24px rgba(15,23,42,.06); }
  h1 { font-size: 18px; margin: 0 0 12px 0; color: #9F1239; }
  label.fld { display: block; font-size: 12px; font-weight: 700; color: #64748B; margin: 10px 0 4px; }
  textarea, input[type="text"], input[type="number"] { width: 100%; box-sizing: border-box; border: 1px solid #CBD5E1; border-radius: 10px; padding: 10px; font-size: 14px; font-family: inherit; }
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
    <h1>🍰 梧藝確認收款・微調出單</h1>
    <div style="font-size:12px;color:#64748B;margin-bottom:8px;">狀態：${draft.status === 'sent' ? '✅ 已出單' : '⏳ 待收款'}</div>
    <label class="fld">💐 花束內容（無則留空）</label>
    <textarea id="flowerText" rows="4">${escapeHtml(draft.flowerText === '無' ? '' : (draft.flowerText || ''))}</textarea>
    <label class="fld">🎂 蛋糕內容（無則留空）</label>
    <textarea id="cakeText" rows="6">${escapeHtml(draft.cakeText === '無' ? '' : (draft.cakeText || ''))}</textarea>
    <label class="fld">💰 訂單總額</label>
    <input id="totalPrice" type="number" value="${Number(draft.totalPrice) || 0}" />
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
            keepImages,
            extraDataUrls
          })
        });
        const data = await res.json();
        if (data.success) {
          msg.style.color = '#059669';
          msg.textContent = '✅ 已成功發送確認小卡給客人，並完成 Google Drive 與試算表歸檔！';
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
