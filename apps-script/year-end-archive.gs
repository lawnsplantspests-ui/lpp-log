/* ════════════════════════════════════════════════════════════
   YEAR-END RECORD  —  paste this into the LPP Log Apps Script
   project (a new file next to the backend), then run
   setupYearEndArchive() ONE time.

   What it does every January 5th around 3am, for the year that
   just ended (e.g. 2026):
     1. Makes a new spreadsheet "LPP Log 2026 - final record" with a
        copy of each month tab (Jan_2026 … Dec_2026), in month order
     2. Saves a PDF of it next to it
     3. Puts both in the Drive folder "LPP Log Year-End Records"
     4. Hides the 2026 month tabs in the live sheet so the tab bar
        stays short. Hidden tabs still work: LPP Log and FieldPro
        read them exactly as before, and View > Hidden sheets shows them.

   It never deletes anything, never changes a log row, and runs only
   once per year (if the record file already exists it stops).
   Pennsylvania requires application records be kept at least 3 years
   (7 Pa. Code § 128.35(e)), so keep the record files; nothing here
   removes them.

   To make a record by hand: run archiveYearByHand() after setting
   the year in it.
   ════════════════════════════════════════════════════════════ */

var YE_SHEET_ID = '1ZLuqBz61IXa5CEQieNQbhTLxH6EJYGmxJiXjeyaswa0';
var YE_FOLDER   = 'LPP Log Year-End Records';
var YE_MONTHS   = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

/** Run this ONCE. Installs the yearly run (a monthly trigger that only acts in January). */
function setupYearEndArchive() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'runYearEndArchive') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('runYearEndArchive').timeBased().onMonthDay(5).atHour(3).create();
  Logger.log('Year-end record is on: every January 5th it saves last year.');
}

/** Runs on the 5th of every month; does its work only in January. */
function runYearEndArchive() {
  var now = new Date();
  if (now.getMonth() !== 0) return;
  archiveYear_(now.getFullYear() - 1, true);
}

/** Make a record by hand (does not hide tabs). Change the year first. */
function archiveYearByHand() {
  archiveYear_(2026, false);
}

function archiveYear_(year, hideTabs) {
  var ss = SpreadsheetApp.openById(YE_SHEET_ID);
  var tabs = YE_MONTHS
    .map(function (m) { return ss.getSheetByName(m + '_' + year); })
    .filter(function (s) { return s; });
  if (!tabs.length) { Logger.log('No month tabs for ' + year + '; nothing to do.'); return; }

  var folder = yeFolder_(YE_FOLDER);
  var name = 'LPP Log ' + year + ' - final record';
  if (folder.getFilesByName(name).hasNext()) {
    Logger.log('"' + name + '" already exists; not making another.');
    return;
  }

  var rec = SpreadsheetApp.create(name);
  var first = rec.getSheets()[0];
  tabs.forEach(function (s) {
    var c = s.copyTo(rec);
    c.setName(s.getName());
    if (c.isSheetHidden()) c.showSheet();
  });
  rec.deleteSheet(first);
  SpreadsheetApp.flush();

  var file = DriveApp.getFileById(rec.getId());
  file.moveTo(folder);
  folder.createFile(file.getBlob().getAs('application/pdf')).setName(name + '.pdf');

  if (hideTabs) {
    tabs.forEach(function (s) { if (!s.isSheetHidden()) s.hideSheet(); });
  }
  Logger.log('Saved ' + tabs.length + ' month tabs of ' + year + ' to "' + YE_FOLDER + '".');
}

function yeFolder_(name) {
  var it = DriveApp.getFoldersByName(name);
  return it.hasNext() ? it.next() : DriveApp.createFolder(name);
}
