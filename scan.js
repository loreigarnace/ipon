// Ipon scan helpers: parse messy iPhone Live Text (receipts + handwritten lists).
// Plain browser script; also requirable from Node for tests.
(function () {
  // Order matters: first matching rule wins, so specific rules come first.
  var RULES = [
    ['Home & repairs', /carpenter|karpintero|plumber|tubero|electrician|\bhandyman\b|\bmason\b|\bpintor\b|house\s*paint|home\s*improvement|(?:house|home|roof|aircon|bahay)\s*repair|renovat|\bhardware\b|\bsemento\b|\bcement\b|plywood|\byero\b|aircon\s*clean/],
    ['Dogs', /dog\s*food|pedigree|\bvet\b|veterinar|\baso\b/],
    ['Phone & internet', /\bload\b|\bglobe\b|\bsmart\b|\bdito\b|\bpldt\b|wi-?fi|internet|\bgomo\b|\btnt\b/],
    ['Rides & delivery', /foodpanda|grab\s?food|\bgrab\b|angkas|\bmaxim\b|joyride|\bjeep|tricycle|\btrike\b|pamasahe|\btaxi\b|\bbus\b|\bgas\b|gasolina|petron|\bshell\b|caltex|delivery/],
    ['Health', /mercury\s*drug|watsons|rose\s*pharmacy|pharmacy|\bgamot\b|medicine|clinic|doctor|hospital/],
    ['Bills & utilities', /meralco|kuryente|\btubig\b|\bwater\b|electric|\brent\b|\bupa\b/],
    ['Gifts & occasions', /regalo|\bgift/],
    ['Fun & travel', /cinema|movie|\bsine\b/],
    ['Shopping', /shopee|lazada|uniqlo|clothes|\bdamit\b/],
    ['Groceries & stores', /supermarket|hypermarket|puregold|savemore|\bmetro\b|gaisano|alfamart|7[- ]?eleven|ministop|palengke|\bmarket\b|\bbigas\b|\brice\b|\bgulay\b|\bisda\b|\bkarne\b|\bmanok\b|\bitlog\b|\bsabon\b|grocer/],
    ['Food & coffee', /jollibee|mcdonald|mang\s*inasal|chowking|greenwich|starbucks|coffee|\bkape\b|resto|restaurant|\bcafe\b|café|\bgrill\b|\bulam\b|merienda|lunch|dinner|breakfast|\bfood\b/]
  ];

  function guessCategory(text) {
    var t = String(text || '').toLowerCase();
    for (var i = 0; i < RULES.length; i++) if (RULES[i][1].test(t)) return RULES[i][0];
    return '';
  }

  // OCR often reads 0 as O when touching digits; same length so indexes stay valid.
  function fixO(s) {
    // (no lookbehind: older iPhones can't read it)
    return s.replace(/([\d.,])O(?=[\d.,]|\b)/g, '$10').replace(/([\d.,])O(?=[\d.,]|\b)/g, '$10').replace(/\bO(?=[\d,]*\d)/g, '0');
  }

  var NUM = '\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?';
  // Finds money-like numbers; skips dates, times, TIN/phone fragments, percents, long digit runs.
  function amounts(line) {
    var re = new RegExp('(?:(?:₱|PHP|P)\\s?)?(' + NUM + ')(?![\\d/:%]|-\\d|\\.\\d|,\\d)', 'gi');
    var s = fixO(line), out = [], m;
    while ((m = re.exec(s))) {
      var numAt = m.index + m[0].length - m[1].length, start = m.index;
      if (start < numAt && /[A-Za-z]/.test(s.charAt(start - 1) || '')) start = numAt; // "TOP 50": the P is part of a word
      if (/\d/.test(s.charAt(numAt - 1) || '')) continue;
      if (/\d[-\/:.,]/.test(s.slice(Math.max(0, numAt - 2), numAt))) continue;
      var raw = m[1];
      var digits = raw.replace(/\D/g, '');
      if (raw.indexOf('.') < 0 && digits.length > 7) continue;
      if (/^0\d{3,}$/.test(raw)) continue; // 0917... phone-ish
      out.push({ v: parseFloat(raw.replace(/,/g, '')), start: start, end: m.index + m[0].length });
    }
    return out;
  }

  var STRONG = /grand\s*total|amount\s*due|total\s*due/i;
  var TOTAL = /grand\s*total|amount\s*due|total\s*due|total\s*amount|net\s*amount|\btotal\b/i;
  var NOT_TOTAL = /sub\s*-?\s*total|total\s*(items?|qty|quantity|savings|discount|vat)|items?\s*total|vatable|\bvat\b|change|cash|tendered|discount/i;
  var SKIP_FALLBACK = /cash|tender|change|\btin\b|\btel\b|phone|mobile|contact|invoice|\bsi\b|\bor\b|ref|terminal|acct|card|vat/i;

  function lineAmount(lines, i) {
    var a = amounts(lines[i]);
    if (a.length) return a[a.length - 1].v;
    var next = lines[i + 1], n = next && amounts(next); // OCR split: amount on the next line
    if (n && n.length && next.replace(/₱|PHP|[\d.,\sP:]/gi, '').length < 3) return n[0].v;
    return null;
  }

  function parseReceipt(text) {
    var lines = String(text || '').split(/\r?\n/).map(function (l) { return l.trim(); });
    var strong = null, plain = null, i;
    for (i = 0; i < lines.length; i++) {
      if (!TOTAL.test(lines[i]) || NOT_TOTAL.test(lines[i])) continue;
      var v = lineAmount(lines, i);
      if (v === null) continue;
      if (STRONG.test(lines[i])) strong = v; else plain = v;
    }
    var total = strong !== null ? strong : plain, confidence = 'high';
    if (total === null) {
      confidence = 'low';
      lines.forEach(function (l) {
        if (SKIP_FALLBACK.test(l)) return;
        amounts(l).forEach(function (a) { if (total === null || a.v > total) total = a.v; });
      });
    }
    var merchant = '';
    for (i = 0; i < lines.length && !merchant; i++) {
      var letters = (lines[i].match(/[A-Za-z]/g) || []).length, nums = (lines[i].match(/\d/g) || []).length;
      if (letters && letters >= nums) merchant = lines[i].slice(0, 40).trim();
    }
    return {
      total: total,
      merchant: merchant,
      category: guessCategory(merchant) || guessCategory(text),
      confidence: total === null ? 'low' : confidence
    };
  }

  var MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
  var DATE_LINE = new RegExp('^(?:' + MONTH + '\\s*\\d{1,2}(?:,?\\s*\\d{4})?|\\d{1,2}\\s*' + MONTH + '(?:\\s*\\d{4})?|\\d{1,4}[/-]\\d{1,2}(?:[/-]\\d{2,4})?)$', 'i');
  var TOTAL_WORD = /^(?:grand\s*)?(?:sub\s*)?(?:total|kabuuan|sum|jumlah)$/i;

  function parseList(text) {
    var out = [], pending = null;
    String(text || '').split(/\r?\n/).forEach(function (raw) {
      var line = raw.trim().replace(/^(?:[-•*·–]\s*|\d{1,2}[.)]\s+)/, '').trim();
      if (!line || DATE_LINE.test(line)) { pending = null; return; }
      var a = amounts(line);
      var name = line.replace(/[:=\-–\s]+$/, '');
      if (a.length) {
        var last = a[a.length - 1];
        name = (line.slice(0, last.start) + ' ' + line.slice(last.end)).replace(/\s+/g, ' ').replace(/^[\s:=\-–]+|[\s:=\-–]+$/g, '');
      }
      var bare = name.replace(/[:=\-–\s]+/g, ' ').trim();
      if (TOTAL_WORD.test(bare)) { pending = null; return; }
      if (!a.length) { pending = bare ? name : null; return; }
      if (!name && pending) name = pending;
      pending = null;
      var cat = guessCategory(name);
      var what = name ? name.charAt(0).toUpperCase() + name.slice(1, 60) : (cat || 'Item');
      out.push({ what: what, amount: a[a.length - 1].v, category: cat });
    });
    return out;
  }

  // Screenshots of a banking or e-wallet app (GCash, Maya, RCBC, GoTyme...): amount, in or out, account, date, who.
  var MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  var SHOT_AMT = /total\s*amount|amount\s*(?:sent|paid|received|transferred|due)?|you\s*(?:sent|paid|received)|total\b|payment/i;
  var SHOT_NOT = /fee|charge|balance|available|limit|points|cashback|discount|ref|reference|no\.|number|acct|account\s*no/i;
  var IN_WORDS = /\breceived\b|you\s*got|incoming|cash\s*in|credited|deposit(?:ed)?|money\s*in|refund|from\s*:?\s*[A-Z]/i;
  var OUT_WORDS = /\bsent\b|\bpaid\b|payment|transfer\s*to|send\s*money|you\s*sent|paid\s*to|purchase|bills?\s*pay|debited|withdraw/i;
  function shotDate(text, today) {
    var t = String(text), m, y, mo, d;
    if ((m = t.match(new RegExp('(' + MONTH + ')\\s*(\\d{1,2}),?\\s*(\\d{4})', 'i')))) { mo = MON[m[1].slice(0, 3).toLowerCase()]; d = +m[2]; y = +m[3]; }
    else if ((m = t.match(new RegExp('(\\d{1,2})\\s*(' + MONTH + '),?\\s*(\\d{4})', 'i')))) { d = +m[1]; mo = MON[m[2].slice(0, 3).toLowerCase()]; y = +m[3]; }
    else if ((m = t.match(/(\d{4})-(\d{2})-(\d{2})/))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else if ((m = t.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/))) { mo = +m[1]; d = +m[2]; y = +m[3]; if (y < 100) y += 2000; if (mo > 12) { var x = mo; mo = d; d = x; } }
    if (!mo || !d || !y || mo > 12 || d > 31) return '';
    var ymd = y + '-' + (mo < 10 ? '0' : '') + mo + '-' + (d < 10 ? '0' : '') + d;
    return today && ymd > today ? '' : ymd;
  }
  function parseShot(text, accounts, today) {
    var raw = String(text || ''), lines = raw.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean), i, amount = null, sure = false;
    for (i = 0; i < lines.length && amount === null; i++) {
      if (!SHOT_AMT.test(lines[i]) || SHOT_NOT.test(lines[i])) continue;
      var v = lineAmount(lines, i); if (v !== null && v > 0) { amount = v; sure = true; }
    }
    if (amount === null) for (i = 0; i < lines.length && amount === null; i++) {
      if (SHOT_NOT.test(lines[i]) || !/₱|PHP|\bP\s?\d/i.test(lines[i])) continue;
      var a = amounts(lines[i]); if (a.length && a[0].v > 0) amount = a[0].v;
    }
    var low = raw.toLowerCase(), account = '';
    (accounts || []).forEach(function (n) { var at = low.indexOf(String(n).toLowerCase()); if (n && at >= 0 && (!account || at < low.indexOf(account.toLowerCase()))) account = n; });
    var isIn = IN_WORDS.test(raw) && !/you\s*sent|transfer\s*to|paid\s*to|sent\s*to/i.test(raw);
    if (!IN_WORDS.test(raw) && !OUT_WORDS.test(raw)) isIn = false;
    var who = '', wm;
    for (i = 0; i < lines.length && !who; i++) {
      if ((wm = lines[i].match(/^(?:sent\s*to|send\s*to|transfer\s*to|paid\s*to|to|recipient|merchant|from|sender|received\s*from)\b\s*:?\s*(.*)$/i))) {
        who = (wm[1] || lines[i + 1] || '').replace(/[^A-Za-z .'&-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
      }
    }
    if (!who && (wm = raw.match(/\b(?:from|to)\s+([A-Z][A-Za-z.'&-]+(?:\s+[A-Z][A-Za-z.'&-]*){0,3})/))) who = wm[1].trim();
    return { amount: amount, sure: sure, dir: isIn ? 'in' : 'out', account: account, date: shotDate(raw, today), who: who, category: isIn ? '' : guessCategory(raw) };
  }

  // A screenshot of a bank app's transaction history: many rows, each a name, maybe a date, and an amount.
  var REL = /^(today|yesterday)\b/i;
  function histDate(line, today) {
    var t = String(line), m, mo, d, y;
    if (REL.test(t)) { var base = new Date(today + 'T12:00:00'); if (/yesterday/i.test(t)) base.setDate(base.getDate() - 1); return base.toISOString().slice(0, 10); }
    var full = shotDate(t, today); if (full) return full;
    if ((m = t.match(new RegExp('\\b(' + MONTH + ')\\s*(\\d{1,2})\\b', 'i')))) { mo = MON[m[1].slice(0, 3).toLowerCase()]; d = +m[2]; }
    else if ((m = t.match(new RegExp('\\b(\\d{1,2})\\s*(' + MONTH + ')', 'i')))) { d = +m[1]; mo = MON[m[2].slice(0, 3).toLowerCase()]; }
    else if ((m = t.match(/\b(\d{1,2})\/(\d{1,2})\b(?!\/)/))) { mo = +m[1]; d = +m[2]; }
    if (!mo || !d || mo > 12 || d > 31) return '';
    y = +today.slice(0, 4); var ymd = y + '-' + (mo < 10 ? '0' : '') + mo + '-' + (d < 10 ? '0' : '') + d;
    return ymd > today ? (y - 1) + ymd.slice(4) : ymd;
  }
  var HIST_NOT = /balance|available|limit|points|rewards|cashback|ref(?:erence)?\b|ref\.|no\.|account\s*no|otp|pin\b|interest\s*rate|see\s*all|view\s*all/i;
  function parseHistory(text, today) {
    var lines = String(text || '').split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean), out = [], cur = '', prev = '';
    lines.forEach(function (line) {
      var dt = histDate(line, today);
      var money = amounts(line).filter(function (a) { var seg = line.slice(a.start, a.end); return /₱|PHP|\bP\s?\d/i.test(seg) || /\.\d{2}\b/.test(seg); });
      if (!money.length || HIST_NOT.test(line)) { if (dt) cur = dt; var bare = line.replace(/[^A-Za-z]/g, ''); if (bare.length >= 3 && !dt && !HIST_NOT.test(line)) prev = line; else if (dt && line.replace(/[^A-Za-z]/g, '').length < 12) prev = prev; return; }
      var a = money[money.length - 1], before = line.slice(Math.max(0, a.start - 2), a.start);
      var name = (line.slice(0, a.start) + ' ' + line.slice(a.end)).replace(/[-+−–]\s*$/, '').replace(/\s+/g, ' ').trim();
      if (dt) name = name.replace(new RegExp('\\b(?:' + MONTH + ')\\s*\\d{1,2}(?:,?\\s*\\d{4})?|\\d{1,2}:\\d{2}\\s*(?:am|pm)?|today|yesterday', 'gi'), '').trim();
      if (name.replace(/[^A-Za-z]/g, '').length < 3) name = prev;
      var isIn = /\+\s*$/.test(before) || /\+\s*(₱|PHP|P)?\s*$/.test(line.slice(0, a.start)) || /received|cash\s*in|credited|deposit|refund|incoming/i.test(name);
      out.push({ what: (name || 'Payment').replace(/[^A-Za-z0-9 .'&@-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50), amount: a.v, dir: isIn ? 'in' : 'out', date: dt || cur });
      prev = '';
    });
    return out;
  }

  var IponScan = { parseReceipt: parseReceipt, parseList: parseList, parseShot: parseShot, parseHistory: parseHistory, guessCategory: guessCategory };
  if (typeof window !== 'undefined') window.IponScan = IponScan;
  if (typeof module !== 'undefined') module.exports = IponScan;
})();
