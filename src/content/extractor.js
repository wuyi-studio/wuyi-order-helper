/**
 * 梧藝 WUYI 下單小幫手 - 訂單與金額解析引擎 (Extractor Engine)
 */

const Extractor = {
  /**
   * 將常見預約取貨日期自動轉換為梧藝 4 碼標準標籤格式 (如 11.2 -> 1102)
   * @param {string} dateStr 
   * @param {boolean} forceShort 若為 true 則連同包含西元年的日期亦強制轉為 4 碼
   * @returns {string} 4 碼格式 (MMDD) 或原字串
   */
  formatWuyiDate(dateStr) {
    if (!dateStr || typeof dateStr !== 'string') return '';
    const trimmed = dateStr.trim();
    if (/^\d{4}$/.test(trimmed)) return trimmed;

    // 比對各式日期格式：月份 1~12、日期 1~31，支援西元年 (2026)、時間 (11.21/3點)、星期 (如 11/2（六）、週六)
    const match = trimmed.match(/(?:(?:20\d{2})[年\/\-\.\s])?\s*(1[0-2]|0?[1-9])[月\/\-\.]\s*([12]\d|3[01]|0?[1-9])[日號\s\(\（週星期\/]?/);
    if (match) {
      const month = match[1].padStart(2, '0');
      const day = match[2].padStart(2, '0');
      return `${month}${day}`;
    }

    return trimmed;
  },

  /**
   * 嚴格檢驗對話訊息是否包含訂單所必須具備的 6 大資訊：
   * 1. 取貨日期
   * 2. 取貨時間
   * 3. 自取地點 (或取貨地點)
   * 4. 訂購人 LINE 名稱
   * 5. 訂購人姓名
   * 6. 訂購人電話
   * 只有六項資訊皆具備才能選入！
   * @param {string} text 
   * @returns {boolean}
   */
  hasAllOrderRequiredFields(text) {
    if (!text || typeof text !== 'string') return false;

    // 1. 取貨日期 (例：取貨日期：2026-11-01、•取貨日期：2026-12-16、自取日期、日期)
    const hasPickupDate = /(?:取貨|自取|送花|配送|預約)?日期\s*[：:]/.test(text) || /取貨日期|自取日期/.test(text);

    // 2. 取貨時間 (例：取貨時間：17:00、•取貨時間：15:00、自取時間)
    const hasPickupTime = /(?:取貨|自取|送達|配送)?時間\s*[：:]/.test(text) || /取貨時間|自取時間/.test(text);

    // 3. 自取地點 / 取貨地址 (例：自取地點：...、•取貨地址：...、取貨地點、自取門市)
    const hasPickupLocation = /(?:自取|取貨|配送|外送)(?:地點|地址|門市|方式)\s*[：:]/.test(text) || /自取地點|取貨地點|取貨地址/.test(text);

    // 4. 訂購人 LINE 名稱 (例：訂購人 LINE 名稱：言均、•LINE名稱：tata1229、LINE 暱稱)
    const hasLineName = /(?:訂購人(?:的)?\s*)?(?:LINE|line)\s*(?:名稱|暱稱|帳號)/i.test(text);

    // 5. 訂購人姓名 / 訂購姓名 (例：訂購人姓名：潘言均、•訂購姓名：林渝瑾、姓名：潘言均)
    const hasCustomerName = /(?:訂購人|訂購|取貨人|收件人|聯絡人)\s*姓名\s*[：:]?/.test(text) || /(?:^|\n)\s*[•·‧↳\-\*]?\s*(?:訂購人|訂購)?姓名\s*[：:]/m.test(text);

    // 6. 訂購人電話 / 聯絡電話 (例：訂購人電話：0900000001、•聯絡電話：0900000002、電話：...)
    const hasCustomerPhone = /(?:訂購人|聯絡|取貨人|收件人)?(?:的)?(?:電話|手機)\s*[：:]/.test(text) || /訂購人電話|聯絡電話/.test(text);

    if (!(hasPickupDate && hasPickupTime && hasPickupLocation && hasLineName && hasCustomerName && hasCustomerPhone)) {
      return false;
    }

    // 7. 排除門市發給客人的「空白訂購範本」（欄位標籤全空、沒有任何已填的電話數字或日期數字）
    const hasFilledPhone = /(?:電話|手機)\s*[：:]\s*[\d\-\s]{7,}/.test(text) || /\b09\d{2}[-\s]?\d{3}[-\s]?\d{3}\b/.test(text);
    const hasFilledDate = /(?:取貨|自取|送花|配送|預約)?日期\s*[：:]\s*[^\n]*\d{1,2}/.test(text);
    return Boolean(hasFilledPhone || hasFilledDate);
  },

  /**
   * 計算對話訊息符合訂單格式之權重分數
   * @param {string} text 
   * @param {boolean} hasImage 
   * @returns {number}
   */
  getOrderScore(text, hasImage = false) {
    if (!text || typeof text !== 'string') return 0;
    if (!this.hasAllOrderRequiredFields(text)) return 0;

    let score = 100;
    if (/【蛋糕訂購資訊】|蛋糕訂購資訊|【WUYI門市花束預訂單】|花束預訂單/.test(text)) score += 30;
    if (/蛋糕尺寸/.test(text) && /蛋糕口味/.test(text)) score += 20;
    if (/花束|透包花束|精緻包裝花束|永生花|乾燥花|盆花|花禮|花盒|花藝/.test(text)) score += 20;
    if (hasImage) score += 15;
    return score;
  },

  /**
   * 判斷是否符合客製訂單格式
   * 重新設定：必須同時包含 取貨日期、取貨時間、自取地點、訂購人 LINE 名稱、訂購人姓名、訂購人電話 才能選入！
   * @param {string} text 
   * @param {boolean} hasImage
   * @returns {boolean}
   */
  isOrderFormat(text, hasImage = false) {
    return this.hasAllOrderRequiredFields(text);
  },

  /**
   * 判斷是否符合金額加總格式
   * @param {string} text 
   * @returns {boolean}
   */
  isPricingFormat(text) {
    if (!text || typeof text !== 'string') return false;
    const hasTotal = /(?:預估應付總額|應付總額|總共|合計|總計|總額|金額|尾款|＝|=)\s*[\$：:]?\s*\$?\s*\d+/i.test(text);
    const hasItemPrice = /(?:蛋糕|漢堡盒|花束|永生花|乾燥花|盆花|花禮|餐具|蠟燭|保冷|保冰|襯紙|提袋|鮮花預算|預算)[\$：:\s]\s*\$?\s*\d+/i.test(text);
    const hasFormula = /\d+\s*[\+＋]\s*\d+\s*[=＝]\s*\d+/.test(text);
    return hasTotal || (hasItemPrice && /\d+/.test(text)) || hasFormula;
  },

  /**
   * 去除訂單對話末尾的金額加總明細與算式，保留純淨的「完整訂單內容 (無金額加總)」
   * 相容兩種版型：
   *   1. 傳統版型：電話在最下方，電話下方為金額明細
   *   2. 門市預訂單版型（如【WUYI門市花束預訂單】）：電話在上方，下方仍有取貨資訊與商品規格，僅移除末尾「預估應付總額」與同意條款
   * @param {string} text 
   * @returns {string}
   */
  cleanOrderTextWithoutPricing(text) {
    if (!text || typeof text !== 'string') return '';
    const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');

    // 尋找最後一行「電話」所在索引
    let phoneIdx = -1;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (/(?:訂購人|聯絡|取貨人|收件人)?(?:的)?(?:電話|手機)\s*[：:]/i.test(lines[i])) {
        phoneIdx = i;
        break;
      }
    }

    if (phoneIdx !== -1) {
      const trailingRaw = lines.slice(phoneIdx + 1);
      const trailingLines = trailingRaw.map(l => l.trim()).filter(Boolean);
      if (trailingLines.length > 0) {
        // 若電話下方仍包含取貨資訊或商品明細（如【WUYI門市花束預訂單】），不可在電話處截斷！
        const hasOrderBodyAfterPhone = trailingLines.some(l =>
          /(?:取貨日期|自取日期|取貨時間|取貨地址|自取地點|取貨地點|預訂品項|花材色系|鮮花色系|包裝紙|蛋糕尺寸|蛋糕口味|題字|門市附贈卡片)/i.test(l)
        );
        if (!hasOrderBodyAfterPhone) {
          // 傳統版型：只要電話行之後有算式、金額、收費等，則電話之後皆歸入金額明細
          const hasPricingIndicator = trailingLines.some(l =>
            /[\$＝=＋\+xX\*]|收\s*\d+|\d+\s*[\$元]|\d+\s*[\*xX]\s*\d+|餐具|蠟燭|保冰|保冷|漢堡盒|蛋糕|花束/i.test(l)
          );
          if (hasPricingIndicator) {
            return lines.slice(0, phoneIdx + 1).join('\n').trim();
          }
        }
      }
    }

    // 結構化門市預訂單：
    // 若「預估應付總額」或「我已詳閱並同意」後方已無其他訂單內容，則從該處截斷至末尾；
    // 若後方仍有訂單內容（例如 1️⃣ 花束預估應付總額 後接著 2️⃣ 蛋糕＋取貨資訊＋訂購人資訊），
    // 則僅移除該金額/條款行與緊鄰分隔線，完整保留後續的蛋糕與訂購人資訊！
    const hasBodyPattern = /(?:2️⃣|圖款|蛋糕尺寸|蛋糕口味|題字|取貨日期|自取日期|取貨時間|自取地點|取貨地址|訂購人|聯絡電話|訂購姓名)/i;
    const isSeparator = (s) => /^[\s\-－—=＝_]+$/.test((s || '').trim());
    const resultLines = [];
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim();
      if (/^(?:預估應付總額|應付總額)\s*[：:]/.test(t) || /^我已詳閱並同意/.test(t)) {
        const remaining = lines.slice(i + 1).map(l => l.trim()).filter(Boolean);
        const hasMoreOrderBody = remaining.some(l => hasBodyPattern.test(l));
        while (resultLines.length > 0 && isSeparator(resultLines[resultLines.length - 1])) {
          resultLines.pop();
        }
        if (!hasMoreOrderBody) {
          break;
        }
        while (i + 1 < lines.length && isSeparator(lines[i + 1])) {
          i++;
        }
        continue;
      }
      resultLines.push(lines[i]);
    }
    return resultLines.join('\n').trim();
  },

  /**
   * 專門提取訂單中的金額明細（支援傳統電話下方明細，以及【WUYI門市花束預訂單】的品項金額與預估應付總額）
   * @param {string} text 
   * @returns {string} 金額明細內容
   */
  extractPricingFromOrderText(text) {
    if (!text || typeof text !== 'string') return '';
    const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');

    let phoneIdx = -1;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (/(?:訂購人|聯絡|取貨人|收件人)?(?:的)?(?:電話|手機)\s*[：:]/i.test(lines[i])) {
        phoneIdx = i;
        break;
      }
    }

    if (phoneIdx !== -1 && phoneIdx + 1 < lines.length) {
      const trailingLines = lines.slice(phoneIdx + 1).map(l => l.trim()).filter(Boolean);
      const hasOrderBodyAfterPhone = trailingLines.some(l =>
        /(?:取貨日期|自取日期|取貨時間|取貨地址|自取地點|取貨地點|預訂品項|花材色系|鮮花色系|包裝紙|蛋糕尺寸|蛋糕口味|題字|門市附贈卡片)/i.test(l)
      );
      if (trailingLines.length > 0 && !hasOrderBodyAfterPhone) {
        return trailingLines.join('\n');
      }
    }

    // 結構化預訂單：擷取帶金額的品項列與預估應付總額列
    const priceLines = [];
    for (const rawLine of lines) {
      const t = rawLine.trim();
      if (!t) continue;
      const clean = t.replace(/^[•·‧↳\-\*▪▸►]\s*/, '').trim();
      if (/^(?:預估應付總額|應付總額|總共|合計|總計|總額)\s*[：:]\s*\$?\s*[0-9,]+/.test(clean)) {
        priceLines.push(clean);
      } else if (/(?:花束|永生花|乾燥花|盆花|花禮|花盒|蛋糕|漢堡盒|提袋|襯紙|蠟燭|餐具|保冰|保冷|卡片).*?\$\s*[0-9,]+/.test(clean)) {
        priceLines.push(clean);
      }
    }
    if (priceLines.length > 0) {
      return priceLines.join('\n');
    }

    return '';
  },

  /**
   * 將完整訂單內容切分為「1️⃣ 花束訂單內容」與「2️⃣ 蛋糕訂單內容」兩部分
   * 若無該項目則標註為「無」
   * @param {string} text 
   * @returns {{ flowerText: string, cakeText: string }}
   */
  splitOrderText(text) {
    if (!text || typeof text !== 'string') {
      return { flowerText: '無', cakeText: '無' };
    }
    const cleanText = this.cleanOrderTextWithoutPricing(text).trim();
    if (!cleanText) {
      return { flowerText: '無', cakeText: '無' };
    }

    const lines = cleanText.split('\n');

    const hasFlowerKeyword = /花束|精緻包裝花束|透包花束|透明包裝花束|鮮花色系|花材色系|鮮花預算|永生花|乾燥花|盆花|桌花|花禮|花盒|捧花|花藝/.test(cleanText);
    const hasCakeKeyword = /【蛋糕訂購資訊】|蛋糕訂購資訊|客製化蛋糕|🎂|蛋糕尺寸|蛋糕口味|題字|圖款|漢堡盒|托盤寫|蛋糕體|戚風|巴斯克/.test(cleanText);

    // 情況 1: 沒有花束，純蛋糕 (包含雙蛋糕等)
    if (!hasFlowerKeyword && hasCakeKeyword) {
      return {
        flowerText: '無',
        cakeText: cleanText
      };
    }

    // 情況 2: 純花束，沒有蛋糕
    if (hasFlowerKeyword && !hasCakeKeyword) {
      return {
        flowerText: cleanText,
        cakeText: '無'
      };
    }

    // 情況 3: 同時包含花束與蛋糕（自動支援「花在前、蛋糕在後」與「蛋糕在前、花在後」兩種順序）
    const stripB = (s) => (s || '').trim().replace(/^[•·‧↳\-\*▪▸►]+\s*/, '').trim();
    const isCakeStartLine = (l) => /^(?:【蛋糕訂購資訊】|蛋糕訂購資訊|🎂|客製化蛋糕|圖款|愛心造型|漢堡盒|蛋糕體|蛋糕尺寸|蛋糕口味|尺寸|口味|托盤寫|托盤題字|英文題字|中文題字|題字)(?:[：:\s]|$)/.test(l);
    const isFlowerStartLine = (l) => /^(?:【WUYI門市花束預訂單】|【.*花.*】|💐|精緻包裝花束|透明包裝花束|透包花束|花束|永生花|乾燥花|盆花|桌花|花禮|花盒|鮮花預算|想要的預算|鮮花色系|花材色系)/.test(l);

    let flowerStartIdx = -1;
    let cakeStartIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      const cleanL = stripB(lines[i]);
      if (!cleanL) continue;
      if (flowerStartIdx === -1 && isFlowerStartLine(cleanL)) {
        flowerStartIdx = i;
      }
      if (cakeStartIdx === -1 && isCakeStartLine(cleanL)) {
        cakeStartIdx = i;
      }
    }

    // 處理「2️⃣」標記在花/蛋糕標題前一行的情況
    if (cakeStartIdx > 0 && /^2️⃣/.test(stripB(lines[cakeStartIdx - 1]))) {
      cakeStartIdx = cakeStartIdx - 1;
    }
    if (flowerStartIdx > 0 && /^2️⃣/.test(stripB(lines[flowerStartIdx - 1]))) {
      flowerStartIdx = flowerStartIdx - 1;
    }

    // 備援：若未偵測到標題但有 2️⃣，以 2️⃣ 為分界
    if (cakeStartIdx <= 0 && flowerStartIdx <= 0) {
      for (let i = 1; i < lines.length; i++) {
        if (/^2️⃣/.test(stripB(lines[i]))) {
          cakeStartIdx = i;
          break;
        }
      }
    }

    if (cakeStartIdx > 0 && (flowerStartIdx === -1 || flowerStartIdx < cakeStartIdx)) {
      const flowerPart = lines.slice(0, cakeStartIdx).map(l => l.trimEnd()).join('\n').trim();
      const cakePart = lines.slice(cakeStartIdx).map(l => l.trimEnd()).join('\n').trim();
      return {
        flowerText: flowerPart || '無',
        cakeText: cakePart || '無'
      };
    }

    if (flowerStartIdx > 0 && cakeStartIdx !== -1 && cakeStartIdx < flowerStartIdx) {
      const cakePart = lines.slice(0, flowerStartIdx).map(l => l.trimEnd()).join('\n').trim();
      const flowerPart = lines.slice(flowerStartIdx).map(l => l.trimEnd()).join('\n').trim();
      return {
        flowerText: flowerPart || '無',
        cakeText: cakePart || '無'
      };
    }

    if (hasFlowerKeyword) {
      return { flowerText: cleanText, cakeText: '無' };
    } else {
      return { flowerText: '無', cakeText: cleanText };
    }
  },

  /**
   * 剖析顧客下單對話文字
   * @param {string} text 
   * @returns {Object} OrderState
   */
  parseOrderText(text) {
    if (!text || typeof text !== 'string') {
      return this._createEmptyOrderState();
    }

    const cleanText = this.cleanOrderTextWithoutPricing(text);
    const normalizedText = cleanText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const lines = normalizedText.split('\n');

    // 判斷訂單類型
    const hasFlowerHeader = /花束|精緻包裝花束|透包花束|透明包裝花束|鮮花色系|花材色系|鮮花預算|永生花|乾燥花|盆花|桌花|花禮|花盒|捧花|花藝/.test(normalizedText);
    const hasCakeHeader = /蛋糕尺寸|蛋糕口味|題字|圖款|漢堡盒|托盤寫/.test(normalizedText);

    let orderType = 'cake';
    if (hasFlowerHeader && hasCakeHeader) {
      orderType = 'combined';
    } else if (hasFlowerHeader && !hasCakeHeader) {
      orderType = 'flower';
    }

    const state = this._createEmptyOrderState();
    state.orderType = orderType;
    state.rawText = normalizedText;

    let inInscription = false;
    let inscriptionLines = [];

    let currentSection = 'general'; // 'flower' | 'cake' | 'general'
    if (orderType === 'flower') currentSection = 'flower';
    if (orderType === 'cake') currentSection = 'cake';

    const stripBullet = (s) => (s || '').trim().replace(/^[•·‧↳\-\*▪▸►]+\s*/, '').trim();

    const isSectionHeader = (str) => {
      if (!str) return false;
      const s = stripBullet(str);
      return /^(【|1️⃣|2️⃣|3️⃣|[1-9][.、:：\s]|圖款|蛋糕|題字|托盤寫|托盤題字|取貨|自取|訂購人|訂購姓名|聯絡電話|LINE|line|加購|需加購|花束|透包|透明包裝|想要的預算|想要得預算|鮮花預算|預算|鮮花色系|花材色系|包裝紙|門市附贈卡片|預估應付總額|[\-－—=＝_]{3,})/.test(s);
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      const cleanLine = stripBullet(trimmed);

      // Section switches (e.g. 1️⃣ or 2️⃣ or 花束/蛋糕 headers)
      if (/^1️⃣/.test(cleanLine) || (/花束|透包|永生花|盆花|花禮/.test(cleanLine) && orderType === 'combined')) {
        currentSection = 'flower';
      } else if (/^2️⃣/.test(cleanLine) || (/圖款|蛋糕|托盤/.test(cleanLine) && currentSection === 'flower' && orderType === 'combined')) {
        currentSection = 'cake';
      }

      // 題字/托盤開頭檢測
      if (/(托盤寫|托盤題字|盤子寫|盤子題字|英文題字|中文題字|題字|底座題字|表面題字|側面題字|上層題字)[：:]/i.test(cleanLine)) {
        inInscription = true;
        const match = cleanLine.match(/(托盤寫|托盤題字|盤子寫|盤子題字|英文題字|中文題字|題字|底座題字|表面題字|側面題字|上層題字)[：:]\s*(.*)/i);
        if (match) {
          state.cake.inscriptionLabel = match[1];
          if (match[2]) {
            inscriptionLines.push(match[2].trim());
          }
        }
        continue;
      }

      // 題字模式下的多行收集
      if (inInscription) {
        // 遇到下一個標準標籤則離開題字模式
        if (/^(蛋糕尺寸|尺寸|蛋糕口味|蛋糕體|口味|加購|需加購|取貨日期|取貨時間|取貨地址|自取地點|自取門市|取貨門市|訂購人|訂購人的|訂購姓名|聯絡電話|LINE名稱)[：:]/i.test(cleanLine)) {
          inInscription = false;
          state.cake.inscription = inscriptionLines.join('\n').trim();
        } else {
          // 收集題字內容
          if (trimmed || inscriptionLines.length > 0) {
            inscriptionLines.push(line);
          }
          continue;
        }
      }

      // 花束欄位
      if (currentSection === 'flower' || orderType === 'flower' || orderType === 'combined') {
        // 支援「•精緻包裝花束 $2,000」或「•永生花束 $1,500」內嵌預算金額
        const inlineFlowerPrice = cleanLine.match(/^(?:精緻包裝|透明包裝|透包|永生|乾燥|鮮花|客製)?(?:花束|盆花|桌花|花禮|花盒|捧花)[^\n$]*\$\s*([0-9,]+)/);
        if (inlineFlowerPrice) {
          if (!state.flower.budget) {
            state.flower.budget = inlineFlowerPrice[1].replace(/,/g, '');
          }
          continue;
        }
        // 支援同一行並排：「花材色系:粉+白+綠+ / 包裝紙:白」
        if (/(?:花材色系|鮮花色系|色系)\s*[：:]/.test(cleanLine) && /(?:包裝紙色系|包裝紙|襯紙|純色襯紙)\s*[：:]/.test(cleanLine)) {
          const segs = cleanLine.split(/\s*[\/／]\s*(?=(?:包裝紙色系|包裝紙|襯紙|純色襯紙|花材色系|鮮花色系|色系)\s*[：:])/);
          for (const seg of segs) {
            const s = seg.trim();
            if (/^(?:花材色系|鮮花色系|色系)\s*(?:[（(][^）)]*[）)])?\s*[：:]/i.test(s)) {
              state.flower.color = s.replace(/^(?:花材色系|鮮花色系|色系)\s*(?:[（(][^）)]*[）)])?\s*[：:]\s*/i, '').trim();
            } else if (/^(?:包裝紙色系|包裝紙|襯紙|純色襯紙|包裝)\s*(?:[（(][^）)]*[）)])?\s*[：:]/i.test(s)) {
              state.flower.paper = s.replace(/^(?:包裝紙色系|包裝紙|襯紙|純色襯紙|包裝)\s*(?:[（(][^）)]*[）)])?\s*[：:]\s*/i, '').trim();
            }
          }
          continue;
        }
        if (/^(?:想要的預算|想要得預算|鮮花預算|花束預算|預算)\s*(?:[（(][^）)]*[）)])?\s*[：:]/i.test(cleanLine)) {
          let val = cleanLine.replace(/^(?:想要的預算|想要得預算|鮮花預算|花束預算|預算)\s*(?:[（(][^）)]*[）)])?\s*[：:]\s*/i, '').trim();
          if (!val && i + 1 < lines.length && !isSectionHeader(lines[i + 1])) {
            val = stripBullet(lines[++i]);
          }
          state.flower.budget = val;
          continue;
        }
        if (/^(?:花材色系|鮮花色系|色系)\s*(?:[（(][^）)]*[）)])?\s*[：:]/i.test(cleanLine)) {
          let val = cleanLine.replace(/^(?:花材色系|鮮花色系|色系)\s*(?:[（(][^）)]*[）)])?\s*[：:]\s*/i, '').trim();
          if (!val && i + 1 < lines.length && !isSectionHeader(lines[i + 1])) {
            val = stripBullet(lines[++i]);
          }
          state.flower.color = val;
          continue;
        }
        if (/^(?:包裝紙色系|包裝紙|襯紙|純色襯紙|包裝方式|包裝)\s*(?:[（(][^）)]*[）)])?\s*[：:]/i.test(cleanLine)) {
          let val = cleanLine.replace(/^(?:包裝紙色系|包裝紙|襯紙|純色襯紙|包裝方式|包裝)\s*(?:[（(][^）)]*[）)])?\s*[：:]\s*/i, '').trim();
          if (!val && i + 1 < lines.length && !isSectionHeader(lines[i + 1])) {
            val = stripBullet(lines[++i]);
          }
          state.flower.paper = val;
          continue;
        }
        if (/^(?:提袋|加購|需加購)[：:]/i.test(cleanLine) && currentSection === 'flower') {
          const val = cleanLine.replace(/^(?:提袋|加購|需加購)[：:]\s*/i, '').trim();
          const tag = val ? `(${val})` : '(附提袋)';
          state.flower.paper = state.flower.paper ? `${state.flower.paper} ${tag}` : (val || '附提袋');
          continue;
        }
        if (/^備[註注][：:]/i.test(cleanLine)) {
          let val = cleanLine.replace(/^備[註注][：:]\s*/i, '').trim();
          if (!val && i + 1 < lines.length && !isSectionHeader(lines[i + 1])) {
            val = stripBullet(lines[++i]);
          }
          state.flower.note = val;
          continue;
        }
      }

      // 蛋糕欄位
      if (currentSection === 'cake' || orderType === 'cake' || orderType === 'combined') {
        if (/^圖款[，,：:]?/i.test(cleanLine)) {
          const val = cleanLine.replace(/^圖款[，,：:]?\s*/i, '').trim();
          if (val) state.cake.style = val;
          continue;
        }
        if (/^(蛋糕尺寸|尺寸)[：:]/i.test(cleanLine)) {
          let val = cleanLine.replace(/^(蛋糕尺寸|尺寸)[：:]\s*/i, '').trim();
          if (!val && i + 1 < lines.length && !isSectionHeader(lines[i + 1])) {
            val = stripBullet(lines[++i]);
          }
          state.cake.size = val;
          continue;
        }
        if (/^(蛋糕口味|蛋糕體|口味)[：:]/i.test(cleanLine)) {
          let val = cleanLine.replace(/^(蛋糕口味|蛋糕體|口味)[：:]\s*/i, '').trim();
          if (!val && i + 1 < lines.length && !isSectionHeader(lines[i + 1])) {
            val = stripBullet(lines[++i]);
          }
          if (val) {
            state.cake.flavor = state.cake.flavor ? `${state.cake.flavor} / ${val}` : val;
          }
          continue;
        }
        if (/^(加購|需加購)[：:]/i.test(cleanLine)) {
          let val = cleanLine.replace(/^(加購|需加購)[：:]\s*/i, '').trim();
          if (!val && i + 1 < lines.length && !isSectionHeader(lines[i + 1])) {
            val = stripBullet(lines[++i]);
          }
          state.cake.addon = val;
          continue;
        }
      }

      // 取貨資訊
      if (/^(?:取貨日期|自取日期|送花日期|配送日期|日期)[：:]/i.test(cleanLine)) {
        let val = cleanLine.replace(/^(?:取貨日期|自取日期|送花日期|配送日期|日期)[：:]\s*/i, '').trim();
        if (!val && i + 1 < lines.length && !isSectionHeader(lines[i + 1])) {
          val = stripBullet(lines[++i]);
        }
        // 保留使用者與顧客原始取貨日期字串 (例如 11/1 (日)、11/1‼️、2026-11-01)
        state.pickup.date = val;
        // 梧藝標準 4 碼標籤格式 (如 1101) 專供新增 LINE 標籤使用
        state.pickup.dateTag = this.formatWuyiDate(val);
        continue;
      }
      if (/^(?:取貨時間|自取時間|送達時間|配送時間|時間)[：:]/i.test(cleanLine)) {
        let val = cleanLine.replace(/^(?:取貨時間|自取時間|送達時間|配送時間|時間)[：:]\s*/i, '').trim();
        if (!val && i + 1 < lines.length && !isSectionHeader(lines[i + 1])) {
          val = stripBullet(lines[++i]);
        }
        state.pickup.time = val;
        continue;
      }
      if (/^(?:自取地點|取貨地點|取貨地址|配送地點|配送地址|外送地址|地點|自取門市)[：:]/i.test(cleanLine)) {
        let val = cleanLine.replace(/^(?:自取地點|取貨地點|取貨地址|配送地點|配送地址|外送地址|地點|自取門市)[：:]\s*/i, '').trim();
        if (!val && i + 1 < lines.length && !isSectionHeader(lines[i + 1])) {
          val = stripBullet(lines[++i]);
        }
        state.pickup.location = val;
        continue;
      }

      // 顧客資訊
      if (/^(?:訂購人|訂購人的)?\s*(?:LINE|Line|line)\s*(?:名稱|暱稱|帳號)[：:]/i.test(cleanLine)) {
        let val = cleanLine.replace(/^(?:訂購人|訂購人的)?\s*(?:LINE|Line|line)\s*(?:名稱|暱稱|帳號)[：:]\s*/i, '').trim();
        if (!val && i + 1 < lines.length && !isSectionHeader(lines[i + 1])) {
          val = stripBullet(lines[++i]);
        }
        state.customer.lineName = val;
        continue;
      }
      if (/^(?:訂購人姓名|訂購姓名|訂購人|取貨人姓名|收件人姓名|聯絡人|姓名)[：:]/i.test(cleanLine)) {
        let val = cleanLine.replace(/^(?:訂購人姓名|訂購姓名|訂購人|取貨人姓名|收件人姓名|聯絡人|姓名)[：:]\s*/i, '').trim();
        if (!val && i + 1 < lines.length && !isSectionHeader(lines[i + 1])) {
          val = stripBullet(lines[++i]);
        }
        state.customer.name = val;
        continue;
      }
      if (/^(?:訂購人電話|聯絡電話|取貨人電話|收件人電話|電話|手機)[：:]/i.test(cleanLine)) {
        let val = cleanLine.replace(/^(?:訂購人電話|聯絡電話|取貨人電話|收件人電話|電話|手機)[：:]\s*/i, '').trim();
        if (!val && i + 1 < lines.length && !isSectionHeader(lines[i + 1])) {
          val = stripBullet(lines[++i]);
        }
        state.customer.phone = val;
        continue;
      }
    }

    if (inInscription && inscriptionLines.length > 0 && !state.cake.inscription) {
      state.cake.inscription = inscriptionLines.join('\n').trim();
    }

    return state;
  },

  /**
   * 剖析客服回覆中的金額明細
   * @param {string} text 
   * @returns {Object} PricingState
   */
  parsePricingText(text) {
    if (!text || typeof text !== 'string') {
      return { breakdownText: '', total: 0 };
    }

    const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    let capturing = false;
    const capturedLines = [];
    let total = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim().replace(/^[•·‧↳\-\*▪▸►]+\s*/, '').trim();

      // 起始判定：支援 蛋糕$790、漢堡盒$760、精緻包裝花束 $2,000、鮮花預算：500、預估應付總額：$2,000、總共$895、＝1400、純數字等
      if (!capturing) {
        if (/^(?:蛋糕|漢堡盒|(?:精緻包裝|透明包裝|透包|永生|乾燥|鮮花|客製)?花束|永生花|乾燥花|盆花|花禮|鮮花預算|預算|商品)[\$：:\s]\s*\$?\s*[0-9,]+/i.test(trimmed) ||
            /^(?:蛋糕|漢堡盒|(?:精緻包裝|透明包裝|透包)?花束|2人餐具|5人餐具|蠟燭|保冷|保冰|插牌|襯紙|提袋)/.test(trimmed) && /[\$＝=：:]\s*\$?\s*[0-9,]+/.test(trimmed) ||
            /^(?:預估應付總額|應付總額|總共|合計|總計|總額|金額|尾款|＝|=)[\s:：\$]*[0-9,]+/i.test(trimmed) ||
            /^[\$]?\s*\d{2,6}\s*元?$/.test(trimmed)) {
          capturing = true;
          capturedLines.push(trimmed);

          // 若第一行就直接是總計或純數字
          const directMatch = trimmed.match(/^(?:預估應付總額|應付總額|總共|合計|總計|總額|金額|尾款|＝|=)[\s:：\$]*([0-9,]+)/i) ||
                              trimmed.match(/^[\$]?\s*(\d{2,6})\s*元?$/);
          if (directMatch) {
            total = parseInt(directMatch[1].replace(/,/g, ''), 10) || 0;
          }
          continue;
        }
      }

      // 捕獲進行中
      if (capturing) {
        if (!trimmed) continue; // 略過中間空行

        // 結束判定：預估應付總額：$2,000、總共$895、＝1400、=1400、合計...
        const totalMatch = trimmed.match(/^(?:預估應付總額|應付總額|總共|合計|總計|總額|金額|尾款|＝|=)[\s:：\$]*([0-9,]+)/i);
        if (totalMatch) {
          capturedLines.push(trimmed);
          total = parseInt(totalMatch[1].replace(/,/g, ''), 10) || 0;
          break; // 捕獲完畢
        }

        // 若是算式、加購、配件行
        if (/[\$：:\s]\s*\$?\s*[0-9,]+/.test(trimmed) || /加購|餐具|蠟燭|保冷|保冰|襯紙|提袋|插牌/.test(trimmed)) {
          capturedLines.push(trimmed);
        } else {
          // 非金額內容，若尚未到總共但已沒有金額行，則終止
          break;
        }
      }
    }

    // 備援判定：若尚未擷取到 total，對整段文字進行綜合金額推算
    if (!total) {
      const allText = capturedLines.length > 0 ? capturedLines.join('\n') : text;
      // 1. 尋找 預估應付總額/應付總額/總共/合計/總計/＝
      const mTot = allText.match(/(?:預估應付總額|應付總額|總共|合計|總計|總額|金額|尾款|＝|=)[\s:：\$]*([0-9,]+)/i);
      if (mTot) {
        total = parseInt(mTot[1].replace(/,/g, ''), 10) || 0;
      }
      // 2. 若為單一純數字行
      if (!total) {
        const mPure = allText.trim().match(/^[\$]?\s*([0-9,]+)\s*元?$/);
        if (mPure) {
          total = parseInt(mPure[1].replace(/,/g, ''), 10) || 0;
        }
      }
      // 3. 多分項加總
      if (!total && capturedLines.length > 0) {
        let sum = 0;
        let count = 0;
        capturedLines.forEach(l => {
          const m = l.match(/[\$：:]\s*([0-9,]+)/);
          if (m) {
            sum += parseInt(m[1].replace(/,/g, ''), 10) || 0;
            count++;
          }
        });
        if (count > 0 && sum > 0) {
          total = sum;
        }
      }
    }

    return {
      breakdownText: capturedLines.join('\n'),
      total: total
    };
  },

  /**
   * 依據 OrderState 產生完全標準、不改變排版的 Apple 備忘錄純文字
   * @param {Object} state 
   * @returns {string}
   */
  formatRawOrder(state) {
    if (!state) return '';
    const parts = [];

    if (state.orderType === 'flower') {
      parts.push('💐精緻包裝花束💐\n');
      if (state.flower.budget) parts.push(`想要的預算(填金額)：${state.flower.budget}`);
      if (state.flower.color) parts.push(`鮮花色系：${state.flower.color}`);
      if (state.flower.paper) parts.push(`包裝紙色系：${state.flower.paper}`);
      parts.push('＊附提袋喔');
      if (state.flower.note) parts.push(`備註：${state.flower.note}`);
      parts.push('');
    } else if (state.orderType === 'combined') {
      parts.push('1️⃣\n💐精緻包裝花束💐\n(圖片僅供參考)\n');
      if (state.flower.budget) parts.push(`想要的預算(填金額)：${state.flower.budget}`);
      if (state.flower.color) parts.push(`鮮花色系：${state.flower.color}`);
      if (state.flower.paper) parts.push(`包裝紙色系：${state.flower.paper}`);
      parts.push('＊附提袋喔');
      if (state.flower.note) parts.push(`備註：${state.flower.note}`);
      parts.push('\n2️⃣');
    }

    if (state.orderType === 'cake' || state.orderType === 'combined') {
      parts.push('圖款');
      if (state.cake.inscription) {
        const label = state.cake.inscriptionLabel || '題字';
        if (state.cake.inscription.includes('\n')) {
          parts.push(`${label}：\n${state.cake.inscription}\n`);
        } else {
          parts.push(`${label}：${state.cake.inscription}`);
        }
      }
      if (state.cake.size) parts.push(`蛋糕尺寸：${state.cake.size}`);
      if (state.cake.flavor) parts.push(`蛋糕口味：${state.cake.flavor}`);
      parts.push('');
      if (state.cake.addon) {
        parts.push(`加購：${state.cake.addon}\n`);
      }
    }

    // 取貨資訊
    if (state.pickup.date) parts.push(`取貨日期：${state.pickup.date}`);
    if (state.pickup.time) parts.push(`取貨時間：${state.pickup.time}`);
    if (state.pickup.location) parts.push(`自取地點：${state.pickup.location}`);
    parts.push('');

    // 訂購人資訊
    if (state.customer.lineName) parts.push(`訂購人的LINE名稱：${state.customer.lineName}`);
    if (state.customer.name) parts.push(`訂購人姓名：${state.customer.name}`);
    if (state.customer.phone) parts.push(`訂購人電話：${state.customer.phone}`);

    return parts.join('\n').trim();
  },

  _createEmptyOrderState() {
    return {
      orderType: 'cake',
      flower: {
        budget: '',
        color: '',
        paper: '',
        note: ''
      },
      cake: {
        style: '圖款',
        inscriptionLabel: '題字',
        inscription: '',
        size: '',
        flavor: '',
        addon: ''
      },
      pickup: {
        date: '',
        dateTag: '',
        time: '',
        location: '台南市中西區友愛街93號'
      },
      customer: {
        lineName: '',
        name: '',
        phone: ''
      },
      rawText: ''
    };
  }
};

if (typeof window !== 'undefined') {
  window.Extractor = Extractor;
}
if (typeof globalThis !== 'undefined') {
  globalThis.Extractor = Extractor;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = Extractor;
}
