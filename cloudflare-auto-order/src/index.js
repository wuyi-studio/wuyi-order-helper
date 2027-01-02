import Extractor from './extractor.js';
import { renderCardHtml, renderMobileEditPage } from './card-html.js';
import {
  verifyLineSignature,
  fetchLineImage,
  replyLineMessage,
  pushLineMessage,
  buildAdminConfirmFlex,
  CUSTOMER_CONFIRM_TEXT
} from './line.js';
import { syncOrderToGoogle } from './gas.js';

const USER_IMG_TTL = 60 * 30; // 30 minutes
const DRAFT_TTL = 60 * 60 * 24 * 7; // 7 days
const MEDIA_TTL = 60 * 60 * 24 * 14; // 14 days

function uint8ToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function getAdminTargets(env) {
  const targets = new Set();
  if (env.ADMIN_GROUP_ID) targets.add(env.ADMIN_GROUP_ID);
  const rawList = await env.ORDER_KV.get('config:admin_targets');
  if (rawList) {
    try {
      const parsed = JSON.parse(rawList);
      if (Array.isArray(parsed)) {
        for (const id of parsed) {
          if (typeof id === 'string' && id) targets.add(id);
        }
      }
    } catch {}
  }
  const legacyGroup = await env.ORDER_KV.get('config:admin_group_id');
  if (legacyGroup) targets.add(legacyGroup);
  return Array.from(targets);
}

async function addAdminTarget(env, targetId) {
  const list = await getAdminTargets(env);
  if (!list.includes(targetId)) list.push(targetId);
  await env.ORDER_KV.put('config:admin_targets', JSON.stringify(list));
  return list;
}

async function removeAdminTarget(env, targetId) {
  const list = (await getAdminTargets(env)).filter((id) => id !== targetId);
  await env.ORDER_KV.put('config:admin_targets', JSON.stringify(list));
  const legacyGroup = await env.ORDER_KV.get('config:admin_group_id');
  if (legacyGroup === targetId) {
    await env.ORDER_KV.delete('config:admin_group_id');
  }
  return list;
}

async function loadImageDataUrl(env, mediaKey) {
  const { value, metadata } = await env.ORDER_KV.getWithMetadata(`media:${mediaKey}`, { type: 'arrayBuffer' });
  if (!value) return null;
  const mime = (metadata && metadata.contentType) || 'image/jpeg';
  return `data:${mime};base64,${uint8ToBase64(new Uint8Array(value))}`;
}

