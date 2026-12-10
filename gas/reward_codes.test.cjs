const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, 'Code.gs'), 'utf8');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const legacyHeaders = ['claimId', 'codeHash', 'issuedAt', 'claimedAt', 'rewardId', 'issuerUser', 'recipientUser', '備考'];
const legacyTypes = ['string', 'string', 'DateTime', 'DateTime', 'string', 'string', 'string', 'string'];
const requestId = () => randomUUID().replaceAll('-', '');

function createSheet(rows = []) {
  const cells = rows.map(row => row.slice());
  let maxRows = 3;
  let maxColumns = 8;
  return {
    cells,
    getLastColumn: () => Math.max(0, ...cells.map(row => row.length)),
    getLastRow: () => cells.length,
    getMaxRows: () => maxRows,
    getMaxColumns: () => maxColumns,
    insertRowsAfter: (last, count) => { maxRows = last + count; },
    insertColumnsAfter: (last, count) => { maxColumns = last + count; },
    setFrozenRows() {},
    setColumnWidth() {},
    setColumnWidths() {},
    getRange(firstRow, column, height = 1, width = 1) {
      assert(firstRow >= 1 && firstRow + height - 1 <= maxRows);
      assert(column >= 1 && column + width - 1 <= maxColumns);
      const range = {
        getValues: () => Array.from({ length: height }, (_, row) =>
          Array.from({ length: width }, (_, col) => cells[firstRow + row - 1]?.[column + col - 1] ?? '')),
        setValues(values) {
          assert.equal(values.length, height);
          values.forEach((row, offset) => {
            assert.equal(row.length, width);
            const target = cells[firstRow + offset - 1] ??= [];
            row.forEach((value, col) => { target[column + col - 1] = value; });
          });
          return range;
        },
        setBackground: () => range,
        setFontColor: () => range,
        setFontWeight: () => range,
        setNumberFormat: () => range,
        createTextFinder(key) {
          return {
            matchEntireCell(enabled) { assert.equal(enabled, true); return this; },
            findNext() {
              const index = range.getValues().findIndex(([cell]) => cell === key);
              return index < 0 ? null : { getRow: () => firstRow + index };
            },
          };
        },
      };
      return range;
    },
  };
}

function createRuntime(legacy = false) {
  const sheets = new Map();
  const properties = new Map([['rewardSpreadsheetId', 'db']]);
  const uiState = { items: new Map(), prompts: [], alert: '' };
  let locked = false;
  let busy = false;
  const ui = {
    Button: { OK: 'OK' },
    ButtonSet: { OK: 'OK', OK_CANCEL: 'OK_CANCEL' },
    createMenu: () => ({
      addItem(name, fn) { uiState.items.set(name, fn); return this; },
      addToUi() {},
    }),
    prompt() {
      assert(!locked);
      const answer = uiState.prompts.shift();
      return { getSelectedButton: () => answer === null ? 'CANCEL' : 'OK', getResponseText: () => answer };
    },
    alert(_title, message) { assert(!locked); uiState.alert = message; },
  };
  const db = {
    getId: () => 'db',
    getSheetByName: name => sheets.get(name),
    insertSheet(name) { const sheet = createSheet(); sheets.set(name, sheet); return sheet; },
  };
  if (legacy) sheets.set('RewardCodes', createSheet([legacyHeaders, legacyTypes]));
  const context = vm.createContext({
    console: { log() {}, error() {} },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => db,
      getUi: () => ui,
      openById(id) { assert.equal(id, 'db'); return db; },
      flush() { assert(locked); },
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: key => properties.get(key),
        setProperty: (key, value) => properties.set(key, value),
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock() { if (locked || busy) return false; locked = true; return true; },
        releaseLock() { assert(locked); locked = false; },
      }),
    },
    Utilities: {
      getUuid: randomUUID,
      computeDigest: (_algorithm, value) => [...createHash('sha256').update(value).digest()],
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      base64Decode: value => Buffer.from(value, 'base64'),
      newBlob: bytes => ({ getDataAsString: () => bytes.toString('utf8') }),
    },
    ContentService: { MimeType: { JSON: 'JSON' }, createTextOutput: value => ({ setMimeType: () => value }) },
  });
  vm.runInContext(source, context);
  const call = (action, fields) => JSON.parse(context.doPost({ postData: { contents: JSON.stringify({ action, ...fields }) } }));
  return {
    sheets, properties, uiState, context,
    setup: () => context.setupRewardCodes(),
    issue: fields => call('issue', { rewardId: 'Coin', ...fields }),
    redeem: (code, fields) => call('get_reward', { code, ...fields }),
    setBusy: value => { busy = value; },
  };
}

