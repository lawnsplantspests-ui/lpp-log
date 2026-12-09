// ================================================================
// LPP App Log — Google Apps Script API v10
// Sheet: LPP App Log (1ZLuqBz61IXa5CEQieNQbhTLxH6EJYGmxJiXjeyaswa0)
//
// 2026-10-14: wrong-password limit (see "App password" below). Needs a new deployment
//   version; the web app URL stays the same.
//
// 2026-12-09: updateCustomerContact (FieldPro customer form: phone, email, trees, bare ground).
//
// v10 changes (Oct 2026):
//   - getLog returns Job Start / Job End (the LPP Log's job timer).
//
// v9 changes:
//   - addCustomer / updateCustomer no longer destroy the Address column.
//     They wrote 7 columns with UpdatedAt in position 7, but column 7 is
//     Address; UpdatedAt is column 13. They now write columns 1-6 and set
//     column 13 separately, leaving Address/City/State/Zip/Phone/Email alone.
//   - ensureCustomerHeader writes the real 13-column layout.
//   - getLog returns Site Address.
//   - updateLogColumn / updateLogCell / deleteLogRow for corrections.
// ================================================================

var SHEET_ID = '1ZLuqBz61IXa5CEQieNQbhTLxH6EJYGmxJiXjeyaswa0';

// Tabs that are NOT log tabs
var SYSTEM_TABS = ['Customers','Services','Products','SyncQueue',
  'FP_LawnVisits','FP_PhcVisits','FP_SoilSamples','FP_BaitStations',
  'FP_Ponds','FP_PondVisits','FP_Programs','FP_CustPrograms',
  'FP_Routes','FP_Products'];

// ── App password ──────────────────────────────────────────────────────────────────────────
// This web app is reachable by anyone who has its URL, and the URL is in the apps' public code.
// So every request must carry the app password, kept in Project Settings → Script properties as
// APP_KEY (never in this code). If APP_KEY is missing, everything is refused (fails closed).
//
// Wrong-password limit: without one, anyone with the URL could try passwords forever. Apps Script
// does not reveal the caller's IP, so the main limit is shared by every caller: after PW_MAX_FAILS
// wrong passwords within PW_WINDOW_SEC, password checks stop for PW_LOCK_SEC and each request gets
// "too_many_attempts" without its password being looked at, so guessing during the pause learns
// nothing. The apps also send a random device id kept in the browser. A device that has unlocked
// with the current password is remembered (KNOWN_DEVICES in Script properties, hashed together with
// APP_KEY, so changing the password forgets them all) and keeps working through a pause, so a
// stranger's guessing can't lock the real phones out. One device gets PW_DEVICE_FAILS wrong tries
// per window before it alone is paused. A request with no password at all is refused but not counted.
var PW_MAX_FAILS = 50;
var PW_DEVICE_FAILS = 10;
var PW_WINDOW_SEC = 3600;
var PW_LOCK_SEC = 3600;
var KNOWN_DEVICES_MAX = 40;

// null when the request may go ahead; otherwise { message:'unauthorized' }
// or { message:'too_many_attempts', retryAfter:<seconds> }.
function appKeyRefusal_(key, device) {
  var props = PropertiesService.getScriptProperties();
  var all = props.getProperties();
  // Trimmed on both sides: a space or line break pasted into the property must not lock the apps out.
  var want = all.APP_KEY ? String(all.APP_KEY).trim() : '';
  if (!want) return { message:'unauthorized' };
  key = typeof key === 'string' ? key.trim() : '';
  device = (typeof device === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(device)) ? device : '';

  var cache = CacheService.getScriptCache();
  var now = Date.now();
  var tag = device ? sha256Hex_(want + '|' + device).slice(0, 32) : '';
  var known = all.KNOWN_DEVICES ? String(all.KNOWN_DEVICES).split(',') : [];
  var isKnown = !!tag && known.indexOf(tag) >= 0;

  var until = tag ? Number(cache.get('pw_dlock_' + tag)) || 0 : 0;
  if (until <= now && !isKnown) until = Number(cache.get('pw_lock')) || 0;
  if (until > now) return { message:'too_many_attempts', retryAfter:Math.ceil((until - now) / 1000) };

  if (!key) return { message:'unauthorized' };
  if (sameText_(key, want)) {
    if (tag && !isKnown) {
      known.push(tag);
      props.setProperty('KNOWN_DEVICES', known.slice(-KNOWN_DEVICES_MAX).join(','));
    }
    return null;
  }

  // Wrong password. The lock keeps simultaneous guesses from overwriting each other's count.
  var lock = LockService.getScriptLock();
  var locked = lock.tryLock(5000);
  try {
    countFailure_(cache, now, 'pw_fails', 'pw_lock', PW_MAX_FAILS);
    if (tag) countFailure_(cache, now, 'pw_dfails_' + tag, 'pw_dlock_' + tag, PW_DEVICE_FAILS);
  } finally {
    if (locked) lock.releaseLock();
  }
  return { message:'unauthorized' };
}

