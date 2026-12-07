/**
 * Unity・Godot 共通の報酬コード API。ゲームはこのウェブアプリを通じて発行・受取を行う。
 * 初回は対象のスプレッドシートから setupRewardCodes を実行し、その後ウェブアプリとして公開する。
 */
const MAX_REQUEST_LENGTH = 4096;
const LOCK_TIMEOUT_MS = 10000;

// RewardCodes の1行目は列名、2行目は型。COLUMN は getValues() が返す配列の添字を表す。
const REWARD_SHEET = 'RewardCodes';
const HEADERS = ['claimId', 'codeHash', 'issuedAt', 'claimedAt', 'rewardId', 'issuerUser', 'recipientUser', '備考'];
const TYPES = ['string', 'string', 'DateTime', 'DateTime', 'string', 'string', 'string', 'string'];
const SPREADSHEET_ID_KEY = 'rewardSpreadsheetId';
const DATA_ROW = 3;
const DATETIME_FORMAT = 'yyyy-mm-dd hh:mm:ss.000';
const COLUMN = { id: 0, hash: 1, issuedAt: 2, claimedAt: 3, rewardId: 4, issuerUser: 5, recipientUser: 6, note: 7 };

// シートから一度実行し、ウェブアプリでも同じスプレッドシートを開けるよう接続先を記録する。
function setupRewardCodes() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) throw new Error('スプレッドシートの「拡張機能 → Apps Script」から実行してください。');
  withRewardLock_(() => {
    setupRewardLedger_(spreadsheet);
    // 台帳の検証と書き込みが完了してから、ウェブアプリの接続先として記録する。
    SpreadsheetApp.flush();
    PropertiesService.getScriptProperties().setProperty(SPREADSHEET_ID_KEY, spreadsheet.getId());
  });
  console.log('REWARD_DB_READY');
}

// 再実行時は発行履歴を保持し、正しい列構成の台帳にだけ表示書式を適用する。
function setupRewardLedger_(spreadsheet) {
  const sheet = spreadsheet.getSheetByName(REWARD_SHEET) || spreadsheet.insertSheet(REWARD_SHEET);
  if (sheet.getLastRow() === 0) {
    writeRewardRows_(sheet, 1, [HEADERS, TYPES]);
  }
  validateLedger_(sheet);
  sheet.getRange(1, 1, 1, HEADERS.length)
    .setBackground('#ccebd1').setFontColor('#19334b').setFontWeight('bold');
  sheet.getRange(2, 1, 1, TYPES.length).setBackground('#fff2cc').setFontColor('#19334b');
  sheet.setFrozenRows(DATA_ROW - 1);
  sheet.setColumnWidths(1, HEADERS.length, 170);
  sheet.setColumnWidth(COLUMN.note + 1, 265);
  sheet.setColumnWidth(COLUMN.rewardId + 1, 190);
  sheet.setColumnWidths(COLUMN.issuerUser + 1, 2, 185);
}

// クライアントは status を見て処理を分岐するため、失敗時も同じ JSON 形式で返す。
function doPost(event) {
  try {
    const request = parseRewardRequest_(event);
    return json_(handleReward_(request));
  } catch (error) {
    if (!error.rewardStatus) console.error(error.name);
    return json_({ ok: false, status: error.rewardStatus || 'server_error' });
  }
}

// 不正な本文や未対応の操作は、シートを開く前に判定する。
function parseRewardRequest_(event) {
  const body = event && event.postData && event.postData.contents;
  if (!body || body.length > MAX_REQUEST_LENGTH) fail_('invalid_request');

  let request;
  try {
    request = JSON.parse(body);
  } catch (_) {
    fail_('invalid_request');
  }
  const actions = ['issue', 'get_reward'];
  if (!request || !actions.includes(request.action)) {
    fail_('invalid_request');
  }
  return request;
}

// 台帳の読み取りから更新までを同じロック内で行い、並行した要求が古い状態で判定するのを防ぐ。
function handleReward_(request) {
  const spreadsheetId = PropertiesService.getScriptProperties().getProperty(SPREADSHEET_ID_KEY);
  if (!spreadsheetId) fail_('not_configured');
  const spreadsheet = SpreadsheetApp.openById(spreadsheetId);
  return withRewardLock_(() => {
    const sheet = spreadsheet.getSheetByName(REWARD_SHEET);
    validateLedger_(sheet);

    const count = sheet.getLastRow() - DATA_ROW + 1;
    const rows = count > 0 ? sheet.getRange(DATA_ROW, 1, count, HEADERS.length).getValues() : [];
    if (request.action === 'issue') return issue_(request, sheet, rows);

    const index = findCode_(rows, request.code);
    return redeem_(sheet, rows[index], index, request.recipientUser);
  });
}

// 予期しない列構成に発行結果を書き込まないよう、RewardCodesタブを使う前に確認する。
function validateLedger_(sheet) {
  const width = HEADERS.length;
  if (!sheet || sheet.getLastColumn() !== width || sheet.getLastRow() < 2) fail_('invalid_schema');
  const [header, types] = sheet.getRange(1, 1, 2, width).getValues();
  if (!headerMatches_(header, HEADERS) || !headerMatches_(types, TYPES)) fail_('invalid_schema');
}

