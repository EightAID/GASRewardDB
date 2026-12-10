/**
 * Unity・Godot 共通の報酬コード API。ゲームはこのウェブアプリを通じて発行・受取を行う。
 * 初回は対象のスプレッドシートから setupRewardCodes を実行し、その後ウェブアプリとして公開する。
 */
const MAX_REQUEST_LENGTH = 4096;
const LOCK_TIMEOUT_MS = 10000;

// RewardCodes の1行目は列名、2行目は型。COLUMN は getValues() が返す配列の添字を表す。
const REWARD_SHEET = 'RewardCodes';
const LEGACY_WIDTH = 8;
const HEADERS = ['claimId', 'codeHash', 'issuedAt', 'claimedAt', 'rewardId', 'issuerUser', 'recipientUser', '備考', 'usage'];
const TYPES = ['string', 'string', 'DateTime', 'DateTime', 'string', 'string', 'string', 'string', 'string'];
const CLAIM_SHEET = 'RewardClaims';
const CLAIM_HEADERS = ['claimId', 'codeId', 'claimedAt', 'rewardId', 'recipientUser', 'requestId'];
const CLAIM_TYPES = ['string', 'string', 'DateTime', 'string', 'string', 'string'];
const SPREADSHEET_ID_KEY = 'rewardSpreadsheetId';
const DATA_ROW = 3;
const DATETIME_FORMAT = 'yyyy-mm-dd hh:mm:ss.000';
const USAGE_SINGLE = 'single';
const USAGE_REUSABLE = 'reusable';
const MOCHINUI_REWARD_KEY = 'MOCHINUI_REWARD_KEY';
const MOCHINUI_REWARD_ISSUERS = {
  MochinuiSpecialReward: /^mochinui-[a-f0-9]{64}$/,
  zundoko_cc_mochi: /^mochinui-test-[a-f0-9]{64}$/,
};
const COLUMN = { id: 0, hash: 1, issuedAt: 2, claimedAt: 3, rewardId: 4, issuerUser: 5, recipientUser: 6, note: 7, usage: 8 };
const CLAIM_COLUMN = { id: 0, codeId: 1, claimedAt: 2, rewardId: 3, recipientUser: 4, requestId: 5 };

// シート編集者が開いたときだけ、発行操作の入口を追加する。
function onOpen() {
  SpreadsheetApp.getUi().createMenu('報酬コード')
    .addItem('使い切りコードを発行', 'issueSingleRewardFromSheet')
    .addItem('繰り返し利用コードを発行', 'issueReusableRewardFromSheet')
    .addToUi();
}

function issueSingleRewardFromSheet() {
  issueFromSheet_(USAGE_SINGLE);
}

function issueReusableRewardFromSheet() {
  issueFromSheet_(USAGE_REUSABLE);
}

