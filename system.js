/* ============================================================
   بيت الشفاء — سيستم العيادة (محلي بالكامل، IndexedDB)
   شاشة واحدة: خدمات + كمية → مريض → عيادة/ويب سايت → تم
   ============================================================ */
(function () {
  'use strict';
  window.addEventListener('error', function (ev) {
    var b = document.getElementById('jsErr');
    if (b) { b.hidden = false; b.textContent = 'خطأ في التشغيل: ' + ((ev && ev.message) || 'غير معروف') + ' — ابعت السكرين ده.'; }
  });
  window.addEventListener('unhandledrejection', function (ev) {
    var b = document.getElementById('jsErr');
    if (b) { b.hidden = false; b.textContent = 'خطأ في التشغيل: ' + ((ev && ev.reason && (ev.reason.message || ev.reason)) || 'غير معروف'); }
  });

  var DB_NAME = 'bayt_clinic';
  var DB_VER = 2;
  var db = null;

  function $(id) { return document.getElementById(id); }
  function n2(x) { return String(x); }
  function money(n) { return (Math.round((+n || 0) * 100) / 100).toLocaleString('en-US'); }
  function pad(n, w) { var s = String(n); while (s.length < w) s = '0' + s; return s; }
  function todayKey(d) { d = d || new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1, 2) + '-' + pad(d.getDate(), 2); }
  function nowStamp() { var d = new Date(); return todayKey(d) + ' ' + pad(d.getHours(), 2) + ':' + pad(d.getMinutes(), 2); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /* نوع الفاتورة: عيادة / ويب سايت (بيقرا «موقع» القديم كمان) */
  function srcOf(s) { s = String(s == null ? '' : s); return s === 'موقع' ? 'ويب سايت' : s; }
  function isSite(s) { return srcOf(s) === 'ويب سايت'; }

  function normAr(s) {
    return String(s == null ? '' : s)
      .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ').trim().toLowerCase();
  }

  window.addEventListener('error', function (e) { document.title = 'ERR ' + (e.message || 'unknown'); });

  /* ---------- DB ---------- */
  function openDB() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = function (e) {
        var d = e.target.result;
        if (!d.objectStoreNames.contains('patients')) {
          var p = d.createObjectStore('patients', { keyPath: 'id' });
          p.createIndex('code', 'code', { unique: true });
          p.createIndex('nameKey', 'nameKey', { unique: false });
          p.createIndex('phone', 'phone', { unique: false });
        }
        if (!d.objectStoreNames.contains('visits')) {
          var v = d.createObjectStore('visits', { keyPath: 'id' });
          v.createIndex('patientId', 'patientId', { unique: false });
          v.createIndex('date', 'date', { unique: false });
        }
        if (!d.objectStoreNames.contains('services')) d.createObjectStore('services', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'k' });
      };
      req.onsuccess = function () { db = req.result; resolve(db); };
      req.onerror = function () { reject(req.error); };
    });
  }
  function tx(store, mode) { return db.transaction(store, mode || 'readonly').objectStore(store); }
  function reqP(r) { return new Promise(function (res, rej) { r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; }); }
  function getAll(store) { return reqP(tx(store).getAll()); }
  function put(store, obj) { return reqP(tx(store, 'readwrite').put(obj)); }
  function del(store, key) { return reqP(tx(store, 'readwrite').delete(key)); }
  function getMeta(k) { return reqP(tx('meta').get(k)); }
  function setMeta(k, v) { return put('meta', { k: k, v: v }); }

  function nextSeq(name) {
    return new Promise(function (resolve, reject) {
      var t = db.transaction('meta', 'readwrite');
      var s = t.objectStore('meta');
      var g = s.get(name);
      var val = 1;
      g.onsuccess = function () { val = (g.result && g.result.v ? g.result.v : 0) + 1; s.put({ k: name, v: val }); };
      t.oncomplete = function () { resolve(val); };
      t.onerror = function () { reject(t.error); };
    });
  }

  /* ---------- خدمات ---------- */
  var DEFAULT_SERVICES = [
    { name: 'كشف عام', price: 100 },
    { name: 'متابعة سكر وضغط', price: 100 },
    { name: 'الجهاز الهضمي والقولون والكبد', price: 100 },
    { name: 'الزيارات المنزلية', price: 150 }
  ];

  function loadServices() {
    return getAll('services').then(function (list) {
      if (list.length) return list.sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
      var out = [];
      return DEFAULT_SERVICES.reduce(function (p, s, i) {
        var obj = { id: 'sv_' + i + '_' + Date.now(), name: s.name, price: s.price, order: i };
        out.push(obj);
        return p.then(function () { return put('services', obj); });
      }, Promise.resolve()).then(function () { return out; });
    });
  }

  /* ---------- مرضى ---------- */
  function makePatient(data) {
    return nextSeq('patientSeq').then(function (n) {
      var p = {
        id: 'pt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        code: 'P-' + pad(n, 5),
        name: data.name, nameKey: normAr(data.name),
        phone: (data.phone || '').replace(/\D/g, ''),
        age: data.age || '', address: data.address || '',
        staff: !!data.staff,
        createdAt: nowStamp(), firstVisit: '', lastVisit: '', visitsCount: 0
      };
      return put('patients', p).then(function () { return p; });
    });
  }
  function getPatientByCode(code) { return reqP(tx('patients').index('code').get(String(code || '').trim().toUpperCase())); }
  function getPatientById(id) { return reqP(tx('patients').get(id)); }
  function searchPatients(q) {
    var key = normAr(q);
    if (!key) return Promise.resolve([]);
    var digits = String(q || '').replace(/\D/g, '');
    return getAll('patients').then(function (all) {
      return all.filter(function (p) {
        if (p.nameKey.indexOf(key) >= 0) return true;
        if (digits.length >= 4 && p.phone && p.phone.indexOf(digits) >= 0) return true;
        if (String(p.code).toUpperCase() === String(q).trim().toUpperCase()) return true;
        return false;
      }).sort(function (a, b) {
        var ab = a.nameKey.indexOf(key) === 0 ? 0 : 1, bb = b.nameKey.indexOf(key) === 0 ? 0 : 1;
        if (ab !== bb) return ab - bb;
        return (b.lastVisit || '').localeCompare(a.lastVisit || '');
      }).slice(0, 12);
    });
  }

  /* ---------- زيارات ---------- */
  function addVisit(patient, data) {
    var subtotal = 0;
    data.items.forEach(function (it) { subtotal += (+it.price || 0) * (+it.qty || 0); });
    var adj = Math.round((+data.adjAmount || 0) * 100) / 100;
    var total = Math.max(0, subtotal + adj);
    var paid = data.paid == null ? total : Math.min(+data.paid, total);
    var v = {
      id: 'v_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      patientId: patient.id, patientCode: patient.code, name: patient.name, phone: patient.phone || '',
      by: (CURRENT && CURRENT.username) || 'غير معروف',
      date: todayKey(), at: nowStamp(),
      source: data.source,
      items: data.items,
      subtotal: subtotal, adj: adj, adjKind: data.adjKind || '', adjReason: data.adjReason || '',
      total: total, paid: paid,
      due: Math.max(0, total - paid),
      method: data.method || 'كاش'
    };
    return put('visits', v).then(function () {
      patient.visitsCount = (+patient.visitsCount || 0) + 1;
      patient.lastVisit = v.date;
      if (!patient.firstVisit) patient.firstVisit = v.date;
      return put('patients', patient);
    }).then(function () { return v; });
  }
  function visitsBetween(from, to) {
    return getAll('visits').then(function (all) {
      return all.filter(function (v) { return v.date >= from && v.date <= to; })
        .sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
    });
  }
  function visitsByPatient(pid) {
    return getAll('visits').then(function (all) {
      return all.filter(function (v) { return v.patientId === pid; })
        .sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
    });
  }

  /* ---------- حالة الشاشة ---------- */
  var state = {
    services: [], qty: {}, patient: null, mode: 'lookup', source: '', paid: null,
    payMethod: 'كاش', adjKind: 'none', adjMode: 'amount', adjValue: 0, adjReason: '',
    suggestTimer: null, lastVisit: null
  };

  function grandTotal() {
    var t = 0;
    state.services.forEach(function (s) { t += (+s.price || 0) * (+state.qty[s.id] || 0); });
    return t;
  }

  function renderServices() {
    var box = $('svcList');
    if (!state.services.length) { box.innerHTML = '<p class="muted">مفيش خدمات — اضغط «+ إضافة خدمة جديدة».</p>'; return; }
    box.innerHTML = state.services.map(function (s) {
      var q = +state.qty[s.id] || 0;
      return '<div class="svc-row' + (q > 0 ? ' on' : '') + '" data-id="' + esc(s.id) + '" title="اضغط لإضافة الخدمة">' +
        '<div class="sico">🩺</div>' +
        '<div class="sinfo"><div class="nm">' + esc(s.name) + '</div><div class="pr">' + money(s.price) + ' ج.م</div></div>' +
        (q > 0 ? '<div class="cnt">×' + q + '</div>' : '') +
        '</div>';
    }).join('');
    Array.prototype.forEach.call(box.querySelectorAll('.svc-row'), function (row) {
      row.addEventListener('click', function () {
        var id = row.getAttribute('data-id');
        state.qty[id] = (+state.qty[id] || 0) + 1;
        renderServices();
        updateTotal();
      });
    });
    updateTotal();
    renderSummary();
  }

  function adjAmount() {
    var sub = grandTotal();
    var kind = $('adjKind') ? $('adjKind').value : 'none';
    if (kind === 'none') { return 0; }
    var val = +($('adjValue') ? $('adjValue').value : 0) || 0;
    if (val <= 0) { return 0; }
    var mode = $('adjMode') ? $('adjMode').value : 'amount';
    var amt = (mode === 'percent') ? Math.round(sub * val) / 100 : val;
    amt = Math.round(amt * 100) / 100;
    if (kind === 'discount') { return -Math.min(amt, sub); }
    return amt;
  }

  function finalTotal() { return Math.max(0, Math.round((grandTotal() + adjAmount()) * 100) / 100); }

  function paidValue() {
    var el = $('paidIn');
    var t = finalTotal();
    if (!el) { return t; }
    var raw = String(el.value || '').trim();
    if (raw === '') { return t; }
    var n = +raw;
    if (isNaN(n) || n < 0) { return t; }
    return Math.min(n, t);
  }

  function updateTotal() {
    var sub = grandTotal(), adj = adjAmount(), t = finalTotal();
    $('grandTotal').textContent = money(t) + ' ج.م';
    var pin = $('paidIn');
    if (pin) { pin.placeholder = money(t); if (pin.value !== '' && (+pin.value || 0) > t) { pin.value = t; } }
    if ($('adjLine')) {
      if (adj !== 0) {
        var kind = $('adjKind').value;
        var lbl = (kind === 'discount' ? 'خصم' : 'زيادة');
        if ($('adjMode').value === 'percent') { lbl += ' ' + (+$('adjValue').value || 0) + '%'; }
        $('adjLine').hidden = false;
        $('adjLabel').textContent = lbl + ' (قبل: ' + money(sub) + ' ج.م)';
        $('adjAmount').textContent = (adj < 0 ? '− ' : '+ ') + money(Math.abs(adj)) + ' ج.م';
        $('adjAmount').className = adj < 0 ? 'minus' : 'plus';
      } else { $('adjLine').hidden = true; }
    }
    var paid = paidValue(), due = Math.max(0, t - paid);
    state.paid = paid;
    if ($('dueOut')) {
      $('dueOut').textContent = money(due) + ' ج.م';
      $('dueOut').className = due > 0 ? '' : 'zero';
    }
    renderSummary();
  }

  function showToast(msg) {
    var el = $('toast');
    if (!el) { return; }
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () { el.hidden = true; }, 3200);
  }

  function renderSummary() {
    var box = $('sumLines');
    if (!box) { return; }
    var lines = state.services.filter(function (s) { return (+state.qty[s.id] || 0) > 0; });
    if (!lines.length) { box.className = 'muted'; box.innerHTML = 'اضغط على الخدمة اللي فوق وهي هتتضاف هنا.'; return; }
    box.className = '';
    box.innerHTML = lines.map(function (s) {
      var q = +state.qty[s.id] || 0;
      return '<div class="sumline">' +
        '<span class="sname">' + esc(s.name) + '</span>' +
        '<span class="sqty"><button class="mini" data-sum="minus" data-id="' + esc(s.id) + '">−</button>' +
        '<b>' + q + '</b>' +
        '<button class="mini" data-sum="plus" data-id="' + esc(s.id) + '">+</button></span>' +
        '<span class="stot">' + money((+s.price || 0) * q) + ' ج.م</span>' +
        '<button class="ghost" data-sum="del" data-id="' + esc(s.id) + '" style="padding:5px 10px;font-size:.8rem;color:#c0392b">مسح</button>' +
        '</div>';
    }).join('');
    Array.prototype.forEach.call(box.querySelectorAll('[data-sum]'), function (b) {
      b.onclick = function (e) {
        e.stopPropagation();
        var id = b.getAttribute('data-id'), act = b.getAttribute('data-sum');
        var q = +state.qty[id] || 0;
        if (act === 'plus') { state.qty[id] = q + 1; }
        else if (act === 'minus') { state.qty[id] = Math.max(0, q - 1); }
        else if (act === 'del') { state.qty[id] = 0; }
        renderServices();
        updateTotal();
      };
    });
  }

  /* ---------- إعدادات الخدمات ---------- */
  function renderSvcSettings() {
    var box = $('svcSettings');
    if (!box) { return; }
    if (!state.services.length) { box.innerHTML = '<p class="muted">مفيش خدمات.</p>'; return; }
    box.innerHTML = '<table><thead><tr><th>الخدمة</th><th>السعر</th><th></th></tr></thead><tbody>' +
      state.services.map(function (s) {
        return '<tr><td><strong>' + esc(s.name) + '</strong></td><td>' + money(s.price) + ' ج.م</td>' +
          '<td style="text-align:left"><button class="ghost" data-edit="' + esc(s.id) + '" style="padding:6px 12px;font-size:.8rem">تعديل</button> ' +
          '<button class="ghost" data-del="' + esc(s.id) + '" style="padding:6px 12px;font-size:.8rem;color:#c0392b">حذف</button></td></tr>';
      }).join('') + '</tbody></table>';
    Array.prototype.forEach.call(box.querySelectorAll('[data-edit]'), function (b) {
      b.onclick = function () { editService(b.getAttribute('data-edit')); };
    });
    Array.prototype.forEach.call(box.querySelectorAll('[data-del]'), function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-del');
        var s = state.services.filter(function (x) { return x.id === id; })[0];
        if (!s) { return; }
        if (!confirm('تحذف «' + s.name + '»؟ الخدمة هتختفي من القايمة، والزيارات القديمة مش هتتأثر.')) { return; }
        del('services', id).then(function () {
          state.services = state.services.filter(function (x) { return x.id !== id; });
          delete state.qty[id];
          renderServices(); renderSvcSettings();
        });
      };
    });
  }

  function editService(id) {
    var s = state.services.filter(function (x) { return x.id === id; })[0];
    if (!s) return;
    var name = prompt('اسم الخدمة', s.name); if (name === null) return;
    var price = prompt('السعر', s.price); if (price === null) return;
    s.name = name.trim() || s.name;
    s.price = +price || 0;
    put('services', s).then(function () { renderServices(); renderSvcSettings(); });
  }

  /* ---------- المريض ---------- */
  function showSuggest(list) {
    var box = $('suggest');
    if (!list.length) {
      box.innerHTML = '<button class="ghost" id="newPtBtn">+ مريض جديد</button>';
      $('newPtBtn').onclick = function () { state.mode = 'new'; state.patient = null; $('newPatientBox').hidden = false; $('patientNote').textContent = 'مريض جديد — اكمل العنوان وهل من العاملين.'; $('pPhone').focus(); };
      if (state.mode !== 'new') $('patientNote').textContent = '';
      return;
    }
    box.innerHTML = '<table><tbody>' + list.map(function (p) {
      return '<tr class="hit" data-id="' + esc(p.id) + '"><td><span class="pill">' + esc(p.code) + '</span></td><td>' + esc(p.name) +
        '<div class="muted">' + esc(p.phone || '—') + ' · ' + (p.visitsCount || 0) + ' زيارة</div></td></tr>';
    }).join('') + '</tbody></table>';
    Array.prototype.forEach.call(box.querySelectorAll('tr.hit'), function (tr) {
      tr.addEventListener('click', function () { pickPatient(tr.getAttribute('data-id')); });
    });
  }

  function pickPatient(id) {
    getPatientById(id).then(function (p) {
      if (!p) return;
      state.patient = p; state.mode = 'old';
      $('pName').value = p.name;
      if ($('pNameView')) { $('pNameView').value = p.name; }
      $('pPhone').value = p.phone || '';
      $('pAge').value = p.age || '';
      $('suggest').innerHTML = '';
      $('newPatientBox').hidden = true;
      $('patientNote').innerHTML = 'عميل قديم: <span class="pill">' + esc(p.code) + '</span> · ' + (p.visitsCount || 0) + ' زيارة · آخر زيارة ' + esc(p.lastVisit || '—');
    });
  }

  function resetExtras() {
    if ($('paidIn')) { $('paidIn').value = ''; }
    if ($('payMethod')) { $('payMethod').value = 'كاش'; }
    if ($('adjKind')) { $('adjKind').value = 'none'; }
    if ($('adjMode')) { $('adjMode').value = 'amount'; }
    if ($('adjValue')) { $('adjValue').value = ''; }
    if ($('adjReason')) { $('adjReason').value = ''; }
    state.payMethod = 'كاش'; state.adjKind = 'none'; state.adjValue = 0; state.adjReason = '';
    if ($('adjLine')) { $('adjLine').hidden = true; }
  }

  function resetPatient() {
    state.patient = null; state.mode = 'lookup';
    $('pName').value = ''; $('pPhone').value = ''; $('pAge').value = ''; $('pAddr').value = '';
    if ($('pNameView')) { $('pNameView').value = ''; }
    if ($('visitDetail')) { $('visitDetail').hidden = true; }
    $('pStaff').checked = false;
    $('suggest').innerHTML = ''; $('newPatientBox').hidden = true; $('patientNote').textContent = '';
  }

  /* ---------- مريض جديد (مربع) ---------- */
  function openNewPatient() {
    $('npName').value = ''; $('npPhone').value = ''; $('npAge').value = '';
    $('npErr').hidden = true;
    $('npModal').hidden = false;
    setTimeout(function () { $('npName').focus(); }, 60);
  }

  function saveNewPatient() {
    var name = ($('npName').value || '').trim();
    var phone = ($('npPhone').value || '').trim();
    var age = ($('npAge').value || '').trim();
    var err = $('npErr'); err.hidden = true;
    if (name.length < 3) { err.textContent = 'اكتب اسم المريض (٣ حروف على الأقل).'; err.hidden = false; $('npName').focus(); return; }
    if (phone.replace(/\D/g, '').length < 8) { err.textContent = 'اكتب رقم تليفون صحيح.'; err.hidden = false; $('npPhone').focus(); return; }
    var btn = $('npSave'); btn.disabled = true; btn.textContent = 'جارٍ الإضافة…';
    var done = function () { btn.disabled = false; btn.textContent = 'إضافة'; };
    makePatient({ name: name, phone: phone, age: age, address: '', staff: false }).then(function (p) {
      done();
      $('npModal').hidden = true;
      state.patient = p; state.mode = 'old';
      $('pName').value = p.name;
      if ($('pNameView')) { $('pNameView').value = p.name; }
      $('pPhone').value = p.phone || '';
      $('pAge').value = p.age || '';
      $('suggest').innerHTML = '';
      $('newPatientBox').hidden = true;
      $('patientNote').innerHTML = 'مريض جديد اتسجل: <span class="pill">' + esc(p.code) + '</span> — البيانات اتملت تحت.';
      refreshAll();
    }).catch(function (e) {
      done();
      err.textContent = 'خطأ في الإضافة: ' + (e && e.message ? e.message : e);
      err.hidden = false;
    });
  }

  /* ---------- الحالة ---------- */
  function setSource(v) {
    state.source = v;
    $('srcClinic').classList.toggle('on', v === 'عيادة');
    $('srcSite').classList.toggle('on', isSite(v));
    Array.prototype.forEach.call(document.querySelectorAll('#sourceBox input'), function (r) { r.checked = (r.value === v); });
  }

  /* ---------- الحفظ ---------- */
  function save() {
    var err = $('mainErr'); err.hidden = true;
    var items = state.services.filter(function (s) { return (+state.qty[s.id] || 0) > 0; })
      .map(function (s) { return { name: s.name, price: +s.price || 0, qty: +state.qty[s.id] }; });
    if (!items.length) { err.textContent = 'اختار خدمة وكمية الأول.'; err.hidden = false; return; }
    if (!state.source) { err.textContent = 'اختار نوع الفاتورة: عيادة ولا ويب سايت.'; err.hidden = false; return; }

    var name = ($('pName').value || '').trim();
    if (!state.patient) {
      if (name.length < 3) { err.textContent = 'اكتب اسم المريض.'; err.hidden = false; return; }
      if (state.mode !== 'new') {
        /* اسم جديد — نطلب تأكيد الإضافة */
        searchPatients(name).then(function (list) {
          if (list.length) { showSuggest(list); err.textContent = 'في مريض بالاسم ده — دوس عليه من القايمة فوق، أو دوس «+ مريض جديد» لو شخص تاني.'; err.hidden = false; return; }
          state.mode = 'new'; $('newPatientBox').hidden = false;
          err.textContent = 'مريض جديد — اكمل البيانات (العنوان/العاملين) ودوس «تسجيل الزيارة والمبلغ» تاني.';
          err.hidden = false;
        });
        return;
      }
    }

    var doSave = function (patient) {
      addVisit(patient, {
        items: items, source: state.source, paid: paidValue(),
        method: ($('payMethod') ? $('payMethod').value : 'كاش'),
        adjAmount: adjAmount(),
        adjKind: ($('adjKind') && $('adjKind').value !== 'none') ? $('adjKind').value : '',
        adjReason: ($('adjReason') ? String($('adjReason').value || '').trim() : '')
      }).then(function (v) {
        state.lastVisit = v;
        renderReceipt(v, patient);
        $('receiptCard').hidden = false;
        state.qty = {}; state.paid = null;
        resetExtras();
        resetPatient(); setSource('');
        updateTotal();
        renderServices(); refreshAll();
        $('receiptCard').scrollIntoView({ block: 'start', behavior: 'smooth' });
        showToast('اتسجلت الزيارة ✓ — جاهز للزيارة اللي بعدها');
      }).catch(function (e) { err.textContent = 'خطأ في الحفظ: ' + e; err.hidden = false; });
    };

    if (state.patient) { doSave(state.patient); return; }
    makePatient({
      name: name,
      phone: $('pPhone').value,
      age: $('pAge').value,
      address: $('pAddr').value,
      staff: $('pStaff').checked
    }).then(doSave).catch(function (e) { err.textContent = 'خطأ في إضافة المريض: ' + e; err.hidden = false; });
  }

  function renderReceipt(v, p) {
    var lines = v.items.map(function (it) {
      return '<div class="r-row"><span>' + esc(it.name) + ' × ' + it.qty + '</span><span>' + money(it.price * it.qty) + ' ج.م</span></div>';
    }).join('');
    $('receiptBox').innerHTML =
      '<div class="r-head">عيادة بيت الشفاء</div>' +
      '<div class="r-head" style="font-size:.8rem;font-weight:700">د. هشام أحمد عبدالنعيم</div>' +
      '<div class="r-sep"></div>' +
      '<div class="r-row"><span>التاريخ</span><span>' + esc(v.at) + '</span></div>' +
      '<div class="r-row"><span>كود المريض</span><span>' + esc(p.code) + '</span></div>' +
      '<div class="r-row"><span>الاسم</span><span>' + esc(p.name) + '</span></div>' +
      '<div class="r-sep"></div>' + lines +
      '<div class="r-sep"></div>' +
      '<div class="r-row"><span><strong>الإجمالي</strong></span><span><strong>' + money(v.total) + ' ج.م</strong></span></div>' +
      (+v.adj ? '<div class="r-row"><span>' + (v.adj < 0 ? 'خصم' : 'زيادة') + (v.adjReason ? ' — ' + esc(v.adjReason) : '') + '</span><span>' + (v.adj < 0 ? '− ' : '+ ') + money(Math.abs(v.adj)) + ' ج.م</span></div>' : '') +
      '<div class="r-row"><span>طريقة الدفع</span><span>' + esc(v.method || 'كاش') + '</span></div>' +
      '<div class="r-row"><span>المدفوع</span><span>' + money(v.paid) + ' ج.م</span></div>' +
      '<div class="r-row"><span>المتبقي</span><span>' + money(v.due) + ' ج.م</span></div>' +
      '<div class="r-row"><span>نوع الفاتورة</span><span>' + esc(srcOf(v.source)) + '</span></div>' +
      '<div class="r-sep"></div><div class="r-head" style="font-size:.8rem">شكرًا — نتمنى لك الشفاء</div>';
  }

  function renderByUser(list) {
    var box = $('byUser');
    if (!box) { return; }
    if (!list || !list.length) { box.innerHTML = '<p class="muted">مفيش بيانات في الفترة دي.</p>'; return; }
    var map = {};
    list.forEach(function (v) {
      var k = v.by || 'غير معروف';
      map[k] = map[k] || { n: 0, sum: 0 };
      map[k].n += 1; map[k].sum += +v.total || 0;
    });
    var rows = Object.keys(map).map(function (k) { return { name: k, n: map[k].n, sum: map[k].sum }; })
      .sort(function (a, b) { return b.sum - a.sum; });
    box.innerHTML = '<table><thead><tr><th>المستخدم</th><th>عدد الحالات</th><th>الإجمالي</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td><strong>' + esc(r.name) + '</strong></td><td>' + r.n + '</td><td><strong>' + money(r.sum) + ' ج.م</strong></td></tr>';
      }).join('') + '</tbody></table>';
  }

  /* ---------- زيارات النهاردة ---------- */
  function renderToday() {
    Promise.all([visitsBetween(todayKey(), todayKey()), getAll('patients')]).then(function (res) {
      var all = res[0], pmap = {};
      res[1].forEach(function (p) { pmap[p.id] = p; });
      var total = 0, paid = 0;
      all.forEach(function (v) { total += +v.total || 0; paid += (v.paid == null ? (+v.total || 0) : +v.paid || 0); });
      $('todayStats').innerHTML = 'عدد الحالات: <strong>' + all.length + '</strong> · إجمالي: <strong>' + money(total) + ' ج.م</strong>' +
        ' · محصّل: <strong>' + money(paid) + ' ج.م</strong> · متبقي: <strong>' + money(Math.max(0, total - paid)) + ' ج.م</strong>';
      var q = normAr(($('todaySearch') ? $('todaySearch').value : '') || '');
      var list = q ? all.filter(function (v) {
        return normAr(v.name || '').indexOf(q) >= 0 || normAr(v.patientCode || '').indexOf(q) >= 0 || String(v.phone || '').indexOf(q) >= 0;
      }) : all;
      if (!all.length) { $('todayList').innerHTML = '<p class="muted">مفيش زيارات النهاردة.</p>'; return; }
      if (!list.length) { $('todayList').innerHTML = '<p class="muted">مفيش نتايج في زيارات النهاردة.</p>'; return; }
      $('todayList').innerHTML = '<div class="tscroll"><table><thead><tr><th>الوقت</th><th>الكود</th><th>الاسم</th><th>الهاتف</th><th>الخدمات</th><th>نوع الفاتورة</th><th>بواسطة</th><th>الإجمالي</th><th>المدفوع</th><th>المتبقي</th><th></th></tr></thead><tbody>' +
        list.map(function (v) {
          var s = (v.items || []).map(function (i) { return i.name + (i.qty > 1 ? ' ×' + i.qty : ''); }).join(' + ');
          var pd = (v.paid == null ? (+v.total || 0) : +v.paid || 0);
          var du = Math.max(0, (+v.total || 0) - pd);
          return '<tr><td class="muted">' + esc(String(v.at).slice(11)) + '</td><td><span class="pill">' + esc(v.patientCode) + '</span></td>' +
            '<td><strong>' + esc(v.name) + '</strong></td><td class="muted" dir="ltr">' + esc(v.phone || (pmap[v.patientId] && pmap[v.patientId].phone) || '—') + '</td><td class="muted">' + esc(s) + '</td>' +
            '<td><span class="pill' + (isSite(v.source) ? ' site' : '') + '">' + esc(srcOf(v.source)) + '</span></td>' +
            '<td class="muted">' + esc(v.by || 'غير معروف') + '</td>' +
            '<td><strong>' + money(v.total) + '</strong></td>' +
            '<td>' + money(pd) + '<div class="muted" style="font-size:.72rem">' + esc(v.method || 'كاش') + '</div></td>' +
            '<td class="due' + (du > 0 ? '' : ' zero') + '">' + money(du) + '</td>' +
            '<td style="text-align:left"><button class="ghost" data-visit="' + esc(v.id) + '" style="padding:6px 11px;font-size:.76rem">عرض التفاصيل</button></td></tr>';
        }).join('') + '</tbody></table></div>';
      Array.prototype.forEach.call($('todayList').querySelectorAll('[data-visit]'), function (b) {
        b.onclick = function () { showVisitDetail(b.getAttribute('data-visit')); };
      });
    });
  }

  function showVisitDetail(id) {
    var box = $('visitDetail');
    if (!box) { return; }
    reqP(tx('visits').get(id)).then(function (v) {
      if (!v) { return; }
      var items = (v.items || []).map(function (i) { return i.name + (i.qty > 1 ? ' ×' + i.qty : '') + ' — ' + money((+i.price || 0) * (+i.qty || 0)) + ' ج.م'; }).join('<br>');
      box.hidden = false;
      box.innerHTML = '<div class="card" style="margin:0"><div class="hd"><span class="ico">🧾</span> تفاصيل الزيارة</div><div class="bd">' +
        '<div class="kv"><span class="muted">الكود</span><span><span class="pill">' + esc(v.patientCode) + '</span></span></div>' +
        '<div class="kv"><span class="muted">الاسم</span><span><strong>' + esc(v.name) + '</strong></span></div>' +
        '<div class="kv"><span class="muted">الهاتف</span><span dir="ltr">' + esc(v.phone || '—') + '</span></div>' +
        '<div class="kv"><span class="muted">الوقت</span><span>' + esc(String(v.at).replace('T', ' ').slice(0, 16)) + '</span></div>' +
        '<div class="kv"><span class="muted">نوع الفاتورة</span><span><span class="pill' + (isSite(v.source) ? ' site' : '') + '">' + esc(srcOf(v.source)) + '</span></span></div>' +
        '<div class="kv" style="display:block"><div class="muted" style="margin-bottom:4px">الخدمات</div><div>' + items + '</div></div>' +
        '<div class="kv"><span class="muted">الإجمالي</span><span><strong>' + money(v.total) + ' ج.م</strong></span></div>' +
        '<div class="kv"><span class="muted">بواسطة</span><span>' + esc(v.by || 'غير معروف') + '</span></div>' +
        (+v.adj ? '<div class="kv"><span class="muted">' + (v.adj < 0 ? 'خصم' : 'زيادة') + (v.adjReason ? ' (' + esc(v.adjReason) + ')' : '') + '</span><span>' + (v.adj < 0 ? '− ' : '+ ') + money(Math.abs(v.adj)) + ' ج.م</span></div>' : '') +
        '<div class="kv"><span class="muted">طريقة الدفع</span><span>' + esc(v.method || 'كاش') + '</span></div>' +
        '<div class="kv"><span class="muted">المدفوع</span><span>' + money(v.paid == null ? v.total : v.paid) + ' ج.م</span></div>' +
        '<div class="kv"><span class="muted">المتبقي</span><span><strong>' + money(Math.max(0, (+v.total || 0) - (v.paid == null ? (+v.total || 0) : +v.paid || 0))) + ' ج.م</strong></span></div>' +
        '</div></div>';
    });
  }

  /* ---------- فلوس ---------- */
  function renderMoney() {
    var from = $('mFrom').value || todayKey();
    var to = $('mTo').value || from;
    visitsBetween(from, to).then(function (list) {
      var total = 0, paid = 0, due = 0, bySvc = {}, clinic = 0, site = 0, byPay = {};
      list.forEach(function (v) {
        var t = +v.total || 0, p = +v.paid || 0;
        total += t; paid += p; due += Math.max(0, t - p);
        var mk = v.method || 'كاش';
        if (!byPay[mk]) { byPay[mk] = { n: 0, sum: 0 }; }
        byPay[mk].n += 1; byPay[mk].sum += p;
        if (isSite(v.source)) site++; else clinic++;
        (v.items || []).forEach(function (it) {
          var k = it.name;
          if (!bySvc[k]) bySvc[k] = { qty: 0, sum: 0 };
          bySvc[k].qty += +it.qty || 0;
          bySvc[k].sum += (+it.price || 0) * (+it.qty || 0);
        });
      });
      $('moneyStats').innerHTML =
        '<div class="box"><div class="k">عدد الحالات</div><div class="v">' + list.length + '</div></div>' +
        '<div class="box"><div class="k">عيادة</div><div class="v">' + clinic + '</div></div>' +
        '<div class="box"><div class="k">ويب سايت</div><div class="v">' + site + '</div></div>' +
        '<div class="box"><div class="k">توتال السعر</div><div class="v">' + money(total) + ' ج.م</div></div>' +
        '<div class="box"><div class="k">المحصّل</div><div class="v">' + money(paid) + ' ج.م</div></div>' +
        '<div class="box"><div class="k">المتبقي</div><div class="v">' + money(due) + ' ج.م</div></div>';
      var pkeys = Object.keys(byPay);
      $('payStats').innerHTML = pkeys.length
        ? '<table><thead><tr><th>طريقة الدفع</th><th>عدد الحالات</th><th>المحصّل</th></tr></thead><tbody>' +
          pkeys.sort(function (a, b) { return byPay[b].sum - byPay[a].sum; }).map(function (k) {
            return '<tr><td><strong>' + esc(k) + '</strong></td><td>' + byPay[k].n + '</td><td><strong>' + money(byPay[k].sum) + ' ج.م</strong></td></tr>';
          }).join('') + '</tbody></table>'
        : '<p class="muted">مفيش بيانات في الفترة دي.</p>';
      var keys = Object.keys(bySvc);
      $('svcStats').innerHTML = keys.length
        ? '<table><thead><tr><th>الخدمة</th><th>العدد</th><th>الإجمالي</th></tr></thead><tbody>' +
          keys.map(function (k) { return '<tr><td>' + esc(k) + '</td><td>' + bySvc[k].qty + '</td><td>' + money(bySvc[k].sum) + ' ج.م</td></tr>'; }).join('') +
          '</tbody></table>'
        : '<p class="muted">مفيش حاجات في الفترة دي.</p>';
      renderByUser(list);
      $('moneyList').innerHTML = list.length
        ? '<div class="tscroll"><table><thead><tr><th>التاريخ</th><th>الكود</th><th>الاسم</th><th>نوع الفاتورة</th><th>الدفع</th><th>الإجمالي</th><th>المدفوع</th><th>المتبقي</th></tr></thead><tbody>' +
          list.map(function (v) {
            var pd = (v.paid == null ? (+v.total || 0) : +v.paid || 0);
            var du = Math.max(0, (+v.total || 0) - pd);
            return '<tr><td class="muted">' + esc(v.date) + '</td><td><span class="pill">' + esc(v.patientCode) + '</span></td><td>' + esc(v.name) +
              '</td><td>' + esc(srcOf(v.source)) + '</td><td class="muted">' + esc(v.method || 'كاش') + '</td><td><strong>' + money(v.total) + '</strong></td>' +
              '<td>' + money(pd) + '</td><td class="due' + (du > 0 ? '' : ' zero') + '">' + money(du) + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<p class="muted">مفيش حالات.</p>';
    });
  }

  /* ---------- تسوية الدرج ---------- */
  function settleKey(d) { return 'settle:' + (d || todayKey()); }

  function loadSettle() {
    var d = ($('stDate') && $('stDate').value) || todayKey();
    if ($('stDate')) { $('stDate').value = d; }
    getMeta(settleKey(d)).then(function (r) {
      var v = (r && r.v) || null;
      if ($('stOpen')) { $('stOpen').value = (v && v.open != null) ? v.open : ''; }
      if ($('stCount')) { $('stCount').value = (v && v.counted != null) ? v.counted : ''; }
      renderSettle();
    });
  }

  function renderSettle() {
    if (!$('stOut')) { return; }
    var d = ($('stDate') && $('stDate').value) || todayKey();
    var open = +($('stOpen') ? $('stOpen').value : 0) || 0;
    var rawCounted = $('stCount') ? String($('stCount').value || '').trim() : '';
    visitsBetween(d, d).then(function (list) {
      var cash = 0, other = 0;
      list.forEach(function (v) {
        var pd = (v.paid == null ? (+v.total || 0) : +v.paid || 0);
        if ((v.method || 'كاش') === 'كاش') { cash += pd; } else { other += pd; }
      });
      var expected = open + cash;
      var counted = rawCounted === '' ? null : (+rawCounted || 0);
      var diff = counted == null ? null : Math.round((counted - expected) * 100) / 100;
      $('stOut').innerHTML =
        '<div class="box"><div class="k">كاش محصّل النهاردة</div><div class="v">' + money(cash) + ' ج.م</div></div>' +
        '<div class="box"><div class="k">المفروض في الدرج</div><div class="v">' + money(expected) + ' ج.م</div></div>' +
        '<div class="box"><div class="k">الكاش المعدود</div><div class="v">' + (counted == null ? '—' : money(counted) + ' ج.م') + '</div></div>' +
        '<div class="box"><div class="k">الفرق</div><div class="v" style="color:' + (diff == null ? '#6b7f8c' : (Math.abs(diff) < 0.01 ? '#1e8e5a' : '#c0392b')) + '">' +
          (diff == null ? '—' : (diff > 0 ? '+ ' : (diff < 0 ? '− ' : '')) + money(Math.abs(diff)) + ' ج.م') + '</div></div>';
      var msg = '';
      if (diff != null && Math.abs(diff) < 0.01) { msg = 'الدرج مظبوط ✓'; }
      else if (diff != null && diff < 0) { msg = 'ناقص ' + money(Math.abs(diff)) + ' ج.م عن المفروض.'; }
      else if (diff != null && diff > 0) { msg = 'زيادة ' + money(diff) + ' ج.م عن المفروض.'; }
      if (other > 0) { msg += (msg ? ' · ' : '') + 'فيه ' + money(other) + ' ج.م محصّلة بغير الكاش (' + esc('فودافون كاش/إنستاباي/فيزا') + ') مش داخلة الدرج.'; }
      $('stNote').textContent = msg;
    });
  }

  function saveSettle() {
    var d = ($('stDate') && $('stDate').value) || todayKey();
    var open = ($('stOpen') && $('stOpen').value !== '') ? +$('stOpen').value : 0;
    var counted = ($('stCount') && $('stCount').value !== '') ? +$('stCount').value : null;
    setMeta(settleKey(d), { open: open, counted: counted, at: nowStamp(), by: (CURRENT && CURRENT.username) || '' }).then(function () {
      showToast('اتحفظت تسوية يوم ' + d + ' ✓');
      renderSettle();
    });
  }

  /* ---------- مرضى ---------- */
  function showPatientCard(id) {
    getPatientById(id).then(function (p) {
      if (!p) return;
      visitsByPatient(p.id).then(function (vs) {
        var box = $('sPatientCard');
        box.hidden = false;
        box.innerHTML = '<h2>' + esc(p.name) + ' <span class="pill">' + esc(p.code) + '</span></h2>' +
          '<p class="muted">' + esc(p.phone || 'بدون تليفون') + ' · السن: ' + esc(p.age || '—') + ' · العنوان: ' + esc(p.address || '—') +
          (p.staff ? ' · من العاملين' : '') + '</p>' +
          '<p class="muted">أول زيارة: ' + esc(p.firstVisit || '—') + ' · آخر زيارة: ' + esc(p.lastVisit || '—') + ' · عدد الزيارات: ' + (p.visitsCount || 0) + '</p>' +
          (vs.length ? '<table><thead><tr><th>التاريخ</th><th>الخدمات</th><th>الحالة</th><th>الإجمالي</th></tr></thead><tbody>' +
            vs.map(function (v) {
              var s = (v.items || []).map(function (i) { return i.name + (i.qty > 1 ? ' ×' + i.qty : ''); }).join(' + ');
              return '<tr><td class="muted">' + esc(v.at) + '</td><td>' + esc(s) + '</td><td>' + esc(srcOf(v.source)) + '</td><td>' + money(v.total) + '</td></tr>';
            }).join('') + '</tbody></table>' : '<p class="muted">مفيش زيارات.</p>');
      });
    });
  }

  /* ---------- نسخة احتياطية ---------- */
  function exportAll() {
    Promise.all([getAll('patients'), getAll('visits'), getAll('services'), getAll('meta')]).then(function (r) {
      var data = { app: 'bayt-clinic', version: 2, exportedAt: nowStamp(), patients: r[0], visits: r[1], services: r[2], meta: r[3] };
      var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'bayt-clinic-backup-' + todayKey() + '.json';
      document.body.appendChild(a); a.click(); a.remove();
    });
  }
  function importAll(file) {
    var fr = new FileReader();
    fr.onload = function () {
      var data;
      try { data = JSON.parse(fr.result); } catch (e) { $('importInfo').textContent = 'الملف مش JSON صالح.'; return; }
      if (!data || data.app !== 'bayt-clinic') { $('importInfo').textContent = 'الملف ده مش نسخة من السيستم.'; return; }
      var t = db.transaction(['patients', 'visits', 'services', 'meta'], 'readwrite');
      var ps = t.objectStore('patients'), vs = t.objectStore('visits'), ss = t.objectStore('services'), ms = t.objectStore('meta');
      (data.patients || []).forEach(function (p) { ps.put(p); });
      (data.visits || []).forEach(function (v) { vs.put(v); });
      (data.services || []).forEach(function (s) { ss.put(s); });
      (data.meta || []).forEach(function (m) {
        var g = ms.get(m.k);
        g.onsuccess = function () { if (!g.result || (g.result.v || 0) < (m.v || 0)) ms.put(m); };
      });
      t.oncomplete = function () {
        $('importInfo').textContent = 'اتضاف: ' + (data.patients || []).length + ' مريض و' + (data.visits || []).length + ' زيارة.';
        refreshAll(); loadServices().then(function (l) { state.services = l; renderServices(); });
      };
      t.onerror = function () { $('importInfo').textContent = 'حصل خطأ في الاستيراد.'; };
    };
    fr.readAsText(file);
  }
  function wipeAll() {
    if (!confirm('هيمسح كل المرضى والزيارات من الجهاز. خد نسخة احتياطية الأول. متأكد؟')) return;
    var t = db.transaction(['patients', 'visits', 'services', 'meta'], 'readwrite');
    ['patients', 'visits', 'services', 'meta'].forEach(function (s) { t.objectStore(s).clear(); });
    t.oncomplete = function () { alert('اتمسح كله.'); location.reload(); };
  }

  function renderDataStats() {
    Promise.all([getAll('patients'), getAll('visits')]).then(function (r) {
      $('dataStats').innerHTML = 'المرضى: <strong>' + r[0].length + '</strong> · الزيارات: <strong>' + r[1].length + '</strong>';
      $('countBadge').textContent = r[0].length + ' مريض';
    });
  }
  function refreshAll() { renderDataStats(); renderToday(); tickClock(); if (!$('paneMoney').hidden) renderMoney(); }

  function tickClock() {
    var el = $('hdrClock');
    if (!el) { return; }
    var d = new Date();
    var days = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    var months = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    var hh = d.getHours(), mm = ('0' + d.getMinutes()).slice(-2);
    var ampm = hh >= 12 ? 'م' : 'ص';
    var h12 = hh % 12; if (h12 === 0) { h12 = 12; }
    el.textContent = days[d.getDay()] + ' ' + d.getDate() + ' ' + months[d.getMonth()] + ' — ' + h12 + ':' + mm + ' ' + ampm;
  }

  /* ---------- تابات ---------- */
  function setTab(which) {
    ['New', 'Today', 'Money', 'Patients', 'Services', 'Data'].forEach(function (k) {
      $('pane' + k).hidden = (k !== which);
      if ($('tab' + k)) { $('tab' + k).classList.toggle('on', k === which); }
      if ($('rail' + k)) { $('rail' + k).classList.toggle('on', k === which); }
    });
    if (which === 'Today') renderToday();
    if (which === 'Money') { renderMoney(); loadSettle(); }
    if (which === 'Services') { renderSvcSettings(); renderUsers(); }
    if (which === 'Data') renderDataStats();
  }
  function applyHash() {
    var h = (location.hash || '').replace('#', '');
    if (h === 'today') setTab('Today');
    else if (h === 'money') setTab('Money');
    else if (h === 'services') setTab('Services');
    else if (h === 'patients') setTab('Patients');
    else if (h === 'data') setTab('Data');
    else setTab('New');
  }

  /* ---------- كلمة السر ---------- */
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
  function sha256(text) { return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then(hex); }
  function hashPass(pass, salt) { return sha256('bayt|' + salt + '|' + pass); }

  /* ---------- المستخدمون والدخول (اسم بس، بدون كلمة سر) ---------- */
  var CURRENT = null;
  var ROLE_AR = { admin: 'أدمن', reception: 'ريسبشن', doctor: 'دكتور' };

  function roleAr(r) { return ROLE_AR[r] || 'ريسبشن'; }
  /* كلمة «أدمن» مش بتتعرض جنب الاسم (الدور فاضل في الخلفية زي ما هو) */
  function roleTag(u) { return (u && u.role === 'admin') ? '' : roleAr(u && u.role); }

  function getUsers() { return getMeta('users').then(function (r) { return (r && r.v) || []; }); }
  function saveUsers(list) { return setMeta('users', list); }

  function seedDoctor(list) {
    /* الأدوار النهائية: «هشام أحمد» دكتور و«يوسف أشرف» ريسبشن — الدخول بالاسم بس، ومفيش إيميل معروض */
    var changed = false;
    return getMeta('roleFix2').then(function (m) {
      var fixed = !!(m && m.v);
      list.forEach(function (u) {
        var n = u.username || '';
        if (n.indexOf('هشام') >= 0) {
          if (n !== 'هشام أحمد') { u.username = 'هشام أحمد'; changed = true; }
          if (u.role !== 'doctor') { u.role = 'doctor'; changed = true; }
        }
        if (n.indexOf('يوسف') >= 0) {
          if (n !== 'يوسف أشرف') { u.username = 'يوسف أشرف'; changed = true; }
          if (!fixed && u.role === 'admin') { u.role = 'reception'; changed = true; }
        }
      });
      if (!list.some(function (u) { return (u.username || '').indexOf('يوسف') >= 0; })) {
        list.push({ id: 'u_you_' + Date.now(), username: 'يوسف أشرف', role: 'reception', active: true, createdAt: nowStamp() });
        changed = true;
      }
      if (!list.some(function (u) { return (u.username || '').indexOf('هشام') >= 0; })) {
        list.push({ id: 'u_doc_' + Date.now(), username: 'هشام أحمد', role: 'doctor', active: true, createdAt: nowStamp() });
        changed = true;
      }
      return (changed ? saveUsers(list) : Promise.resolve(list));
    }).then(function () {
      return setMeta('roleFix2', true);
    }).then(function () {
      return getAll('visits').then(function (visits) {
        var dirty = [];
        visits.forEach(function (v) {
          var b = v.by || '', touched = false;
          if (b === 'يوسف أشرف عبد القادر' || (b.indexOf('يوسف') >= 0 && b !== 'يوسف أشرف')) { v.by = 'يوسف أشرف'; touched = true; }
          else if (b.indexOf('هشام') >= 0 && b !== 'هشام أحمد') { v.by = 'هشام أحمد'; touched = true; }
          if (v.source === 'موقع') { v.source = 'ويب سايت'; touched = true; }
          if (touched) { dirty.push(v); }
        });
        return dirty.length ? Promise.all(dirty.map(function (v) { return put('visits', v); })) : null;
      }).then(function () { return list; });
    });
  }

  function fillLoginUsers(users) {
    var sel = $('loginUser');
    if (!sel) { return; }
    var act = users.filter(function (u) { return u.active !== false; });
    sel.innerHTML = act.map(function (u) {
      var rt = roleTag(u);
      return '<option value="' + esc(u.username) + '">' + esc(u.username) + (rt ? ' — ' + rt : '') + '</option>';
    }).join('') || '<option value="">— مفيش حسابات —</option>';
    sel.hidden = !act.length;
  }

  function showLogin(mode) {
    $('lockBox').hidden = false;
    $('lockErr').hidden = true;
    $('loginNewName').value = '';
    if (mode === 'setup') {
      $('lockTitle').textContent = 'أول تشغيل — اعمل حساب الأدمن';
      $('lockSub').textContent = 'اكتب اسمك (مثال: يوسف) وهيتعمل حساب أدمن على الجهاز ده.';
      $('loginNewLabel').textContent = 'اسمك';
      $('loginUser').hidden = true;
      $('lockGo').textContent = 'إنشاء الحساب والدخول';
    } else {
      $('lockTitle').textContent = 'دخول النظام';
      $('lockSub').textContent = 'اختار حسابك من القايمة أو اكتب اسمك.';
      $('loginNewLabel').textContent = 'أو اكتب اسم جديد (هيتعمل حساب جديد)';
      $('lockGo').textContent = 'دخول';
    }
    setTimeout(function () { try { $('loginNewName').focus(); } catch (e) {} }, 100);
  }

  function loginErr(msg) { var e = $('lockErr'); e.textContent = msg; e.hidden = false; }

  function setCurrent(u) {
    CURRENT = u;
    try { sessionStorage.setItem('bayt_user', JSON.stringify({ id: u.id, username: u.username, role: u.role })); } catch (e) {}
    var nm = document.querySelector('.userchip .nm');
    var rt = roleTag(u);
    if (nm) { nm.textContent = u.username + (rt ? ' · ' + rt : ''); }
  }

  function finishLogin(u) {
    setCurrent(u);
    $('lockBox').hidden = true;
    startApp();
  }

  function doLogin() {
    var typed = ($('loginNewName').value || '').trim();
    var sel = $('loginUser');
    var picked = (sel && !sel.hidden && sel.value) ? sel.value : '';
    var name = typed || picked;
    var err = $('lockErr'); err.hidden = true;
    if (!name) { loginErr('اختار حساب أو اكتب اسمك.'); $('loginNewName').focus(); return; }
    getUsers().then(function (users) {
      var key = name.toLowerCase();
      var found = users.filter(function (u) {
        return (u.username || '').trim().toLowerCase() === key || (u.email && u.email.toLowerCase() === key);
      })[0];
      if (found) {
        if (found.active === false) { loginErr('الحساب ده متوقف — كلم الأدمن.'); return; }
        finishLogin(found); return;
      }
      var role = users.length ? 'reception' : 'admin';
      var u = { id: 'u_' + Date.now(), username: name, role: role, active: true, createdAt: nowStamp() };
      users.push(u);
      saveUsers(users).then(function () { finishLogin(u); });
    }).catch(function (e) { loginErr('خطأ: ' + (e && e.message ? e.message : e)); });
  }

  /* ---------- إدارة المستخدمين ---------- */
  function renderUsers() {
    var box = $('usersList');
    if (!box) { return; }
    getUsers().then(function (list) {
      if (!list.length) { box.innerHTML = '<p class="muted">مفيش مستخدمين.</p>'; return; }
      box.innerHTML = '<table><thead><tr><th>المستخدم</th><th>الدور</th><th>الحالة</th><th></th></tr></thead><tbody>' +
        list.map(function (u) {
          return '<tr><td><strong>' + esc(u.username) + '</strong></td>' +
            '<td><span class="pill' + (u.role === 'admin' ? ' ok' : '') + '">' + roleAr(u.role) + '</span></td>' +
            '<td>' + (u.active === false ? '<span class="pill" style="background:#fdecea;color:#c0392b">موقوف</span>' : '<span class="pill ok">شغّال</span>') + '</td>' +
            '<td style="text-align:left;white-space:nowrap">' +
              '<button class="ghost" data-role="' + esc(u.id) + '" style="padding:5px 10px;font-size:.76rem">تبديل الدور</button> ' +
              '<button class="ghost" data-act="' + esc(u.id) + '" style="padding:5px 10px;font-size:.76rem;color:#c0392b">' + (u.active === false ? 'تشغيل' : 'إيقاف') + '</button>' +
            '</td></tr>';
        }).join('') + '</tbody></table>';
      Array.prototype.forEach.call(box.querySelectorAll('[data-act]'), function (b) {
        b.onclick = function () {
          var id = b.getAttribute('data-act');
          getUsers().then(function (l2) {
            var u = l2.filter(function (x) { return x.id === id; })[0];
            if (!u) { return; }
            if (u.id === (CURRENT && CURRENT.id) && u.active !== false) { alert('مش تقدر توقف حسابك الحالي.'); return; }
            u.active = (u.active === false);
            saveUsers(l2).then(renderUsers);
          });
        };
      });
      Array.prototype.forEach.call(box.querySelectorAll('[data-role]'), function (b) {
        b.onclick = function () {
          var id = b.getAttribute('data-role');
          getUsers().then(function (l2) {
            var u = l2.filter(function (x) { return x.id === id; })[0];
            if (!u) { return; }
            u.role = (u.role === 'admin' ? 'reception' : (u.role === 'reception' ? 'doctor' : 'admin'));
            saveUsers(l2).then(renderUsers);
          });
        };
      });
    });
  }

  function addUser() {
    var name = ($('nuName').value || '').trim();
    var role = $('nuRole').value || 'reception';
    var err = $('nuErr'); err.hidden = true;
    if (name.length < 2) { err.textContent = 'اكتب اسم الحساب.'; err.hidden = false; return; }
    getUsers().then(function (list) {
      if (list.some(function (x) { return (x.username || '').trim() === name; })) {
        err.textContent = 'الاسم ده مستخدم بالفعل.'; err.hidden = false; return;
      }
      list.push({ id: 'u_' + Date.now(), username: name, role: role, active: true, createdAt: nowStamp() });
      saveUsers(list).then(function () {
        $('nuName').value = '';
        renderUsers();
        if (!$('lockBox').hidden) { fillLoginUsers(list); }
      });
    });
  }

  function openAcct() {
    if (!CURRENT) { return; }
    Promise.all([visitsBetween(todayKey(), todayKey()), getAll('visits')]).then(function (res) {
      var today = res[0].filter(function (v) { return v.by === CURRENT.username; });
      var all = res[1].filter(function (v) { return v.by === CURRENT.username; });
      var sum = function (l) { return l.reduce(function (a, v) { return a + (+v.total || 0); }, 0); };
      $('acctBody').innerHTML =
        '<div style="display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px dashed var(--line)"><span class="muted">الاسم</span><span><strong>' + esc(CURRENT.username) + '</strong></span></div>' +
        (CURRENT.role === 'admin' ? '' : '<div style="display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px dashed var(--line)"><span class="muted">الدور</span><span><span class="pill">' + roleAr(CURRENT.role) + '</span></span></div>') +
        '<div style="display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px dashed var(--line)"><span class="muted">زيارات النهاردة</span><span><strong>' + today.length + '</strong> · ' + money(sum(today)) + ' ج.م</span></div>' +
        '<div style="display:flex;justify-content:space-between;padding:7px 0"><span class="muted">إجمالي زياراته</span><span><strong>' + all.length + '</strong> · ' + money(sum(all)) + ' ج.م</span></div>';
      $('acctModal').hidden = false;
    });
  }

  function logout() {
    try { sessionStorage.removeItem('bayt_user'); } catch (e) {}
    CURRENT = null;
    getUsers().then(function (users) { fillLoginUsers(users); showLogin('login'); });
  }

  /* ---------- ربط ---------- */
  function bind() {
    $('railNew').onclick = function () { setTab('New'); };
    if ($('railToday')) { $('railToday').onclick = function () { setTab('Today'); }; }
    $('railMoney').onclick = function () { setTab('Money'); };
    $('railPatients').onclick = function () { setTab('Patients'); };
    $('railServices').onclick = function () { setTab('Services'); };
    $('railData').onclick = function () { setTab('Data'); };
    $('railExit').onclick = function () { logout(); };
    if ($('nuSave')) { $('nuSave').onclick = addUser; }
    var uc = document.querySelector('.userchip');
    if (uc) { uc.onclick = openAcct; }
    if ($('acClose')) { $('acClose').onclick = function () { $('acctModal').hidden = true; }; }
    if ($('acLogout')) { $('acLogout').onclick = function () { $('acctModal').hidden = true; logout(); }; }
    if ($('nuRole')) { /* الأدوار: أدمن / ريسبشن / دكتور */ }
    if ($('newPtBtn2')) { $('newPtBtn2').onclick = openNewPatient; }
    if ($('npCancel')) { $('npCancel').onclick = function () { $('npModal').hidden = true; }; }
    if ($('npSave')) { $('npSave').onclick = saveNewPatient; }
    if ($('npName')) {
      $('npName').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('npPhone').focus(); } });
      $('npPhone').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); saveNewPatient(); } });
    }
    if ($('tabNew')) { $('tabNew').onclick = function () { setTab('New'); }; }
    if ($('tabMoney')) { $('tabMoney').onclick = function () { setTab('Money'); }; }
    if ($('tabPatients')) { $('tabPatients').onclick = function () { setTab('Patients'); }; }
    if ($('tabData')) { $('tabData').onclick = function () { setTab('Data'); }; }

    $('addSvcBtn').onclick = function () { $('svcNew').hidden = !$('svcNew').hidden; if (!$('svcNew').hidden) $('nsName').focus(); };
    $('nsSave').onclick = function () {
      var name = ($('nsName').value || '').trim();
      var price = +$('nsPrice').value || 0;
      if (!name) { $('nsName').focus(); return; }
      var obj = { id: 'sv_' + Date.now(), name: name, price: price, order: state.services.length };
      put('services', obj).then(function () {
        state.services.push(obj);
        $('nsName').value = ''; $('nsPrice').value = 100; $('svcNew').hidden = true;
        renderServices();
      });
    };

    $('pName').addEventListener('input', function () {
      if ($('pNameView')) { $('pNameView').value = this.value; }
      clearTimeout(state.suggestTimer);
      var q = this.value;
      state.patient = null; state.mode = 'lookup';
      $('newPatientBox').hidden = true;
      if (normAr(q).length < 2) { $('suggest').innerHTML = ''; $('patientNote').textContent = ''; return; }
      state.suggestTimer = setTimeout(function () { searchPatients(q).then(showSuggest); }, 160);
    });
    $('pName').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      var first = $('suggest').querySelector('tr.hit');
      if (first) first.click();
      else if ($('newPtBtn')) $('newPtBtn').click();
    });

    Array.prototype.forEach.call(document.querySelectorAll('#sourceBox input'), function (r) {
      r.addEventListener('change', function () { setSource(this.value); });
    });

    if ($('paidIn')) { $('paidIn').addEventListener('input', function () { updateTotal(); }); }
    ['adjKind', 'adjMode', 'adjValue'].forEach(function (id) {
      if ($(id)) { $(id).addEventListener('input', updateTotal); $(id).addEventListener('change', updateTotal); }
    });
    if ($('adjReason')) { $('adjReason').addEventListener('input', function () { state.adjReason = this.value; }); }
    if ($('payMethod')) { $('payMethod').addEventListener('change', function () { state.payMethod = this.value; }); }
    $('saveBtn').onclick = save;
    $('clearBtn').onclick = function () {
      state.qty = {}; state.paid = null;
      resetExtras();
      resetPatient(); setSource(''); $('mainErr').hidden = true;
      renderServices(); updateTotal();
    };
    $('printBtn').onclick = function () { window.print(); };
    $('nextBtn').onclick = function () {
      $('receiptCard').hidden = true;
      state.qty = {}; state.paid = null;
      resetExtras();
      resetPatient(); setSource(''); $('mainErr').hidden = true;
      renderServices(); updateTotal(); $('pName').focus();
    };

    if ($('todaySearch')) { $('todaySearch').addEventListener('input', function () { renderToday(); }); }
    if ($('addSvcBtn2')) {
      $('addSvcBtn2').onclick = function () { $('svcNew2').hidden = !$('svcNew2').hidden; if (!$('svcNew2').hidden) { $('nsName2').focus(); } };
      $('nsSave2').onclick = function () {
        var name = ($('nsName2').value || '').trim();
        var price = +$('nsPrice2').value || 0;
        if (!name) { $('nsName2').focus(); return; }
        var obj = { id: 'sv_' + Date.now(), name: name, price: price, order: state.services.length };
        put('services', obj).then(function () {
          state.services.push(obj);
          $('nsName2').value = ''; $('nsPrice2').value = 100; $('svcNew2').hidden = true;
          renderServices(); renderSvcSettings();
        });
      };
    }
    if ($('payMethod')) { $('payMethod').value = 'كاش'; }
    if ($('adjKind')) { $('adjKind').value = 'none'; }
    if ($('stDate')) { $('stDate').value = todayKey(); }
    if ($('stSave')) { $('stSave').onclick = saveSettle; }
    if ($('stDate')) { $('stDate').addEventListener('change', loadSettle); }
    ['stOpen', 'stCount'].forEach(function (id) {
      if ($(id)) { $(id).addEventListener('input', renderSettle); }
    });
    $('mFrom').value = todayKey(); $('mTo').value = todayKey();
    $('mRefresh').onclick = renderMoney;
    $('mFrom').onchange = renderMoney; $('mTo').onchange = renderMoney;

    var st = null;
    $('sQuery').addEventListener('input', function () {
      clearTimeout(st);
      var q = this.value;
      if (normAr(q).length < 2) { $('sResults').innerHTML = ''; $('sPatientCard').hidden = true; return; }
      st = setTimeout(function () {
        searchPatients(q).then(function (list) {
          var box = $('sResults');
          if (!list.length) { box.innerHTML = '<p class="muted">مفيش نتايج.</p>'; return; }
          box.innerHTML = '<table><tbody>' + list.map(function (p) {
            return '<tr class="hit" data-id="' + esc(p.id) + '"><td><span class="pill">' + esc(p.code) + '</span></td><td>' + esc(p.name) +
              '<div class="muted">' + esc(p.phone || '—') + '</div></td></tr>';
          }).join('') + '</tbody></table>';
          Array.prototype.forEach.call(box.querySelectorAll('tr.hit'), function (tr) {
            tr.addEventListener('click', function () { showPatientCard(tr.getAttribute('data-id')); });
          });
        });
      }, 160);
    });

    $('exportBtn').onclick = exportAll;
    $('importBtn').onclick = function () { $('importFile').click(); };
    $('importFile').onchange = function () { if (this.files && this.files[0]) importAll(this.files[0]); };
    $('wipeBtn').onclick = wipeAll;

    if ($('lockNow')) { $('lockNow').onclick = function () { location.reload(); }; }
  }

  function startApp() {
    bind();
    loadServices().then(function (l) { state.services = l; renderServices(); });
    refreshAll();
    applyHash();
    window.addEventListener('hashchange', applyHash);
    if (navigator.storage && navigator.storage.persist) { navigator.storage.persist().catch(function () {}); }
    /* مفيش service worker خلاص — الصفحة بتسحب من النت كل مرة */
    setInterval(tickClock, 20000);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations().then(function (rs) {
        rs.forEach(function (r) { r.unregister().catch(function () {}); });
      }).catch(function () {});
      if (window.caches && caches.keys) {
        caches.keys().then(function (ks) { ks.forEach(function (k) { caches.delete(k); }); }).catch(function () {});
      }
    }
  }

  openDB().then(function () {
    if ($('lockNow')) { $('lockNow').hidden = true; }
    if ($('lockGo')) { $('lockGo').onclick = doLogin; }
    ['loginNewName'].forEach(function (id) {
      if ($(id)) { $(id).addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); doLogin(); } }); }
    });
    return getUsers().then(function (users) {
      return seedDoctor(users);
    }).then(function (users) {
      fillLoginUsers(users);
      var saved = null;
      try { saved = JSON.parse(sessionStorage.getItem('bayt_user') || 'null'); } catch (e) {}
      var live = saved && users.filter(function (u) { return u.id === saved.id && u.active !== false; })[0];
      if (live) { setCurrent(live); $('lockBox').hidden = true; startApp(); }
      else { showLogin(users.length ? 'login' : 'setup'); }
    });
  }).catch(function (e) {
    document.body.innerHTML = '<p style="padding:20px;font-family:Tahoma">مشكلة في فتح قاعدة البيانات: ' + e + '</p>';
  });
})();