test('旧台帳の発行・引き換えを維持し、移行の再実行で履歴を保つ', () => {
  const app = createRuntime(true);
  const used = app.issue({ issuerUser: '001', note64: Buffer.from('確認').toString('base64') });
  const unused = app.issue({ issuerUser: '002' });
  assert.equal(app.redeem(used.code, { recipientUser: '003' }).status, 'redeemed');
  const ledger = app.sheets.get('RewardCodes').cells;
  assert.equal(ledger[2][5], '001');
  assert.equal(ledger[2][6], '003');
  assert.equal(ledger[2][7], '確認');
  const oldRows = ledger.slice(2).map(row => [...row]);
  app.setup();
  app.setup();
  assert.equal(ledger[0][8], 'usage');
  assert.deepEqual(ledger.slice(2), oldRows);
  assert.equal(app.redeem(used.code).status, 'already_claimed');
  assert.equal(app.redeem(unused.code).status, 'redeemed');
  assert.equal(app.issue({ issuerUser: '001' }).status, 'already_issued');
  const current = app.issue();
  assert.equal(ledger.at(-1)[8], 'single');
  assert.equal(app.redeem(current.code).status, 'redeemed');
  assert.equal(app.redeem(current.code).status, 'already_claimed');
});

test('繰り返し利用コードは管理APIかシートから発行し、再試行と新規受取を区別する', () => {
  const app = createRuntime();
  app.setup();
  const token = '12'.repeat(32);
  const reusable = { usage: 'reusable' };
  assert.equal(app.issue(reusable).status, 'forbidden');
  app.properties.set('rewardAdminTokenHash', sha256(token));
  assert.equal(app.issue({ ...reusable, adminToken: 'ab'.repeat(32) }).status, 'forbidden');
  assert.equal(app.issue({ usage: false }).status, 'invalid_usage');
  const issued = app.issue({ ...reusable, adminToken: token });
  assert.equal(issued.status, 'issued');
  assert.equal(app.redeem(issued.code).status, 'request_id_required');
  assert.equal(app.redeem(issued.code, { requestId: 'bad' }).status, 'invalid_request_id');
  const receiptRequest = { recipientUser: '001', requestId: requestId() };
  app.setBusy(true);
  assert.equal(app.redeem(issued.code, receiptRequest).status, 'busy');
  app.setBusy(false);
  const receipt = app.redeem(issued.code, receiptRequest);
  assert.equal(receipt.status, 'redeemed');
  assert.equal(receipt.rewardId, 'Coin');
  assert.deepEqual(app.redeem(issued.code.toUpperCase(), receiptRequest), receipt);
  assert.equal(app.redeem(issued.code, { ...receiptRequest, recipientUser: '002' }).status, 'request_conflict');
  const next = app.redeem(issued.code, { recipientUser: '001', requestId: requestId() });
  const other = app.redeem(issued.code, { recipientUser: '002', requestId: requestId() });
  assert.equal(new Set([receipt.claimId, next.claimId, other.claimId]).size, 3);
  assert.equal(app.sheets.get('RewardClaims').cells.length, 5);
  const ledger = app.sheets.get('RewardCodes').cells;
  assert.equal(ledger[2][3], '');
  assert.equal(ledger[2][8], 'reusable');
  assert(!JSON.stringify(ledger).includes(issued.code));

  app.context.onOpen();
  assert.equal(app.uiState.items.size, 2);
  app.uiState.prompts.push('Coin', null);
  app.context[app.uiState.items.get('繰り返し利用コードを発行')]();
  assert.equal(ledger.length, 3);
  app.properties.delete('rewardAdminTokenHash');
  app.uiState.prompts.push('Coin', '=1+1');
  app.context[app.uiState.items.get('繰り返し利用コードを発行')]();
  const sheetCode = app.uiState.alert.split('\n')[0];
  assert.equal(ledger[3][7], "'=1+1");
  assert.equal(ledger[3][8], 'reusable');
  assert.equal(app.redeem(sheetCode, receiptRequest).status, 'redeemed');
  app.uiState.prompts.push('Coin', '');
  app.context[app.uiState.items.get('使い切りコードを発行')]();
  const single = app.uiState.alert.split('\n')[0];
  assert.equal(app.redeem(single).status, 'redeemed');
  assert.equal(app.redeem(single).status, 'already_claimed');
});