function countFailure_(cache, now, countKey, lockKey, max) {
  var c = null;
  try { c = JSON.parse(cache.get(countKey) || 'null'); } catch (e) {}
  if (!c || now - c.t0 >= PW_WINDOW_SEC * 1000) c = { n:0, t0:now };
  c.n++;
  if (c.n >= max) {
    cache.put(lockKey, String(now + PW_LOCK_SEC * 1000), PW_LOCK_SEC);
    cache.remove(countKey);
  } else {
    var left = Math.ceil((c.t0 + PW_WINDOW_SEC * 1000 - now) / 1000);
    cache.put(countKey, JSON.stringify(c), Math.max(1, left));
  }
}

// Compares hashes, so the time taken says nothing about how much of a guess was right.
function sameText_(a, b) {
  var x = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, a, Utilities.Charset.UTF_8);
  var y = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, b, Utilities.Charset.UTF_8);
  var diff = 0;
  for (var i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function sha256Hex_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)
    .map(function(b){ return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

function doGet(e) {
  return json({ status:'ok', message:'LPP API v10 running' });
}

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);
    var refused = appKeyRefusal_(data.key, data.device);
    if (refused) return json({ status:'error', message:refused.message, retryAfter:refused.retryAfter });
    var ss   = SpreadsheetApp.openById(SHEET_ID);
    var action = data.action || '';

    // ── GET ALL (startup) ──────────────────────────────────────
    if (action === 'getAll') {
      return json({
        status:    'ok',
        customers: getCustomers(ss),
        services:  getServices(ss),
        products:  getProducts(ss)
      });
    }

    // ── GET LOG TABS ───────────────────────────────────────────
    if (action === 'getLogTabs') {
      var tabs = ss.getSheets()
        .map(function(s){ return s.getName(); })
        .filter(function(n){ return SYSTEM_TABS.indexOf(n) < 0; })
        .sort().reverse(); // newest first
      return json({ status:'ok', tabs:tabs });
    }

    // ── GET LOG (fetch one monthly tab) ────────────────────────
    if (action === 'getLog') {
      var tab   = data.tab || '';
      var sheet = ss.getSheetByName(tab);
      if (!sheet || sheet.getLastRow() < 2)
        return json({ status:'ok', entries:[] });

      var rows = sheet.getDataRange().getValues();
      var h    = rows[0].map(function(c){ return String(c).trim(); });
      var entries = [];

      for (var i = 1; i < rows.length; i++) {
        var r = rows[i];
        var entry = {};
        h.forEach(function(col, j){ entry[col] = cellStr(r[j]); });
        if (!entry['Customer']) continue; // skip blank rows
        entries.push({
          id:          'sh_' + tab + '_' + i,
          date:        entry['Date']              || '',
          time:        entry['Time']              || '',
          customer:    entry['Customer']          || '',
          sqFt:        entry['Sq Ft']             || '',
          service:     entry['Service']           || '',
          product:     entry['Product']           || '',
          activeIng:   entry['Active Ingredient'] || '',
          epa:         entry['EPA Reg #']         || '',
          targetPest:  entry['Target Pest']       || '',
          appSite:     entry['App Site']          || '',
          method:      entry['Method']            || '',
          rate:        entry['Rate']              || '',
          totalMixed:  entry['Total Mixed']       || '',
          totalUsed:   entry['Total Used']        || '',
          spotSqFt:    entry['Spot Spray Sq Ft']  || '',
          weather:     entry['Weather']           || '',
          wind:        entry['Wind']              || '',
          temp:        entry['Temp']              || '',
          notes:       entry['Notes']             || '',
          siteAddress: entry['Site Address']      || '',
          dbhIn:       entry['DBH (in)']          || '',
          jobStart:    entry['Job Start']         || '',   // job timer (added 10/2/2026)
          jobEnd:      entry['Job End']           || '',
          synced:      true
        });
      }
      return json({ status:'ok', entries:entries });
    }

    // ── CUSTOMERS ──────────────────────────────────────────────
    // Customers columns:
    //  1 ID | 2 Name | 3 SqFt_Lawn | 4 SqFt_PHC | 5 SqFt_Pest | 6 SqFt_Aquatic
    //  7 Address | 8 City | 9 State | 10 Zip | 11 Phone | 12 Email | 13 UpdatedAt
    // addCustomer/updateCustomer write only 1-6 and 13; updateCustomerAddress writes 7-10;
    // updateCustomerContact writes Phone, Email, TreeShrubCount, SqFt_BareGround (found by header).
    if (action === 'addCustomer') {
      var sheet = getOrCreate(ss, 'Customers');
      ensureCustomerHeader(sheet);
      var id = String(Date.now());
      var newRow = sheet.getLastRow() + 1;
      sheet.getRange(newRow,1,1,6).setValues([[
        id, data.name,
        data.sqFtLawn||data.sqFt||'', data.sqFtPHC||'',
        data.sqFtPest||'', data.sqFtAquatic||''
      ]]);
      sheet.getRange(newRow,13).setValue(new Date().toISOString());
      return json({ status:'ok', id:id });
    }

    if (action === 'updateCustomer') {
      var sheet = getOrCreate(ss, 'Customers');
      var rows  = sheet.getDataRange().getValues();
      var h2    = rows[0].map(function(c){return String(c).trim().toLowerCase().replace(/_/g,'');});
      var idCol = h2.indexOf('id'); if(idCol<0) idCol=0;
      for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][idCol]) === String(data.id)) {
          sheet.getRange(i+1,1,1,6).setValues([[
            data.id, data.name,
            data.sqFtLawn||data.sqFt||'', data.sqFtPHC||'',
            data.sqFtPest||'', data.sqFtAquatic||''
          ]]);
          sheet.getRange(i+1,13).setValue(new Date().toISOString());
          return json({ status:'ok' });
        }
      }
      var newRow2 = sheet.getLastRow() + 1;
      sheet.getRange(newRow2,1,1,6).setValues([[
        data.id, data.name,
        data.sqFtLawn||data.sqFt||'', data.sqFtPHC||'',
        data.sqFtPest||'', data.sqFtAquatic||''
      ]]);
      sheet.getRange(newRow2,13).setValue(new Date().toISOString());
      return json({ status:'ok' });
    }

    // Write address fields without disturbing the sq ft columns.
    if (action === 'updateCustomerAddress') {
      var sheet = getOrCreate(ss, 'Customers');
      var rows  = sheet.getDataRange().getValues();
      var h3    = rows[0].map(function(c){return String(c).trim().toLowerCase().replace(/_/g,'');});
      var idCol3 = h3.indexOf('id'); if(idCol3<0) idCol3=0;
      for (var k = 1; k < rows.length; k++) {
        if (String(rows[k][idCol3]) === String(data.id)) {
          sheet.getRange(k+1,7,1,4).setValues([[
            data.address||'', data.city||'', data.state||'', data.zip||''
          ]]);
          sheet.getRange(k+1,13).setValue(new Date().toISOString());
          return json({ status:'ok' });
        }
      }
      return json({ status:'error', message:'Customer id not found: '+data.id });
    }

    // Phone, email, tree/shrub count and bare ground from FieldPro's customer form (Dec 2026).
    // Only the fields sent are written; a field sent as '' clears that cell. Columns are found by
    // header name (SoilTracks adds "Archived" at the end, so positions past 13 are not fixed);
    // TreeShrubCount and SqFt_BareGround are added at the end the first time they are needed.
    if (action === 'updateCustomerContact') {
      var lock = LockService.getScriptLock();
      lock.waitLock(20000);
      try {
        var sheet = getOrCreate(ss, 'Customers');
        var hdr = sheet.getRange(1,1,1,sheet.getLastColumn()).getValues()[0];
        var norm = function(s){ return String(s).trim().toLowerCase().replace(/[_\s]/g,''); };
        var colOf = function(name) {
          var want = norm(name);
          for (var c = 0; c < hdr.length; c++) if (norm(hdr[c]) === want) return c + 1;
          return 0;
        };
        var ids = sheet.getRange(1, colOf('ID') || 1, sheet.getLastRow(), 1).getValues();
        var rowC = 0;
        for (var r = 1; r < ids.length; r++) if (String(ids[r][0]) === String(data.id)) { rowC = r + 1; break; }
        if (!rowC) return json({ status:'error', message:'Customer id not found: '+data.id });
        var fields = [
          { key:'phone',          header:'Phone',           text:true  },
          { key:'email',          header:'Email',           text:true  },
          { key:'treeShrubCount', header:'TreeShrubCount',  text:false },
          { key:'bareGroundSqft', header:'SqFt_BareGround', text:false }
        ];
        var wrote = [];
        fields.forEach(function(f) {
          if (data[f.key] === undefined || data[f.key] === null) return;
          var col = colOf(f.header);
          if (!col) { col = hdr.length + 1; sheet.getRange(1, col).setValue(f.header); hdr.push(f.header); }
          var cell = sheet.getRange(rowC, col);
          var val = String(data[f.key]).trim();
          if (f.text) { cell.setNumberFormat('@'); cell.setValue(val); }
          else cell.setValue(val === '' ? '' : (isNaN(Number(val)) ? val : Number(val)));
          wrote.push(f.header);
        });
        if (wrote.length) sheet.getRange(rowC, colOf('UpdatedAt') || 13).setValue(new Date().toISOString());
        return json({ status:'ok', wrote: wrote });
      } finally {
        lock.releaseLock();
      }
    }

    if (action === 'deleteCustomer') {
      var sheet = getOrCreate(ss, 'Customers');
      var rows  = sheet.getDataRange().getValues();
      var h2    = rows[0].map(function(c){return String(c).trim().toLowerCase().replace(/_/g,'');});
      var idCol = h2.indexOf('id'); if(idCol<0) idCol=0;
      for (var i = rows.length-1; i >= 1; i--) {
        if (String(rows[i][idCol]) === String(data.id)) {
          sheet.deleteRow(i+1);
          return json({ status:'ok' });
        }
      }
      return json({ status:'ok' });
    }

    // ── SERVICES ───────────────────────────────────────────────
    if (action === 'saveServices') {
      saveServicesJson(ss, String(data.services || ''));
      return json({ status:'ok' });
    }

    // ── PRODUCTS ───────────────────────────────────────────────
    if (action === 'getProducts') {
      return json({ status:'ok', data:getProducts(ss) });
    }
    if (action === 'addProduct') {
      var sheet = getOrCreate(ss, 'Products');
      ensureProductHeader(sheet);
      sheet.appendRow([data.product, data.activeIng||'', data.epa||'',
        data.rate||'', data.method||'', data.targetPest||'',
        data.notes||'', new Date().toLocaleDateString()]);
      return json({ status:'ok' });
    }
    if (action === 'updateProduct') {
      var sheet = getOrCreate(ss, 'Products');
      var rows  = sheet.getDataRange().getValues();
      for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][0]).trim().toLowerCase() === String(data.originalName).trim().toLowerCase()) {
          sheet.getRange(i+1,1,1,7).setValues([[data.product,
            data.activeIng||'', data.epa||'', data.rate||'',
            data.method||'', data.targetPest||'', data.notes||'']]);
          return json({ status:'ok' });
        }
      }
      return json({ status:'ok' });
    }
    if (action === 'deleteProduct') {
      var sheet = getOrCreate(ss, 'Products');
      var rows  = sheet.getDataRange().getValues();
      for (var i = rows.length-1; i >= 1; i--) {
        if (String(rows[i][0]).trim().toLowerCase() === String(data.product).trim().toLowerCase()) {
          sheet.deleteRow(i+1);
          return json({ status:'ok' });
        }
      }
      return json({ status:'ok' });
    }

    // ── APPEND LOG ENTRY ───────────────────────────────────────
    if (action === 'appendLog') {
      var tab   = data.tab || 'Log';
      var sheet = getOrCreate(ss, tab);
      if (sheet.getLastRow() === 0) sheet.appendRow(data.headers);
      // Keep the header row as wide as the rows being written, so a column
      // added later (Site Address) does not sit under a blank heading.
      if (data.headers && data.headers.length > sheet.getLastColumn()) {
        sheet.getRange(1,1,1,data.headers.length).setValues([data.headers]);
      }
      // A resend after a lost reply must not double a row in the legal log: the app sends the
      // entry's own ID (last column, "Entry ID"), and a row already carrying it is not appended
      // again. The lock stops two copies arriving at once from both getting through.
      var eid = data.entryId ? String(data.entryId) : '';
      var lock = LockService.getScriptLock();
      lock.waitLock(20000);
      try {
        if (eid && sheet.getLastRow() > 1) {
          var hdr = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
          var col = hdr.indexOf('Entry ID');
          if (col >= 0) {
            var ids = sheet.getRange(2, col + 1, sheet.getLastRow() - 1, 1).getDisplayValues();
            for (var k = 0; k < ids.length; k++) {
              if (ids[k][0] === eid) return json({ status:'ok', duplicate:true });
            }
          }
        }
        sheet.appendRow(data.row);
        SpreadsheetApp.flush();
      } finally {
        lock.releaseLock();
      }
      return json({ status:'ok' });
    }

    // ── SYNC QUEUE ─────────────────────────────────────────────
    if (action === 'syncQueue') {
      var sheet = getOrCreate(ss, 'SyncQueue');
      if (sheet.getLastRow() === 0) sheet.appendRow(['Timestamp','Type','Payload']);
      sheet.appendRow([new Date().toISOString(), data.type||'entry',
        JSON.stringify(data.payload||{})]);
      return json({ status:'ok' });
    }

    // ── UPDATE LOG (corrections) ───────────────────────────────
    if (action === 'updateLogColumn') {
      var sheet = ss.getSheetByName(data.tab);
      if (!sheet) return json({ status:'error', message:'Tab not found: '+data.tab });
      var rows = sheet.getLastRow() - 1;
      if (rows !== (data.values||[]).length)
        return json({ status:'error', message:'Row mismatch on '+data.tab+': sheet has '+rows+', got '+(data.values||[]).length });
      var vals = data.values.map(function(v){ return [v]; });
      sheet.getRange(2, data.col, vals.length, 1).setValues(vals);
      return json({ status:'ok', rows:vals.length });
    }

    if (action === 'updateLogCell') {
      var sheet = ss.getSheetByName(data.tab);
      if (!sheet) return json({ status:'error', message:'Tab not found: '+data.tab });
      sheet.getRange(data.row, data.col).setValue(data.value);
      return json({ status:'ok' });
    }

    // Delete one log row. Requires the customer name to match, so a stale
    // row number cannot quietly delete somebody else's record.
    if (action === 'deleteLogRow') {
      var sheet = ss.getSheetByName(data.tab);
      if (!sheet) return json({ status:'error', message:'Tab not found: '+data.tab });
      var got = String(sheet.getRange(data.row, 3).getValue()).trim();
      if (got !== String(data.confirmCustomer||'').trim())
        return json({ status:'error', message:'Row '+data.row+' is "'+got+'", not "'+data.confirmCustomer+'". Nothing deleted.' });
      sheet.deleteRow(data.row);
      return json({ status:'ok', deleted:got });
    }

    return json({ status:'error', message:'Unknown action: '+action });

  } catch(err) {
    return json({ status:'error', message:err.toString() });
  }
}