// 入力待ちで処理が中断されるため、入力を受け付けてから共通発行処理のロックを取得する。
function issueFromSheet_(usage) {
  const ui = SpreadsheetApp.getUi();
  const reward = ui.prompt('報酬コードの発行', '報酬IDを入力してください。', ui.ButtonSet.OK_CANCEL);
  if (reward.getSelectedButton() !== ui.Button.OK) return;
  const note = ui.prompt('報酬コードの発行', '台帳に残す備考を入力してください。空欄でも発行できます。', ui.ButtonSet.OK_CANCEL);
  if (note.getSelectedButton() !== ui.Button.OK) return;

  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    if (!spreadsheet || spreadsheet.getId() !== PropertiesService.getScriptProperties().getProperty(SPREADSHEET_ID_KEY)) {
      fail_('not_configured');
    }
    const request = { action: 'issue', rewardId: reward.getResponseText().trim(), usage };
    const result = processReward_(spreadsheet, request, note.getResponseText());
    // 既存のシート権限だけで、コピー用の原文を発行した編集者に表示する。
    ui.alert('報酬コードを発行しました',
      result.code + '\n\nコードを選択してコピーしてください。閉じると再表示できません。', ui.ButtonSet.OK);
  } catch (error) {
    const messages = {
      reward_id_required: '報酬IDを入力してください。',
      invalid_reward_id: '報酬IDは半角英字で始まる96文字以内の英数字、下線、ピリオド、ハイフンで入力してください。',
      invalid_request: '備考は160文字以内で入力してください。',
      not_configured: '先に Apps Script から setupRewardCodes を実行してください。',
      invalid_schema: '報酬台帳の列構成を確認してください。',
      busy: '台帳を処理中です。時間をおいてからお試しください。',
    };
    ui.alert('発行できませんでした', messages[error.rewardStatus] || '実行ログと台帳を確認してください。', ui.ButtonSet.OK);
    if (!error.rewardStatus) console.error(error.name);
  }
}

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
  const width = rewardLedgerWidth_(sheet);
  const claims = spreadsheet.getSheetByName(CLAIM_SHEET) || spreadsheet.insertSheet(CLAIM_SHEET);
  if (claims.getLastRow() === 0) {
    writeRewardRows_(claims, 1, [CLAIM_HEADERS, CLAIM_TYPES]);
  }
  // 旧履歴の先頭にある派生キーの列だけを取り除き、受取記録を引き継ぐ。
  if (claimLedgerOffset_(claims) === 1) claims.deleteColumn(1);
  // 既存の受取日時とハッシュに触れず、空欄の旧行は使い切りとして扱う。
  if (width === LEGACY_WIDTH) {
    ensureRewardSheetSize_(sheet, 2, HEADERS.length);
    sheet.getRange(1, COLUMN.usage + 1, 2, 1).setValues([[HEADERS[COLUMN.usage]], [TYPES[COLUMN.usage]]]);
  }
  sheet.getRange(1, 1, 1, HEADERS.length)
    .setBackground('#ccebd1').setFontColor('#19334b').setFontWeight('bold');
  sheet.getRange(2, 1, 1, TYPES.length).setBackground('#fff2cc').setFontColor('#19334b');
  sheet.setFrozenRows(DATA_ROW - 1);
  sheet.setColumnWidths(1, HEADERS.length, 170);
  sheet.setColumnWidth(COLUMN.note + 1, 265);
  sheet.setColumnWidth(COLUMN.rewardId + 1, 190);
  sheet.setColumnWidths(COLUMN.issuerUser + 1, 2, 185);
  claims.getRange(1, 1, 1, CLAIM_HEADERS.length)
    .setBackground('#ccebd1').setFontColor('#19334b').setFontWeight('bold');
  claims.getRange(2, 1, 1, CLAIM_TYPES.length).setBackground('#fff2cc').setFontColor('#19334b');
  claims.setFrozenRows(DATA_ROW - 1);
  claims.setColumnWidths(1, CLAIM_HEADERS.length, 190);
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
  const actions = ['issue', 'get_reward', 'account_issue', 'account_status'];
  if (!request || !actions.includes(request.action)) {
    fail_('invalid_request');
  }
  return request;
}

// 台帳の読み取りから更新までを同じロック内で行い、並行した要求が古い状態で判定するのを防ぐ。
function handleReward_(request) {
  const properties = PropertiesService.getScriptProperties();
  const spreadsheetId = properties.getProperty(SPREADSHEET_ID_KEY);
  if (!spreadsheetId) fail_('not_configured');
  const key = properties.getProperty(MOCHINUI_REWARD_KEY);
  if (request.action === 'account_issue' || request.action === 'account_status') {
    verifyMochinuiRequest_(request, key);
    const code = request.action === 'account_issue' ? mochinuiAccountCode_(request, key) : '';
    return processReward_(SpreadsheetApp.openById(spreadsheetId), request, 'もちぬいパラダイス', code);
  }
  let note = '';
  if (request.action === 'issue') {
    if (key && Object.hasOwn(MOCHINUI_REWARD_ISSUERS, request.rewardId)) fail_('forbidden');
    note = readNote_(request.note64 ?? '');
  }
  return processReward_(SpreadsheetApp.openById(spreadsheetId), request, note);
}

