const QUESTIONS = ['oiliness', 'thickness', 'topping'];
const BALLOT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const TAB = 'Ballots v5';
const FINGERPRINT = /^[0-9a-f]{64}$/;

function setup() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet() || spreadsheet_();
  PropertiesService.getScriptProperties().setProperty('BALLOTS_SHEET_ID', spreadsheet.getId());
  ballotSheet_(true, spreadsheet);
  return spreadsheet.getUrl();
}

function spreadsheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('BALLOTS_SHEET_ID');
  if (!id) throw new Error('Set BALLOTS_SHEET_ID in Script Properties.');
  return SpreadsheetApp.openById(id);
}

function ballotSheet_(create = false, spreadsheet = spreadsheet_()) {
  const sheet = spreadsheet.getSheetByName(TAB) || (create ? spreadsheet.insertSheet(TAB) : null);
  if (!sheet) return null;
  const headers = ['ballot_fingerprint', ...QUESTIONS];
  if (create && sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  }
  const actual = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  if (actual.some((value, i) => value !== headers[i])) throw new Error('Unexpected ballot headers.');
  return sheet;
}

function readRows_(sheet) {
  const n = sheet ? sheet.getLastRow() - 1 : 0;
  return n > 0 ? sheet.getRange(2, 1, n, QUESTIONS.length + 1).getValues() : [];
}

function isChoice_(value) {
  return value === 0 || value === 1;
}

function tally_(rows, id) {
  const counts = Object.fromEntries(QUESTIONS.map((key) => [key, [0, 0]]));
  const valid = rows.filter((row) => FINGERPRINT.test(row[0]) && QUESTIONS.every((_, i) => isChoice_(row[i + 1])));
  for (const row of valid) {
    QUESTIONS.forEach((key, i) => counts[key][row[i + 1]]++);
  }
  const ballot = valid.find((row) => row[0] === id);
  const answers = ballot ? Object.fromEntries(QUESTIONS.map((key, i) => [key, ballot[i + 1]])) : null;
  return { total: valid.length, voted: Boolean(ballot), answers, counts };
}

function fingerprint_(id) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, id.toLowerCase())
    .map((byte) => (byte & 255).toString(16).padStart(2, '0')).join('');
}

function json_(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}

function doGet(event) {
  try {
    const ballot = event.parameter.ballot || '';
    const id = BALLOT_ID.test(ballot) ? fingerprint_(ballot) : null;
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
      !QUESTIONS.every((key) => isChoice_(ballot.answers?.[key]))) {
    return json_({ error: 'Choose one answer for every question.' });
  }

  const id = fingerprint_(ballot.id);
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(5000);
    const sheet = ballotSheet_(true);
    const rows = readRows_(sheet);
    const index = rows.findIndex((row) => row[0] === id);
    const answers = QUESTIONS.map((key) => ballot.answers[key]);
    if (ballot.replace === true) {
      if (index < 0) return json_({ error: 'This ballot could not be found.' });
      sheet.getRange(index + 2, 2, 1, answers.length).setValues([answers]);
      rows[index] = [id, ...answers];
    } else if (index < 0) {
      const row = [id, ...answers];
      sheet.appendRow(row);
      rows.push(row);
    }
    SpreadsheetApp.flush();
    return json_(tally_(rows, id));
  } catch (error) {
    console.error(error.message);
    return json_({ error: 'The poll is temporarily unavailable. Please try again.' });
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}
