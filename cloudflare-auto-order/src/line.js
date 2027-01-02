/**
 * LINE Messaging API helpers for Cloudflare Workers (Web Crypto HMAC-SHA256)
 */

export async function verifyLineSignature(rawBody, signature, channelSecret) {
  if (!rawBody || !signature || !channelSecret) return false;
  try {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      enc.encode(channelSecret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const sigBytes = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0));
    return await crypto.subtle.verify('HMAC', key, sigBytes, enc.encode(rawBody));
  } catch {
    return false;
  }
}

export async function fetchLineImage(messageId, accessToken) {
  const res = await fetch(`https://api-data.line.me/v2/bot/message/${encodeURIComponent(messageId)}/content`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!res.ok) {
    throw new Error(`LINE image download failed: HTTP ${res.status}`);
  }
  const contentType = res.headers.get('content-type') || 'image/jpeg';
  const buf = await res.arrayBuffer();
  return { bytes: new Uint8Array(buf), contentType };
}

export async function replyLineMessage(replyToken, messages, accessToken) {
  const res = await fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`
    },
    body: JSON.stringify({ replyToken, messages })
  });
  if (!res.ok) {
    const errTxt = await res.text();
    throw new Error(`LINE reply failed (${res.status}): ${errTxt}`);
  }
  return res.json();
}

export async function pushLineMessage(to, messages, accessToken) {
  const res = await fetch('https://api.line.me/v2/bot/message/push', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`
    },
    body: JSON.stringify({ to, messages })
  });
  if (!res.ok) {
    const errTxt = await res.text();
    throw new Error(`LINE push failed (${res.status}): ${errTxt}`);
  }
  return res.json();
}

export function buildCustomerConfirmText(draft) {
  const parsed = (draft && draft.parsed) || {};
  const pickup = parsed.pickup || {};
  const datePart = (pickup.date || pickup.dateTag || '').trim();
  const timePart = (pickup.time || '').trim();
  const pickupDateTime = [datePart, timePart].filter(Boolean).join(' ');
  const totalNum = Number(draft && draft.totalPrice) || 0;
  const priceText = totalNum > 0 ? totalNum.toLocaleString() : '';

  return `收到囉～謝謝您 🫶🏻

麻煩先幫我們確認以下資訊是否正確喔～

❶取貨日期：${pickupDateTime}
❷匯款金額收到：$${priceText}


⚠️ 關於取貨日期與時間異動：
▪️ 取貨前 7 天內，恕無法更改日期及時間。
▪️ 若需更改，請於取貨前 7 天以上提前詢問，
    我們會再確認是否能協助調整。

──────────
以上是您取貨出示的『預約取貨確認單』，建議先截圖保存喔！
麻煩確認後回覆我們以上訂單『正確』或是『不正確 需修改』，謝謝您～

⭐️ 當天完成後「無法重做」或是「修改樣式」喔！
⭐️ 若有「特殊要求」或「客製細節」，請務必確認已明確標註在訂單上。`;
}