// ── CELL VALUE HELPER ──────────────────────────────────────────────
function cellStr(val) {
  if (val === null || val === undefined || val === '') return '';
  if (val instanceof Date) {
    var yr = val.getFullYear();
    // 1899/1900 = time-only value stored as date (Google Sheets quirk)
    if (yr === 1899 || yr === 1900) {
      var h = val.getUTCHours(), m = val.getUTCMinutes();
      var ap = h >= 12 ? 'PM' : 'AM';
      h = h % 12 || 12;
      return h + ':' + (m < 10 ? '0' : '') + m + ' ' + ap;
    }
    // Use LOCAL date (not UTC) to avoid timezone shifting the date
    var mo = String(val.getMonth() + 1).padStart(2, '0');
    var dy = String(val.getDate()).padStart(2, '0');
    return mo + '/' + dy + '/' + yr;
  }
  var s = String(val).trim();
  return s;
}

// Format a Date as MM/DD/YYYY using local timezone
function fmtDate(d) {
  return String(d.getMonth()+1).padStart(2,'0') + '/'
       + String(d.getDate()).padStart(2,'0') + '/'
       + d.getFullYear();
}

// ── READ HELPERS ───────────────────────────────────────────────────
function getCustomers(ss) {
  var sheet = ss.getSheetByName('Customers');
  if (!sheet || sheet.getLastRow() < 2) return [];
  var rows = sheet.getDataRange().getValues();
  var h = rows[0].map(function(c){
    return String(c).trim().toLowerCase().replace(/_/g,'').replace(/\s/g,'');
  });
  var idCol=h.indexOf('id'), nameCol=h.indexOf('name');
  var sqLawnCol=h.indexOf('sqftlawn'); if(sqLawnCol<0) sqLawnCol=h.indexOf('sqft');
  var sqPHCCol=h.indexOf('sqftphc'), sqPestCol=h.indexOf('sqftpest'),
      sqAquaticCol=h.indexOf('sqftaquatic');
  var addrCol=h.indexOf('address'), cityCol=h.indexOf('city'),
      stateCol=h.indexOf('state'), zipCol=h.indexOf('zip');
  if(nameCol<0){nameCol=1;idCol=0;sqLawnCol=2;sqPHCCol=3;sqPestCol=4;sqAquaticCol=5;}
  var out=[];
  for(var i=1;i<rows.length;i++){
    var name=String(rows[i][nameCol]||'').trim();
    if(!name) continue;
    out.push({
      id:          idCol>=0?String(rows[i][idCol]):'imp_'+i,
      name:        name,
      sqFt:        sqLawnCol>=0?String(rows[i][sqLawnCol]||''):'',
      sqFtLawn:    sqLawnCol>=0?String(rows[i][sqLawnCol]||''):'',
      sqFtPHC:     sqPHCCol>=0?String(rows[i][sqPHCCol]||''):'',
      sqFtPest:    sqPestCol>=0?String(rows[i][sqPestCol]||''):'',
      sqFtAquatic: sqAquaticCol>=0?String(rows[i][sqAquaticCol]||''):'',
      address:     addrCol>=0?String(rows[i][addrCol]||''):'',
      city:        cityCol>=0?String(rows[i][cityCol]||''):'',
      state:       stateCol>=0?String(rows[i][stateCol]||''):'',
      zip:         zipCol>=0?String(rows[i][zipCol]||''):''
    });
  }
  return out;
}