// ウェブとシートで同じ入力検証・重複判定・台帳更新を使う。
function processReward_(spreadsheet, request, note, accountCode) {
  return withRewardLock_(() => {
    const sheet = spreadsheet.getSheetByName(REWARD_SHEET);
    const width = rewardLedgerWidth_(sheet);

    const count = sheet.getLastRow() - DATA_ROW + 1;
    if (request.action === 'account_issue' || request.action === 'account_status') {
      const row = findMochinuiReward_(request, sheet, count, width);
      if (request.action === 'account_issue') {
        return issueMochinuiReward_(request, sheet, row, count + DATA_ROW, width, note, accountCode);
      }
      if (!row || !request.knownCode || row[COLUMN.hash] !== digest_(request.knownCode.replace(/-/g, ''))) fail_('code_not_found');
      if (row[COLUMN.claimedAt] !== '') fail_('already_claimed');
      return { ok: true, status: 'available' };
    }
    const rows = count > 0 ? sheet.getRange(DATA_ROW, 1, count, width).getValues() : [];
    if (request.action === 'issue') {
      const usage = readUsage_(request.usage);
      if (usage === USAGE_REUSABLE) rewardClaims_(spreadsheet, width);
      return issue_(request, sheet, rows, width, usage, note);
    }

    const index = findCode_(rows, request.code);
    const row = rows[index];
    if (!row) fail_('invalid_code');
    if (readUsage_(row[COLUMN.usage] === '' ? USAGE_SINGLE : row[COLUMN.usage]) === USAGE_REUSABLE) {
      const { sheet: claims, offset } = rewardClaims_(spreadsheet, width);
      return redeemReusable_(claims, offset, row, request);
    }
    return redeem_(sheet, row, index, request.recipientUser);
  });
}

// 本人確認済みのもちぬいGASだけに、同じアカウントのコードを取得させる。
function verifyMochinuiRequest_(request, key) {
  if (!key || !/^[a-f0-9]{64}$/.test(key)) fail_('not_configured');
  const { action, rewardId, issuerUser, knownCode, issuedAt, signature } = request;
  if (typeof rewardId !== 'string' || !Object.hasOwn(MOCHINUI_REWARD_ISSUERS, rewardId) ||
      typeof issuerUser !== 'string' || !MOCHINUI_REWARD_ISSUERS[rewardId].test(issuerUser) ||
      typeof knownCode !== 'string' || (knownCode !== '' && !/^[a-f0-9]{8}(?:-[a-f0-9]{8}){3}$/.test(knownCode)) ||
      !Number.isSafeInteger(issuedAt) || Math.abs(Date.now() / 1000 - issuedAt) > 120 ||
      typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature)) fail_('forbidden');
  const message = JSON.stringify(['mochinui-account-reward-v1', action, rewardId, issuerUser, knownCode, issuedAt]);
  const expected = rewardHmac_(message, key);
  let mismatch = 0;
  for (let index = 0; index < expected.length; index++) {
    mismatch |= expected.charCodeAt(index) ^ signature.charCodeAt(index);
  }
  if (mismatch !== 0) fail_('forbidden');
}

// 本人に対応する候補行だけ読み、他の利用者の台帳データを転送しない。
function findMochinuiReward_(request, sheet, count, width) {
  if (count <= 0) return null;
  const matches = sheet.getRange(DATA_ROW, COLUMN.issuerUser + 1, count, 1)
    .createTextFinder(request.issuerUser).matchEntireCell(true).matchCase(true).findAll();
  for (const match of matches) {
    const [row] = sheet.getRange(match.getRow(), 1, 1, width).getValues();
    if (row[COLUMN.rewardId] !== request.rewardId) continue;
    if (row[COLUMN.usage] && row[COLUMN.usage] !== USAGE_SINGLE) fail_('already_issued');
    return row;
  }
  return null;
}

// コード原文を台帳へ保存せず、通信が途切れても同じ発行者には同じ値を生成する。
function mochinuiAccountCode_(request, key) {
  return rewardHmac_(JSON.stringify(['mochinui-account-code-v1', request.rewardId, request.issuerUser]), key).slice(0, 32);
}