export function buildAdminConfirmFlex(draft, workerOrigin, headerPrefix = '📩 待收款訂單') {
  const parsed = draft.parsed || {};
  const pickup = parsed.pickup || {};
  const customer = parsed.customer || {};
  const typeLabel = parsed.orderType === 'combined'
    ? '🎁 花束＋蛋糕'
    : (parsed.orderType === 'flower' ? '💐 花藝訂單' : '🎂 客製蛋糕');
  const displayName = customer.lineName || customer.name || '顧客';
  const dateStr = pickup.dateTag || pickup.date || '未指定日期';
  const timeStr = pickup.time || '未指定時間';
  const totalStr = draft.totalPrice > 0 ? `$${Number(draft.totalPrice).toLocaleString()}` : '$0 (請確認)';
  const imgCount = Array.isArray(draft.imageKeys) ? draft.imageKeys.length : 0;

  return {
    type: 'flex',
    altText: `${headerPrefix}：${dateStr} ${timeStr} ${displayName} (${totalStr})`,
    contents: {
      type: 'bubble',
      size: 'kilo',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: headerPrefix.includes('匯款') ? '#9F1239' : '#1E293B',
        contents: [
          {
            type: 'text',
            text: `${headerPrefix}｜${typeLabel}`,
            color: '#FFFFFF',
            weight: 'bold',
            size: 'sm'
          }
        ]
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        contents: [
          {
            type: 'text',
            text: `${dateStr} ${timeStr}｜${displayName}`,
            weight: 'bold',
            size: 'md',
            wrap: true
          },
          {
            type: 'text',
            text: `💰 金額：${totalStr}　🖼️ 附圖：${imgCount} 張`,
            size: 'sm',
            color: '#B45309',
            weight: 'bold'
          },
          {
            type: 'text',
            text: `👤 ${customer.name || displayName}　📞 ${customer.phone || '未填'}`,
            size: 'xs',
            color: '#475569',
            wrap: true
          },
          {
            type: 'separator',
            margin: 'sm'
          },
          {
            type: 'text',
            text: (draft.cleanText || '').slice(0, 180) + ((draft.cleanText || '').length > 180 ? '...' : ''),
            size: 'xs',
            color: '#334155',
            wrap: true
          }
        ]
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        contents: [
          {
            type: 'button',
            style: 'primary',
            color: '#059669',
            height: 'sm',
            action: {
              type: 'postback',
              label: '✅ 已收款・自動送出確認單',
              data: `action=confirm_send&draftId=${encodeURIComponent(draft.id)}`,
              displayText: `確認收款並出單：${dateStr} ${displayName}`
            }
          },
          {
            type: 'button',
            style: 'secondary',
            height: 'sm',
            action: {
              type: 'uri',
              label: '✏️ 手機微調 / 補換圖片',
              uri: `${workerOrigin}/edit/${encodeURIComponent(draft.id)}`
            }
          }
        ]
      }
    }
  };
}

export function buildPendingListFlex(pendingSummaries, workerOrigin) {
  const items = (pendingSummaries || []).slice(0, 8);
  const bodyContents = items.length === 0
    ? [{ type: 'text', text: '目前沒有待收款訂單 ✨', size: 'sm', color: '#64748B' }]
    : items.map((d) => {
      const label = `${d.paymentReported ? '💸' : '⏳'} ${d.dateTag || d.pickupDate || '未定'} ${d.lineName || d.customerName || '顧客'} ($${Number(d.totalPrice || 0).toLocaleString()})`;
      return {
        type: 'button',
        style: 'secondary',
        height: 'sm',
        margin: 'xs',
        action: {
          type: 'postback',
          label: label.slice(0, 40),
          data: `action=show_draft&draftId=${encodeURIComponent(d.id)}`
        }
      };
    });

  return {
    type: 'flex',
    altText: `📋 目前共有 ${(pendingSummaries || []).length} 筆待收款訂單`,
    contents: {
      type: 'bubble',
      size: 'kilo',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#1E293B',
        contents: [
          {
            type: 'text',
            text: `📋 待收款清單（共 ${(pendingSummaries || []).length} 筆）`,
            color: '#FFFFFF',
            weight: 'bold',
            size: 'sm'
          }
        ]
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'xs',
        contents: [
          {
            type: 'text',
            text: '點下方任一筆即可叫出確認單；也可輸入「/找 姓名」搜尋',
            size: 'xs',
            color: '#64748B',
            wrap: true,
            margin: 'none'
          },
          ...bodyContents
        ]
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        contents: [
          {
            type: 'button',
            style: 'primary',
            color: '#9F1239',
            height: 'sm',
            action: {
              type: 'uri',
              label: '📱 開啟完整待收款看板',
              uri: `${workerOrigin}/admin`
            }
          }
        ]
      }
    }
  };
}