async function renderCardPngWithBrowser(env, html) {
  const res = await env.BROWSER.quickAction('screenshot', {
    html,
    viewport: { width: 580, height: 800, deviceScaleFactor: 2 },
    screenshotOptions: { type: 'png', fullPage: true },
    setJavaScriptEnabled: false
  });
  if (!res.ok) {
    const errTxt = await res.text().catch(() => '');
    throw new Error(`Browser Run screenshot failed (${res.status}): ${errTxt.slice(0, 200)}`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

export async function finalizeAndSendOrder(env, draft, workerOrigin, options = {}) {
  if (draft.status === 'sent' && !options.force) {
    return { alreadySent: true };
  }

  // Load selected reference images as Data URLs for HTML rendering
  const imageDataUrls = [];
  const keys = Array.isArray(draft.imageKeys) ? draft.imageKeys : [];
  for (const k of keys) {
    const du = await loadImageDataUrl(env, k);
    if (du) imageDataUrls.push(du);
  }
  if (Array.isArray(options.extraDataUrls)) {
    for (const du of options.extraDataUrls) {
      if (typeof du === 'string' && du.startsWith('data:image/')) {
        imageDataUrls.push(du);
      }
    }
  }

  // 1. Render confirmation card PNG using Cloudflare Browser Rendering
  const cardHtml = renderCardHtml(draft, imageDataUrls);
  const pngBytes = await renderCardPngWithBrowser(env, cardHtml);
  const cardMediaKey = `card_${draft.id}.png`;
  await env.ORDER_KV.put(`media:${cardMediaKey}`, pngBytes, {
    expirationTtl: MEDIA_TTL,
    metadata: { contentType: 'image/png' }
  });

  const publicCardUrl = `${workerOrigin}/media/${encodeURIComponent(cardMediaKey)}`;
  const cardBase64DataUrl = `data:image/png;base64,${uint8ToBase64(pngBytes)}`;

  // 2. Push confirmation card image + confirmation notice to customer via LINE Messaging API
  if (draft.userId && env.LINE_CHANNEL_ACCESS_TOKEN) {
    await pushLineMessage(
      draft.userId,
      [
        {
          type: 'image',
          originalContentUrl: publicCardUrl,
          previewImageUrl: publicCardUrl
        },
        {
          type: 'text',
          text: CUSTOMER_CONFIRM_TEXT
        }
      ],
      env.LINE_CHANNEL_ACCESS_TOKEN
    );
  }

  // 3. Sync to Google Sheets & Google Drive via existing Code.gs
  const googleRes = await syncOrderToGoogle(env, draft, cardBase64DataUrl);

  // 4. Mark draft as sent (idempotency lock)
  draft.status = 'sent';
  draft.sentAt = new Date().toISOString();
  draft.cardMediaKey = cardMediaKey;
  draft.filename = googleRes.filename;
  await env.ORDER_KV.put(`draft:${draft.id}`, JSON.stringify(draft), { expirationTtl: DRAFT_TTL });

  return {
    alreadySent: false,
    publicCardUrl,
    filename: googleRes.filename,
    sheetsRes: googleRes.sheetsRes,
    driveRes: googleRes.driveRes
  };
}

async function handleLineEvent(event, env, workerOrigin) {
  const token = env.LINE_CHANNEL_ACCESS_TOKEN;
  const source = event.source || {};

  // A. Admin group binding command: type "/綁定管理群組" or "/解除管理群組" inside the boss/staff LINE group
  if (
    event.type === 'message' &&
    event.message &&
    event.message.type === 'text' &&
    source.type === 'group' &&
    source.groupId
  ) {
    const cmd = (event.message.text || '').trim();
    if (cmd === '/綁定管理群組' || cmd === '/群組ID') {
      const targets = await addAdminTarget(env, source.groupId);
      if (token && event.replyToken) {
        await replyLineMessage(
          event.replyToken,
          [{ type: 'text', text: `✅ 已綁定此群組為梧藝「待收款出單通知群組」！\n目前通知對象數：${targets.length}\nGroup ID: ${source.groupId}` }],
          token
        );
      }
      return;
    }
    if (cmd === '/解除管理群組') {
      const targets = await removeAdminTarget(env, source.groupId);
      if (token && event.replyToken) {
        await replyLineMessage(
          event.replyToken,
          [{ type: 'text', text: `✅ 已解除此群組的出單通知綁定。\n目前通知對象數：${targets.length}` }],
          token
        );
      }
      return;
    }
    // Ignore normal chat inside group
    return;
  }

  // B. Admin clicks "✅ 已收款・自動送出確認單" Postback button
  if (event.type === 'postback' && event.postback && event.postback.data) {
    const params = new URLSearchParams(event.postback.data);
    if (params.get('action') === 'confirm_send') {
      const draftId = params.get('draftId');
      const rawDraft = draftId ? await env.ORDER_KV.get(`draft:${draftId}`) : null;
      if (!rawDraft) {
        if (token && event.replyToken) {
          await replyLineMessage(event.replyToken, [{ type: 'text', text: '⚠️ 找不到此筆草稿單（可能已過期）。' }], token);
        }
        return;
      }
      const draft = JSON.parse(rawDraft);
      if (draft.status === 'sent') {
        if (token && event.replyToken) {
          await replyLineMessage(event.replyToken, [{ type: 'text', text: `⚠️ 這筆訂單（${draft.filename || draft.id}）已經出過單囉，不會重複發送！` }], token);
        }
        return;
      }

      try {
        const result = await finalizeAndSendOrder(env, draft, workerOrigin);
        const name = (draft.parsed && draft.parsed.customer && (draft.parsed.customer.lineName || draft.parsed.customer.name)) || '顧客';
        if (token && event.replyToken) {
          await replyLineMessage(
            event.replyToken,
            [{ type: 'text', text: `✅ 已自動出單完成！\n• 顧客：${name}\n• 檔名：${result.filename}\n• 已推播確認小卡給客人，並同步至 Google Drive 與試算表！` }],
            token
          );
        }
      } catch (err) {
        console.error(JSON.stringify({ event: 'confirm_send_error', draftId, error: err.message }));
        if (token && event.replyToken) {
          await replyLineMessage(
            event.replyToken,
            [{ type: 'text', text: `❌ 自動出單失敗：${err.message}\n可點「✏️ 手機微調 / 補換圖片」重試。` }],
            token
          );
        }
      }
    }
    return;
  }

  // Only process 1-on-1 customer chat messages below
  if (source.type !== 'user' || !source.userId || event.type !== 'message') return;
  const userId = source.userId;

  // C. Customer sends reference image -> cache for 30 minutes
  if (event.message.type === 'image' && token) {
    try {
      const { bytes, contentType } = await fetchLineImage(event.message.id, token);
      const mediaKey = `ref_${event.message.id}`;
      await env.ORDER_KV.put(`media:${mediaKey}`, bytes, {
        expirationTtl: MEDIA_TTL,
        metadata: { contentType }
      });

      const existingRaw = await env.ORDER_KV.get(`user_imgs:${userId}`);
      const list = existingRaw ? JSON.parse(existingRaw) : [];
      list.push(mediaKey);
      const trimmed = list.slice(-4);
      await env.ORDER_KV.put(`user_imgs:${userId}`, JSON.stringify(trimmed), { expirationTtl: USER_IMG_TTL });
    } catch (err) {
      console.error(JSON.stringify({ event: 'image_cache_error', userId, error: err.message }));
    }
    return;
  }

  // D. 1-on-1 text: admin self-binding commands OR customer order text
  if (event.message.type === 'text') {
    const rawText = (event.message.text || '').trim();

    if (rawText === '/綁定管理員') {
      const targets = await addAdminTarget(env, userId);
      if (token && event.replyToken) {
        await replyLineMessage(
          event.replyToken,
          [{
            type: 'text',
            text: `✅ 已綁定您的個人 LINE 為梧藝「待收款出單管理員」！\n之後有新訂單會直接私訊推播給您，不用加群組（「允許加入群組或多人聊天室」可以保持關閉）。\n目前通知對象數：${targets.length}\n若要取消請輸入：/解除管理員`
          }],
          token
        );
      }
      return;
    }
    if (rawText === '/解除管理員') {
      const targets = await removeAdminTarget(env, userId);
      if (token && event.replyToken) {
        await replyLineMessage(
          event.replyToken,
          [{ type: 'text', text: `✅ 已解除您的個人出單管理員通知。\n目前通知對象數：${targets.length}` }],
          token
        );
      }
      return;
    }

    if (!Extractor.hasAllOrderRequiredFields(rawText)) return;

    const cleanText = Extractor.cleanOrderTextWithoutPricing(rawText);
    const split = Extractor.splitOrderText(cleanText);
    const parsed = Extractor.parseOrderText(cleanText);
    const pricingText = Extractor.extractPricingFromOrderText(rawText);
    const pricingState = pricingText ? Extractor.parsePricingText(pricingText) : { total: 0, breakdownText: '' };

    const imgsRaw = await env.ORDER_KV.get(`user_imgs:${userId}`);
    const imageKeys = imgsRaw ? JSON.parse(imgsRaw) : [];

    const draftId = crypto.randomUUID().slice(0, 12);
    const draft = {
      id: draftId,
      userId,
      rawText,
      cleanText,
      flowerText: split.flowerText,
      cakeText: split.cakeText,
      pricingText: pricingState.breakdownText || pricingText,
      totalPrice: pricingState.total || 0,
      parsed,
      imageKeys,
      status: 'pending',
      createdAt: new Date().toISOString()
    };

    await env.ORDER_KV.put(`draft:${draftId}`, JSON.stringify(draft), { expirationTtl: DRAFT_TTL });
    // Clear staged user images once attached to this draft
    if (imageKeys.length > 0) {
      await env.ORDER_KV.delete(`user_imgs:${userId}`);
    }

    const adminTargets = await getAdminTargets(env);
    if (adminTargets.length > 0 && token) {
      const flexMsg = buildAdminConfirmFlex(draft, workerOrigin);
      const results = await Promise.allSettled(
        adminTargets.map((targetId) => pushLineMessage(targetId, [flexMsg], token))
      );
      for (let i = 0; i < results.length; i++) {
        if (results[i].status === 'rejected') {
          const errMsg = String(results[i].reason && results[i].reason.message || results[i].reason || '');
          console.error(JSON.stringify({ event: 'admin_push_error', targetId: adminTargets[i], error: errMsg }));
          // Auto-prune kicked/invalid group IDs (LINE returns 400/403 when bot left group)
          if (adminTargets[i].startsWith('C') && /\(400\)|\(403\)/.test(errMsg)) {
            await removeAdminTarget(env, adminTargets[i]);
          }
        }
      }
    }
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = url.origin;

    // 1. Health check
    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
      const adminTargets = await getAdminTargets(env);
      return Response.json({
        status: 'ok',
        service: 'wuyi-auto-order',
        configured: {
          lineSecret: Boolean(env.LINE_CHANNEL_SECRET),
          lineToken: Boolean(env.LINE_CHANNEL_ACCESS_TOKEN),
          adminTargets: adminTargets.length,
          gasWebhook: Boolean(env.GAS_WEBHOOK_URL)
        }
      });
    }

    // 2. Serve stored media images for LINE Image Message & edit page preview
    if (request.method === 'GET' && url.pathname.startsWith('/media/')) {
      const key = decodeURIComponent(url.pathname.slice('/media/'.length));
      if (!key || key.includes('..')) return new Response('Bad key', { status: 400 });
      const { value, metadata } = await env.ORDER_KV.getWithMetadata(`media:${key}`, { type: 'arrayBuffer' });
      if (!value) return new Response('Not found', { status: 404 });
      return new Response(value, {
        headers: {
          'Content-Type': (metadata && metadata.contentType) || 'image/png',
          'Cache-Control': 'public, max-age=86400'
        }
      });
    }

    // 3. Mobile edit / photo picker page
    if (request.method === 'GET' && url.pathname.startsWith('/edit/')) {
      const draftId = decodeURIComponent(url.pathname.slice('/edit/'.length));
      const raw = await env.ORDER_KV.get(`draft:${draftId}`);
      if (!raw) return new Response('找不到此筆草稿單或已過期', { status: 404, headers: { 'Content-Type': 'text/plain;charset=utf-8' } });
      return new Response(renderMobileEditPage(JSON.parse(raw), origin), {
        headers: { 'Content-Type': 'text/html;charset=utf-8' }
      });
    }

    // 4. Mobile edit page submit -> finalize & send
    if (request.method === 'POST' && url.pathname.startsWith('/api/draft/') && url.pathname.endsWith('/send')) {
      const draftId = decodeURIComponent(url.pathname.slice('/api/draft/'.length, -'/send'.length));
      const raw = await env.ORDER_KV.get(`draft:${draftId}`);
      if (!raw) return Response.json({ success: false, error: '找不到草稿單' }, { status: 404 });

      const draft = JSON.parse(raw);
      const body = await request.json().catch(() => ({}));
      if (typeof body.flowerText === 'string') draft.flowerText = body.flowerText || '無';
      if (typeof body.cakeText === 'string') draft.cakeText = body.cakeText || '無';
      if (typeof body.totalPrice === 'number') draft.totalPrice = body.totalPrice;
      if (Array.isArray(body.keepImages)) draft.imageKeys = body.keepImages;

      const combined = [draft.flowerText !== '無' ? draft.flowerText : '', draft.cakeText !== '無' ? draft.cakeText : ''].filter(Boolean).join('\n\n');
      if (combined) {
        draft.cleanText = combined;
        draft.parsed = Extractor.parseOrderText(combined);
      }

      try {
        const res = await finalizeAndSendOrder(env, draft, origin, {
          force: true,
          extraDataUrls: Array.isArray(body.extraDataUrls) ? body.extraDataUrls : []
        });
        return Response.json({ success: true, ...res });
      } catch (err) {
        return Response.json({ success: false, error: err.message }, { status: 500 });
      }
    }

    // 5. LINE Messaging API Webhook
    if (request.method === 'POST' && url.pathname === '/webhook') {
      const rawBody = await request.text();
      const signature = request.headers.get('x-line-signature') || '';
      const valid = await verifyLineSignature(rawBody, signature, env.LINE_CHANNEL_SECRET);
      if (!valid) {
        return new Response('Invalid signature', { status: 401 });
      }

      let payload;
      try {
        payload = JSON.parse(rawBody);
      } catch {
        return new Response('Invalid JSON', { status: 400 });
      }

      const events = Array.isArray(payload.events) ? payload.events : [];
      for (const ev of events) {
        ctx.waitUntil(
          handleLineEvent(ev, env, origin).catch((err) => {
            console.error(JSON.stringify({ event: 'webhook_event_error', error: err.message }));
          })
        );
      }

      return Response.json({ ok: true });
    }

    return new Response('Not Found', { status: 404 });
  }
};