// 台帳への記録後に通信が切れても、同じコードを返して重複発行を防ぐ。
function issueMochinuiReward_(request, sheet, existing, nextRow, width, note, accountCode) {
  if (!existing) return appendReward_(request.rewardId, request.issuerUser, sheet, nextRow, width, USAGE_SINGLE, note, accountCode);
  if (existing[COLUMN.claimedAt] !== '') fail_('already_claimed');
  if (existing[COLUMN.hash] === digest_(accountCode)) return { ok: true, status: 'issued', code: displayCode_(accountCode) };
  if (request.knownCode && existing[COLUMN.hash] === digest_(request.knownCode.replace(/-/g, ''))) {
    return { ok: true, status: 'issued', code: request.knownCode };
  }
  fail_('already_issued');
}

// 命令の署名とコード生成で同じUTF-8・16進数表現を使う。
function rewardHmac_(message, key) {
  return Utilities.computeHmacSha256Signature(message, key, Utilities.Charset.UTF_8)
    .map(byte => (byte & 255).toString(16).padStart(2, '0')).join('');
}

// 更新版のウェブアプリを先に公開しても、旧8列の台帳で使い切り処理を継続できる。
function rewardLedgerWidth_(sheet) {
  const width = sheet && sheet.getLastColumn() === LEGACY_WIDTH ? LEGACY_WIDTH : HEADERS.length;
  validateLedger_(sheet, HEADERS, TYPES, width);
  return width;
}

function rewardClaims_(spreadsheet, width) {
  if (width !== HEADERS.length) fail_('not_configured');
  const sheet = spreadsheet.getSheetByName(CLAIM_SHEET);
  return { sheet, offset: claimLedgerOffset_(sheet) };
}

// 更新版の公開から台帳移行までの間も、既存の7列形式で受取を処理する。
function claimLedgerOffset_(sheet) {
  if (sheet && sheet.getLastColumn() === CLAIM_HEADERS.length + 1) {
    const legacyHeaders = ['requestKey', ...CLAIM_HEADERS];
    const legacyTypes = ['string', ...CLAIM_TYPES];
    validateLedger_(sheet, legacyHeaders, legacyTypes, legacyHeaders.length);
    return 1;
  }
  validateLedger_(sheet, CLAIM_HEADERS, CLAIM_TYPES, CLAIM_HEADERS.length);
  return 0;
}