// 発行と受取の状態をシートに反映してから、次の要求に処理を渡す。
function withRewardLock_(execute) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_TIMEOUT_MS)) fail_('busy');
  try {
    const result = execute();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

// 発行者を識別できる場合だけ、同じ報酬の重複発行を防ぐ。
function issue_(request, sheet, rows) {
  const { rewardId } = request;
  if (rewardId === undefined || rewardId === '') fail_('reward_id_required');
  if (!rewardId_(rewardId)) fail_('invalid_reward_id');
  const issuerUser = optionalUserId_(request.issuerUser);
  const note = readNote_(request.note64 ?? '');
  const alreadyIssued = issuerUser !== '' && rows.some(row => row[COLUMN.rewardId] === rewardId && row[COLUMN.issuerUser] === issuerUser);
  if (alreadyIssued) fail_('already_issued');

  const claimId = Utilities.getUuid();
  // シートに残る管理IDとは別の乱数を発行し、コードのハッシュだけを保存する。
  const code = Utilities.getUuid().replace(/-/g, '').toLowerCase();
  const row = [claimId, digest_(code), new Date(), '', rewardId, issuerUser, '', sheetNote_(note)];
  writeRewardRows_(sheet, rows.length + DATA_ROW, [row]);
  return { ok: true, status: 'issued', code: displayCode_(code) };
}

// 有効な未使用コードの取得日時を確定してから、付与に使う報酬IDを返す。
function redeem_(sheet, row, index, rawRecipientUser) {
  if (!row) fail_('invalid_code');
  const rewardId = row[COLUMN.rewardId];
  if (!rewardId) fail_('reward_id_missing');
  const recipientUser = optionalUserId_(rawRecipientUser);
  if (row[COLUMN.claimedAt] !== '') fail_('already_claimed');
  const sheetRow = index + DATA_ROW;
  // 受取者IDの先頭のゼロを保つため、文字列として記録する。
  sheet.getRange(sheetRow, COLUMN.recipientUser + 1).setNumberFormat('@');
  sheet.getRange(sheetRow, COLUMN.claimedAt + 1, 1, 4)
    .setValues([[new Date(), row[COLUMN.rewardId], row[COLUMN.issuerUser], recipientUser]]);
  return { ok: true, status: 'redeemed', claimId: row[COLUMN.id], rewardId };
}

// 備考をコピーペーストしても先頭の等号を数式として登録しない。
function sheetNote_(value) {
  return value.startsWith('=') || value.startsWith("'") ? "'" + value : value;
}

// POST本文の文字コードに左右されず、日本語と改行を同じ備考に戻す。
function readNote_(value) {
  if (typeof value !== 'string' || value.length > 640 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) fail_('invalid_request');
  if (value === '') return '';
  let note;
  try {
    note = Utilities.newBlob(Utilities.base64Decode(value)).getDataAsString('UTF-8');
  } catch (_) {
    fail_('invalid_request');
  }
  if (note.length > 160) fail_('invalid_request');
  return note;
}

// 表示用の区切りや大文字・小文字をそろえてから、台帳のハッシュと照合する。
function findCode_(rows, rawCode) {
  if (typeof rawCode !== 'string' || rawCode.length > 64) return -1;
  const code = rawCode.trim().toLowerCase().replace(/-/g, '');
  if (!/^[a-f0-9]{32}$/.test(code)) return -1;
  const hash = digest_(code);
  return rows.findIndex(row => row[COLUMN.hash] === hash);
}

// IDの先頭のゼロを保ち、発行・受取日時をシートの日付時刻として保存する。
function writeRewardRows_(sheet, startRow, rows) {
  const lastRow = startRow + rows.length - 1;
  const maxRows = sheet.getMaxRows();
  if (lastRow > maxRows) sheet.insertRowsAfter(maxRows, lastRow - maxRows);
  const maxColumns = sheet.getMaxColumns();
  if (rows[0].length > maxColumns) sheet.insertColumnsAfter(maxColumns, rows[0].length - maxColumns);
  const range = sheet.getRange(startRow, 1, rows.length, rows[0].length).setNumberFormat('@');
  const firstDataRow = Math.max(startRow, DATA_ROW);
  if (lastRow >= firstDataRow) {
    sheet.getRange(firstDataRow, COLUMN.issuedAt + 1, lastRow - firstDataRow + 1, 2).setNumberFormat(DATETIME_FORMAT);
  }
  range.setValues(rows);
}

function headerMatches_(row, expected) {
  return !!row && expected.every((value, index) => row[index] === value);
}

// 報酬IDは英字、ユーザーIDは英数字で開始する。いずれもゲーム側と共有する識別子。
function rewardId_(value) {
  return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_.-]{0,95}$/.test(value);
}

// 記名の場合だけ形式を検証し、省略したIDは空欄で保存する。
function optionalUserId_(value) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}$/.test(value)) fail_('invalid_user_id');
  return value;
}

// GAS のダイジェストは符号付きバイト列。既存の台帳と同じ小文字の16進数64桁にそろえる。
function digest_(code) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, code, Utilities.Charset.UTF_8);
  return bytes.map(byte => (byte & 255).toString(16).padStart(2, '0')).join('');
}

// 手入力しやすいように発行時だけ区切りを入れる。照合時は findCode_ で取り除く。
function displayCode_(code) {
  return code.match(/.{8}/g).join('-');
}

// 呼び出し元へ返せるエラーに印を付ける。GAS 自体の例外は doPost で server_error にまとめる。
function fail_(status) {
  const error = new Error(status);
  error.rewardStatus = status;
  throw error;
}

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}