// Services JSON lives in column B of the DATA rows. Google Sheets refuses any
// cell over 50,000 characters, so once it outgrows B2 it continues in B3, B4 …
// in pieces of at most SERVICES_CHUNK characters, and reading joins them.
// While it fits in one cell, B2 is written exactly as it always was.
// Pieces after the first start with "~" so Sheets keeps them as plain text
// (one starting with "=", "-" or digits would be turned into a formula or
// number). FieldPro's backend reads and writes this tab the same way.
var SERVICES_CHUNK = 40000;
var SERVICES_MIN_ROWS = 12;

function getServices(ss) {
  var sheet = ss.getSheetByName('Services');
  if(!sheet || sheet.getLastRow()<1) return null;
  var rows = sheet.getDataRange().getValues();
  var text = '';
  for(var i=0;i<rows.length;i++){
    if(String(rows[i][0]).trim().toUpperCase()==='DATA' && rows[i][1]){
      var piece = String(rows[i][1]);
      text += piece.charAt(0)==='~' ? piece.slice(1) : piece;
    }
  }
  if(!text) return null;
  try{ return JSON.parse(text); }catch(e){ return null; }
}

function saveServicesJson(ss, text) {
  var sheet = getOrCreate(ss, 'Services');
  var rows = [['Key','Value']];
  var i = 0;
  while (i < text.length) {
    var end = Math.min(i + SERVICES_CHUNK, text.length);
    // Never split an emoji (or other two-part character) across two cells
    var code = text.charCodeAt(end - 1);
    if (end < text.length && code >= 0xD800 && code <= 0xDBFF) end--;
    rows.push(['DATA', (i ? '~' : '') + text.slice(i, end)]);
    i = end;
  }
  // One write that also blanks any leftover pieces (at least SERVICES_MIN_ROWS
  // rows), so FieldPro saving at the same moment can't leave a stale piece behind.
  var n = Math.max(rows.length, sheet.getLastRow(), SERVICES_MIN_ROWS);
  while (rows.length < n) rows.push(['','']);
  sheet.getRange(1, 1, n, 2).setValues(rows);
}

