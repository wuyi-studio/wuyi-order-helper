import Extractor from './extractor.js';
import { renderCardHtml, renderMobileEditPage, renderAdminDashboardPage } from './card-html.js';
import {
  verifyLineSignature,
  fetchLineImage,
  replyLineMessage,
  pushLineMessage,
  buildAdminConfirmFlex,
  buildPendingListFlex,
  buildCustomerConfirmText
} from './line.js';
import { syncOrderToGoogle } from './gas.js';

const USER_IMG_TTL = 60 * 60; // 60 minutes
const DRAFT_TTL = 60 * 60 * 24 * 30; // 30 days
const MEDIA_TTL = 60 * 60 * 24 * 30; // 30 days
const DEFAULT_ADMIN_PIN = '8888';

const PAYMENT_REPORT_REGEX = /(?:已匯款|匯款完成|轉帳完成|已轉帳|後五碼|後5碼|轉好了|匯好了|匯款囉|轉帳囉|已付款|付款完成|轉過去了|匯過去了|剛匯|剛轉|匯款了|轉帳了)/;

function uint8ToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function getAdminPin(env) {
  const saved = await env.ORDER_KV.get('config:admin_pin');
  return saved || env.ADMIN_PIN || DEFAULT_ADMIN_PIN;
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

function summarizeDraft(draft) {
  const parsed = draft.parsed || {};
  const pickup = parsed.pickup || {};
  const customer = parsed.customer || {};
  return {
    id: draft.id,
    userId: draft.userId || '',
    status: draft.status || 'pending',
    paymentReported: Boolean(draft.paymentReported),
    orderType: parsed.orderType || 'cake',
    dateTag: pickup.dateTag || '',
    pickupDate: pickup.date || '',
    pickupTime: pickup.time || '',
    customerName: customer.name || '',
    lineName: customer.lineName || '',
    phone: customer.phone || '',
    totalPrice: Number(draft.totalPrice) || 0,
    imgCount: Array.isArray(draft.imageKeys) ? draft.imageKeys.length : 0,
    snippet: (draft.cleanText || '').slice(0, 140),
    createdAt: draft.createdAt || new Date().toISOString(),
    sentAt: draft.sentAt || ''
  };
}

async function getDraftIndex(env) {
  const raw = await env.ORDER_KV.get('index:drafts');
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

async function upsertDraftIndex(env, draft) {
  const summary = summarizeDraft(draft);
  const list = (await getDraftIndex(env)).filter((d) => d.id !== draft.id);
  list.unshift(summary);
  const trimmed = list.slice(0, 200);
  await env.ORDER_KV.put('index:drafts', JSON.stringify(trimmed));
  return trimmed;
}

async function pushToAllAdmins(env, messages) {
  const token = env.LINE_CHANNEL_ACCESS_TOKEN;
  const adminTargets = await getAdminTargets(env);
  if (!adminTargets.length || !token) return;
  const results = await Promise.allSettled(
    adminTargets.map((targetId) => pushLineMessage(targetId, messages, token))
  );
  for (let i = 0; i < results.length; i++) {
    if (results[i].status === 'rejected') {
      const errMsg = String((results[i].reason && results[i].reason.message) || results[i].reason || '');
      console.error(JSON.stringify({ event: 'admin_push_error', targetId: adminTargets[i], error: errMsg }));
      if (adminTargets[i].startsWith('C') && /\(400\)|\(403\)/.test(errMsg)) {
        await removeAdminTarget(env, adminTargets[i]);
      }
    }
  }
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

  // 1. Render confirmation card PNG using Cloudflare Browser Run (no price on card image!)
  const cardHtml = renderCardHtml(draft, imageDataUrls);
  const pngBytes = await renderCardPngWithBrowser(env, cardHtml);
  const cardMediaKey = `card_${draft.id}.png`;
  await env.ORDER_KV.put(`media:${cardMediaKey}`, pngBytes, {
    expirationTtl: MEDIA_TTL,
    metadata: { contentType: 'image/png' }
  });

  const publicCardUrl = `${workerOrigin}/media/${encodeURIComponent(cardMediaKey)}`;
  const cardBase64DataUrl = `data:image/png;base64,${uint8ToBase64(pngBytes)}`;

  // 2. Push confirmation card PNG + combined payment-received notice to customer via LINE Messaging API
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
          text: buildCustomerConfirmText(draft)
        }
      ],
      env.LINE_CHANNEL_ACCESS_TOKEN
    );
  }

  // 3. Sync to Google Sheets & Google Drive via existing Code.gs
  const googleRes = await syncOrderToGoogle(env, draft, cardBase64DataUrl);

  // 4. Mark draft as sent (idempotency lock) & update index
  draft.status = 'sent';
  draft.sentAt = new Date().toISOString();
  draft.cardMediaKey = cardMediaKey;
  draft.filename = googleRes.filename;
  await env.ORDER_KV.put(`draft:${draft.id}`, JSON.stringify(draft), { expirationTtl: DRAFT_TTL });
  await upsertDraftIndex(env, draft);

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

  // A. Admin group binding commands (still supported if ever needed)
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
          [{ type: 'text', text: `✅ 已綁定此群組為梧藝「待收款出單通知群組」！\n目前通知對象數：${targets.length}` }],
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
          [{ type: 'text', text: `✅ 已解除此群組綁定。\n目前通知對象數：${targets.length}` }],
          token
        );
      }
      return;
    }
    return;
  }

  // B. Postback buttons (confirm_send / show_draft / cancel_draft)
  if (event.type === 'postback' && event.postback && event.postback.data) {
    const params = new URLSearchParams(event.postback.data);
    const action = params.get('action');
    const draftId = params.get('draftId');
    const rawDraft = draftId ? await env.ORDER_KV.get(`draft:${draftId}`) : null;

    if (!rawDraft) {
      if (token && event.replyToken) {
        await replyLineMessage(event.replyToken, [{ type: 'text', text: '⚠️ 找不到此筆草稿單（可能已超過 30 天過期）。' }], token);
      }
      return;
    }
    const draft = JSON.parse(rawDraft);

    if (action === 'show_draft') {
      if (token && event.replyToken) {
        const flexMsg = buildAdminConfirmFlex(draft, workerOrigin, draft.paymentReported ? '💸 客人已回報匯款' : '📩 待收款訂單');
        await replyLineMessage(event.replyToken, [flexMsg], token);
      }
      return;
    }

    if (action === 'confirm_send') {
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
            [{ type: 'text', text: `✅ 已自動出單完成！\n• 顧客：${name}\n• 檔名：${result.filename}\n• 已推播確認單圖片＋收款訊息給客人，並同步至 Google Drive 與試算表！` }],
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

  // Only process 1-on-1 chat messages below
  if (source.type !== 'user' || !source.userId || event.type !== 'message') return;
  const userId = source.userId;

  // C. Customer sends image -> cache for reference OR detect transfer screenshot for existing pending draft
  if (event.message.type === 'image' && token) {
    try {
      const { bytes, contentType } = await fetchLineImage(event.message.id, token);
      const mediaKey = `ref_${event.message.id}`;
      await env.ORDER_KV.put(`media:${mediaKey}`, bytes, {
        expirationTtl: MEDIA_TTL,
        metadata: { contentType }
      });

      // Check if this user already has a pending draft created > 3 minutes ago (likely a transfer receipt!)
      const latestId = await env.ORDER_KV.get(`user_latest_draft:${userId}`);
      if (latestId) {
        const rawDraft = await env.ORDER_KV.get(`draft:${latestId}`);
        if (rawDraft) {
          const draft = JSON.parse(rawDraft);
          const ageMs = Date.now() - Date.parse(draft.createdAt || 0);
          if (draft.status === 'pending' && ageMs > 3 * 60 * 1000) {
            draft.paymentReported = true;
            await env.ORDER_KV.put(`draft:${draft.id}`, JSON.stringify(draft), { expirationTtl: DRAFT_TTL });
            await upsertDraftIndex(env, draft);
            const flexMsg = buildAdminConfirmFlex(draft, workerOrigin, '💸 客人傳圖（疑似匯款截圖）');
            await pushToAllAdmins(env, [flexMsg]);
            return;
          }
        }
      }

      // Otherwise stage as reference photo for upcoming order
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

  // D. 1-on-1 text: admin commands OR customer order (silent save) OR customer payment report (trigger card!)
  if (event.message.type === 'text') {
    const rawText = (event.message.text || '').trim();

    // 1) Admin binding & management commands
    if (rawText === '/綁定管理員') {
      const targets = await addAdminTarget(env, userId);
      if (token && event.replyToken) {
        await replyLineMessage(
          event.replyToken,
          [{
            type: 'text',
            text: `✅ 已綁定您的個人 LINE 為梧藝「待收款出單管理員」！\n\n常用指令：\n• /待收款 — 查看所有待收款訂單\n• /找 姓名或日期 — 叫出指定訂單\n• /設定密碼 1234 — 修改網頁看板密碼\n• /解除管理員 — 取消通知\n\n📱 待收款看板：${workerOrigin}/admin\n（目前綁定管理員：${targets.length} 位）`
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

    if (/^\/設定密碼\s+(\S+)$/.test(rawText)) {
      const admins = await getAdminTargets(env);
      if (!admins.includes(userId)) return;
      const newPin = rawText.replace(/^\/設定密碼\s+/, '').trim();
      await env.ORDER_KV.put('config:admin_pin', newPin);
      if (token && event.replyToken) {
        await replyLineMessage(
          event.replyToken,
          [{ type: 'text', text: `✅ 已更新待收款看板密碼！\n📱 看板網址：${workerOrigin}/admin` }],
          token
        );
      }
      return;
    }

    if (rawText === '/待收款') {
      const admins = await getAdminTargets(env);
      if (!admins.includes(userId)) return;
      const all = await getDraftIndex(env);
      const pending = all.filter((d) => d.status === 'pending');
      if (token && event.replyToken) {
        await replyLineMessage(event.replyToken, [buildPendingListFlex(pending, workerOrigin)], token);
      }
      return;
    }

    if (/^\/找\s+(.+)$/.test(rawText)) {
      const admins = await getAdminTargets(env);
      if (!admins.includes(userId)) return;
      const kw = rawText.replace(/^\/找\s+/, '').trim().toLowerCase();
      const all = await getDraftIndex(env);
      const matches = all.filter((d) => {
        if (d.status === 'cancelled') return false;
        const hay = [d.dateTag, d.pickupDate, d.pickupTime, d.customerName, d.lineName, d.phone, d.snippet].join(' ').toLowerCase();
        return hay.includes(kw);
      });
      if (token && event.replyToken) {
        if (matches.length === 0) {
          await replyLineMessage(event.replyToken, [{ type: 'text', text: `找不到包含「${kw}」的訂單，可點此查看全部：${workerOrigin}/admin` }], token);
        } else {
          const top = matches[0];
          const rawDraft = await env.ORDER_KV.get(`draft:${top.id}`);
          if (rawDraft) {
            const draft = JSON.parse(rawDraft);
            const flexMsg = buildAdminConfirmFlex(draft, workerOrigin, draft.status === 'sent' ? '✅ 已出單紀錄' : '📩 搜尋結果｜待收款');
            await replyLineMessage(event.replyToken, [flexMsg], token);
          }
        }
      }
      return;
    }

    // 2) Customer submits standard order -> SILENT SAVE (30 days TTL, NO admin spam!)
    if (Extractor.hasAllOrderRequiredFields(rawText)) {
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
        imagePlacement: 'cake',
        parsed,
        imageKeys,
        status: 'pending',
        paymentReported: false,
        createdAt: new Date().toISOString()
      };

      await env.ORDER_KV.put(`draft:${draftId}`, JSON.stringify(draft), { expirationTtl: DRAFT_TTL });
      await env.ORDER_KV.put(`user_latest_draft:${userId}`, draftId, { expirationTtl: DRAFT_TTL });
      await upsertDraftIndex(env, draft);

      if (imageKeys.length > 0) {
        await env.ORDER_KV.delete(`user_imgs:${userId}`);
      }
      // Silent save: do NOT push to admin until payment is reported or admin queries /待收款 or /admin
      return;
    }

    // 3) Customer reports payment ("已匯款", "後五碼", "轉帳完成", etc.) -> pop up saved draft card to admin!
    if (PAYMENT_REPORT_REGEX.test(rawText)) {
      const latestId = await env.ORDER_KV.get(`user_latest_draft:${userId}`);
      if (!latestId) return;
      const rawDraft = await env.ORDER_KV.get(`draft:${latestId}`);
      if (!rawDraft) return;
      const draft = JSON.parse(rawDraft);
      if (draft.status !== 'pending') return;

      draft.paymentReported = true;
      draft.paymentNote = rawText.slice(0, 100);
      await env.ORDER_KV.put(`draft:${draft.id}`, JSON.stringify(draft), { expirationTtl: DRAFT_TTL });
      await upsertDraftIndex(env, draft);

      const flexMsg = buildAdminConfirmFlex(draft, workerOrigin, '💸 客人回報已匯款');
      await pushToAllAdmins(env, [flexMsg]);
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
        mode: 'silent-save-on-order',
        configured: {
          lineSecret: Boolean(env.LINE_CHANNEL_SECRET),
          lineToken: Boolean(env.LINE_CHANNEL_ACCESS_TOKEN),
          adminTargets: adminTargets.length,
          gasWebhook: Boolean(env.GAS_WEBHOOK_URL)
        }
      });
    }

    // 2. Serve stored media images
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

    // 3. Admin Dashboard Page (/admin)
    if (request.method === 'GET' && url.pathname === '/admin') {
      return new Response(renderAdminDashboardPage(), {
        headers: { 'Content-Type': 'text/html;charset=utf-8' }
      });
    }

    // 4. Admin Dashboard APIs (PIN protected)
    if (url.pathname.startsWith('/api/admin/')) {
      const expectedPin = await getAdminPin(env);
      const reqPin = request.headers.get('x-admin-pin') || '';
      if (reqPin !== expectedPin) {
        return Response.json({ success: false, error: 'Unauthorized' }, { status: 401 });
      }

      if (request.method === 'GET' && url.pathname === '/api/admin/drafts') {
        const drafts = await getDraftIndex(env);
        return Response.json({ success: true, drafts });
      }

      if (request.method === 'POST' && url.pathname.startsWith('/api/admin/draft/') && url.pathname.endsWith('/cancel')) {
        const draftId = decodeURIComponent(url.pathname.slice('/api/admin/draft/'.length, -'/cancel'.length));
        const raw = await env.ORDER_KV.get(`draft:${draftId}`);
        if (!raw) return Response.json({ success: false, error: '找不到草稿單' }, { status: 404 });
        const draft = JSON.parse(raw);
        draft.status = 'cancelled';
        await env.ORDER_KV.put(`draft:${draft.id}`, JSON.stringify(draft), { expirationTtl: DRAFT_TTL });
        await upsertDraftIndex(env, draft);
        return Response.json({ success: true });
      }

      if (request.method === 'POST' && url.pathname.startsWith('/api/admin/draft/') && url.pathname.endsWith('/send')) {
        const draftId = decodeURIComponent(url.pathname.slice('/api/admin/draft/'.length, -'/send'.length));
        const raw = await env.ORDER_KV.get(`draft:${draftId}`);
        if (!raw) return Response.json({ success: false, error: '找不到草稿單' }, { status: 404 });
        const draft = JSON.parse(raw);
        try {
          const res = await finalizeAndSendOrder(env, draft, origin);
          return Response.json({ success: true, ...res });
        } catch (err) {
          return Response.json({ success: false, error: err.message }, { status: 500 });
        }
      }

      return Response.json({ success: false, error: 'Not Found' }, { status: 404 });
    }

    // 5. Mobile edit / photo picker page
    if (request.method === 'GET' && url.pathname.startsWith('/edit/')) {
      const draftId = decodeURIComponent(url.pathname.slice('/edit/'.length));
      const raw = await env.ORDER_KV.get(`draft:${draftId}`);
      if (!raw) return new Response('找不到此筆草稿單或已過期', { status: 404, headers: { 'Content-Type': 'text/plain;charset=utf-8' } });
      return new Response(renderMobileEditPage(JSON.parse(raw), origin), {
        headers: { 'Content-Type': 'text/html;charset=utf-8' }
      });
    }

    // 6. Mobile edit page submit -> finalize & send
    if (request.method === 'POST' && url.pathname.startsWith('/api/draft/') && url.pathname.endsWith('/send')) {
      const draftId = decodeURIComponent(url.pathname.slice('/api/draft/'.length, -'/send'.length));
      const raw = await env.ORDER_KV.get(`draft:${draftId}`);
      if (!raw) return Response.json({ success: false, error: '找不到草稿單' }, { status: 404 });

      const draft = JSON.parse(raw);
      const body = await request.json().catch(() => ({}));
      if (typeof body.flowerText === 'string') draft.flowerText = body.flowerText || '無';
      if (typeof body.cakeText === 'string') draft.cakeText = body.cakeText || '無';
      if (typeof body.totalPrice === 'number') draft.totalPrice = body.totalPrice;
      if (body.imagePlacement === 'flower' || body.imagePlacement === 'cake') {
        draft.imagePlacement = body.imagePlacement;
      }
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

    // 7. LINE Messaging API Webhook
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
