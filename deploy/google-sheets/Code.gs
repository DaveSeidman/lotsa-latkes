const QUESTIONS = ['oil', 'texture', 'topping', 'onion'];
const BALLOT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const TAB = 'Ballots';

function setup() {
  const spreadsheet = spreadsheet_();
  const sheet = spreadsheet.getSheetByName(TAB) || spreadsheet.insertSheet(TAB);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['ballot_id', ...QUESTIONS]);
    sheet.setFrozenRows(1);
  }
  return spreadsheet.getUrl();
}

function spreadsheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('BALLOTS_SHEET_ID');
  if (!id) throw new Error('Set BALLOTS_SHEET_ID in Script Properties.');
  return SpreadsheetApp.openById(id);
}

function ballotSheet_() {
  const sheet = spreadsheet_().getSheetByName(TAB);
  if (!sheet) throw new Error('Run setup once before deploying.');
  return sheet;
}

function readRows_(sheet) {
  const n = sheet.getLastRow() - 1;
  return n > 0 ? sheet.getRange(2, 1, n, QUESTIONS.length + 1).getValues() : [];
}

function tally_(rows, id) {
  const counts = Object.fromEntries(QUESTIONS.map((key) => [key, [0, 0]]));
  for (const row of rows) {
    QUESTIONS.forEach((key, i) => counts[key][row[i + 1]]++);
  }
  return { total: rows.length, voted: rows.some((row) => row[0] === id), counts };
}

function json_(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}

function doGet(event) {
  try {
    const ballot = event.parameter.ballot || '';
    const id = BALLOT_ID.test(ballot) ? ballot.toLowerCase() : null;
    return json_(tally_(readRows_(ballotSheet_()), id));
  } catch (error) {
    console.error(error.message);
    return json_({ error: 'The poll is temporarily unavailable. Please try again.' });
  }
}

function doPost(event) {
  let ballot;
  try {
    const raw = event.postData.contents;
    if (raw.length <= 2048) ballot = JSON.parse(raw);
  } catch {
    // The validation below reports an invalid ballot.
  }
  if (typeof ballot?.id !== 'string' || !BALLOT_ID.test(ballot.id) ||
      !QUESTIONS.every((key) => ballot.answers?.[key] === 0 || ballot.answers?.[key] === 1)) {
    return json_({ error: 'Choose one answer for all four questions.' });
  }

  const id = ballot.id.toLowerCase();
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(5000);
    const sheet = ballotSheet_();
    const rows = readRows_(sheet);
    if (!rows.some((row) => row[0] === id)) {
      const row = [id, ...QUESTIONS.map((key) => ballot.answers[key])];
      sheet.appendRow(row);
      SpreadsheetApp.flush();
      rows.push(row);
    }
    return json_(tally_(rows, id));
  } catch (error) {
    console.error(error.message);
    return json_({ error: 'The poll is temporarily unavailable. Please try again.' });
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}