function getProducts(ss) {
  var sheet = ss.getSheetByName('Products');
  if(!sheet || sheet.getLastRow()<2) return [];
  var rows = sheet.getDataRange().getValues();
  var h = rows[0].map(function(c){
    return String(c).trim().toLowerCase().replace(/\s/g,'').replace(/#/g,'');
  });
  var pCol=h.indexOf('productname'); if(pCol<0) pCol=0;
  var aiCol=h.indexOf('activeingredient'); if(aiCol<0) aiCol=1;
  var eCol=h.indexOf('epareg'); if(eCol<0) eCol=2;
  var rCol=h.indexOf('rate'); if(rCol<0) rCol=3;
  var mCol=h.indexOf('method'); if(mCol<0) mCol=4;
  var tCol=h.indexOf('targetpest'); if(tCol<0) tCol=5;
  var nCol=h.indexOf('notes'); if(nCol<0) nCol=6;
  var out=[];
  for(var i=1;i<rows.length;i++){
    var name=String(rows[i][pCol]||'').trim();
    if(!name) continue;
    out.push({
      product:    name,
      activeIng:  String(rows[i][aiCol]||''),
      epa:        String(rows[i][eCol]||''),
      rate:       String(rows[i][rCol]||''),
      method:     String(rows[i][mCol]||''),
      targetPest: String(rows[i][tCol]||''),
      notes:      String(rows[i][nCol]||'')
    });
  }
  return out;
}

function getOrCreate(ss, name) {
  return ss.getSheetByName(name) || ss.insertSheet(name);
}
function ensureCustomerHeader(sheet) {
  if(sheet.getLastRow()===0)
    sheet.appendRow(['ID','Name','SqFt_Lawn','SqFt_PHC','SqFt_Pest','SqFt_Aquatic',
                     'Address','City','State','Zip','Phone','Email','UpdatedAt']);
}
function ensureProductHeader(sheet) {
  if(sheet.getLastRow()===0)
    sheet.appendRow(['Product Name','Active Ingredient','EPA Reg #','Rate','Method','Target Pest','Notes','Added']);
}
function json(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ── TESTS ──────────────────────────────────────────────────────────
function testGetLog() {
  var ss    = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName('Mar_2026');
  if(!sheet){ Logger.log('Mar_2026 NOT FOUND'); return; }
  var rows  = sheet.getDataRange().getValues();
  Logger.log('Total rows: ' + (rows.length-1));
  for(var i=1;i<=Math.min(5,rows.length-1);i++){
    Logger.log('Row '+i+': date='+cellStr(rows[i][0])+' | customer='+rows[i][2]);
  }
}
function testAPI() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  Logger.log('Customers: ' + getCustomers(ss).length);
  Logger.log('Services: ' + (getServices(ss)?'found':'none'));
  Logger.log('Products: ' + getProducts(ss).length);
}


/* ════════════════════════════════════════════════════════════
   NIGHTLY BACKUP  —  paste this into the Apps Script project,
   then run setupNightlyBackup() ONE time.

   What it does every night around 2am:
     1. Makes a complete dated copy of the spreadsheet
     2. Puts it in a Google Drive folder called "LPP App Backups"
     3. Deletes copies older than the newest 30

   Restoring = open the dated copy, File > Make a copy.
   Nothing in this file touches your live data. It only reads.
   ════════════════════════════════════════════════════════════ */

// ---- SETTINGS -------------------------------------------------
// If the top of your main script has a sheet ID, paste the same
// one here. If your script uses getActiveSpreadsheet(), you can
// leave this as '' and it will figure it out on its own.
var BACKUP_SHEET_ID = '1ZLuqBz61IXa5CEQieNQbhTLxH6EJYGmxJiXjeyaswa0';

var BACKUP_LABEL    = 'LPP Log';        // name shown on each copy
var BACKUP_FOLDER   = 'LPP App Backups'; // Drive folder name
var BACKUP_KEEP     = 30;                // how many to keep
// ---------------------------------------------------------------


/** Run this ONCE. Installs the nightly schedule. */
function setupNightlyBackup() {
  // Remove any older copy of this same schedule so it can't double up
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'runNightlyBackup') {
      ScriptApp.deleteTrigger(t);
    }
  });

  ScriptApp.newTrigger('runNightlyBackup')
    .timeBased()
    .atHour(2)
    .everyDays(1)
    .create();

  // Take one right now so you can see it worked
  var file = runNightlyBackup();
  Logger.log('Nightly backup is on. First copy: ' + file.getName());
  return file.getName();
}