// 手編集などで列がずれた台帳には書き込まない。
function validateLedger_(sheet, headers, expectedTypes, width) {
  if (!sheet || sheet.getLastColumn() !== width || sheet.getLastRow() < 2) fail_('invalid_schema');
  const [header, types] = sheet.getRange(1, 1, 2, width).getValues();
  if (!headerMatches_(header, headers.slice(0, width)) || !headerMatches_(types, expectedTypes.slice(0, width))) fail_('invalid_schema');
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
function issue_(request, sheet, rows, width, usage, note, accountCode) {
  const { rewardId } = request;
  if (rewardId === undefined || rewardId === '') fail_('reward_id_required');
  if (!rewardId_(rewardId)) fail_('invalid_reward_id');
  const issuerUser = optionalUserId_(request.issuerUser);
  if (note.length > 160) fail_('invalid_request');
  const alreadyIssued = issuerUser !== '' && rows.some(row => row[COLUMN.rewardId] === rewardId && row[COLUMN.issuerUser] === issuerUser);
  if (alreadyIssued) fail_('already_issued');

  return appendReward_(rewardId, issuerUser, sheet, rows.length + DATA_ROW, width, usage, note, accountCode);
}

// 重複確認と同じロック内で、確認済みの末尾に一件だけ記録する。
function appendReward_(rewardId, issuerUser, sheet, nextRow, width, usage, note, accountCode) {
  const claimId = Utilities.getUuid();
  // 通常発行には管理IDとは別の乱数を使い、台帳にはコードのハッシュだけを保存する。
  const code = accountCode || Utilities.getUuid().replace(/-/g, '').toLowerCase();
  const row = [claimId, digest_(code), new Date(), '', rewardId, issuerUser, '', sheetNote_(note)];
  if (width === HEADERS.length) row.push(usage);
  writeRewardRows_(sheet, nextRow, [row]);
  return { ok: true, status: 'issued', code: displayCode_(code) };
}

// 有効な未使用コードの取得日時を確定してから、付与に使う報酬IDを返す。
function redeem_(sheet, row, index, rawRecipientUser) {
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

// 記名はコードごとに一度だけとし、無記名は操作IDで再試行と新規受取を区別する。
function redeemReusable_(claims, offset, row, request) {
  const rewardId = row[COLUMN.rewardId];
  if (!rewardId) fail_('reward_id_missing');
  const codeId = row[COLUMN.id];
  const recipientUser = optionalUserId_(request.recipientUser);
  if (recipientUser !== '' && findClaim_(claims, offset, codeId, CLAIM_COLUMN.recipientUser, recipientUser)) {
    fail_('already_claimed');
  }

  const requestId = request.requestId ?? '';
  if (recipientUser === '' && requestId === '') fail_('request_id_required');
  if (requestId !== '' && (typeof requestId !== 'string' || !/^[0-9a-f]{32}$/.test(requestId))) {
    fail_('invalid_request_id');
  }
  const receipt = requestId === '' ? null : findClaim_(claims, offset, codeId, CLAIM_COLUMN.requestId, requestId);
  if (receipt) {
    if (receipt[CLAIM_COLUMN.recipientUser] !== recipientUser) fail_('request_conflict');
    return { ok: true, status: 'redeemed', claimId: receipt[CLAIM_COLUMN.id], rewardId: receipt[CLAIM_COLUMN.rewardId] };
  }

  const claimId = Utilities.getUuid();
  const values = [claimId, codeId, new Date(), rewardId, recipientUser, requestId];
  if (offset === 1) values.unshift(requestId === '' ? '' : digest_(codeId + ':' + requestId));
  writeRewardRows_(claims, claims.getLastRow() + 1, [values], CLAIM_COLUMN.claimedAt + offset + 1, 1);
  return { ok: true, status: 'redeemed', claimId, rewardId };
}

// 受取者や操作IDの検索結果をコードIDで絞り、別コードの履歴とは独立して判定する。
function findClaim_(claims, offset, codeId, column, value) {
  const count = claims.getLastRow() - DATA_ROW + 1;
  if (count <= 0) return null;
  const matches = claims.getRange(DATA_ROW, column + offset + 1, count, 1)
    .createTextFinder(value).matchEntireCell(true).matchCase(true).findAll();
  for (const match of matches) {
    const [receipt] = claims.getRange(match.getRow(), offset + 1, 1, CLAIM_HEADERS.length).getValues();
    if (receipt[CLAIM_COLUMN.codeId] === codeId) return receipt;
  }
  return null;
}

// APIは文字列と数値を受け付け、台帳には従来どおり文字列で保存する。
function readUsage_(usage) {
  if (usage === undefined || usage === USAGE_SINGLE || usage === 0) return USAGE_SINGLE;
  if (usage === USAGE_REUSABLE || usage === 1) return USAGE_REUSABLE;
  fail_('invalid_usage');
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
function writeRewardRows_(sheet, startRow, rows, dateColumn = COLUMN.issuedAt + 1, dateWidth = 2) {
  const lastRow = startRow + rows.length - 1;
  ensureRewardSheetSize_(sheet, lastRow, rows[0].length);
  const range = sheet.getRange(startRow, 1, rows.length, rows[0].length).setNumberFormat('@');
  const firstDataRow = Math.max(startRow, DATA_ROW);
  if (lastRow >= firstDataRow) {
    sheet.getRange(firstDataRow, dateColumn, lastRow - firstDataRow + 1, dateWidth).setNumberFormat(DATETIME_FORMAT);
  }
  range.setValues(rows);
}

// 台帳がグリッドの最終行・最終列に達しても同じ書式で追記する。
function ensureRewardSheetSize_(sheet, lastRow, lastColumn) {
  const maxRows = sheet.getMaxRows();
  if (lastRow > maxRows) sheet.insertRowsAfter(maxRows, lastRow - maxRows);
  const maxColumns = sheet.getMaxColumns();
  if (lastColumn > maxColumns) sheet.insertColumnsAfter(maxColumns, lastColumn - maxColumns);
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
