// Ipon scan helpers: parse messy iPhone Live Text (receipts + handwritten lists).
// Plain browser script; also requirable from Node for tests.
(function () {
  // Order matters: first matching rule wins, so specific rules come first.
  var RULES = [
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

  var IponScan = { parseReceipt: parseReceipt, parseList: parseList, guessCategory: guessCategory };
  if (typeof window !== 'undefined') window.IponScan = IponScan;
  if (typeof module !== 'undefined') module.exports = IponScan;
})();