/** Makes one dated copy. Runs automatically; safe to run by hand. */
function runNightlyBackup() {
  var ss     = _backupGetSpreadsheet_();
  var folder = _backupGetFolder_(BACKUP_FOLDER);
  var stamp  = Utilities.formatDate(new Date(),
                 Session.getScriptTimeZone(), 'yyyy-MM-dd HH-mm');
  var name   = BACKUP_LABEL + ' backup ' + stamp;

  var copy = DriveApp.getFileById(ss.getId()).makeCopy(name, folder);
  _backupPrune_(folder);
  return copy;
}


/** Deletes the oldest copies once there are more than BACKUP_KEEP. */
function _backupPrune_(folder) {
  var mine = [];
  var it = folder.getFilesByType(MimeType.GOOGLE_SHEETS);
  while (it.hasNext()) {
    var f = it.next();
    if (f.getName().indexOf(BACKUP_LABEL + ' backup ') === 0) {
      mine.push(f);
    }
  }

  mine.sort(function (a, b) {
    return b.getDateCreated() - a.getDateCreated(); // newest first
  });

  for (var i = BACKUP_KEEP; i < mine.length; i++) {
    mine[i].setTrashed(true);
  }
}


function _backupGetFolder_(name) {
  var it = DriveApp.getFoldersByName(name);
  return it.hasNext() ? it.next() : DriveApp.createFolder(name);
}


function _backupGetSpreadsheet_() {
  if (BACKUP_SHEET_ID) return SpreadsheetApp.openById(BACKUP_SHEET_ID);
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  throw new Error(
    'Put this project\'s sheet ID in BACKUP_SHEET_ID at the top of ' +
    'nightly-backup.gs. It is the long code in the sheet\'s web address, ' +
    'between /d/ and /edit.'
  );
}
