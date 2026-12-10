const assert = require('node:assert/strict');
const { createHash, createHmac, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, 'Code.gs'), 'utf8');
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
    deleteColumn(column) {
      cells.forEach(row => row.splice(column - 1, 1));
      maxColumns--;
    },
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
            matchCase(enabled) { assert.equal(enabled, true); return this; },
            findAll() {
              return range.getValues().flatMap(([cell], index) =>
                cell === key ? [{ getRow: () => firstRow + index }] : []);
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
      computeHmacSha256Signature: (value, key) => [...createHmac('sha256', key).update(value).digest()],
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
    sheets, uiState, context, properties, call,
    setup: () => context.setupRewardCodes(),
    issue: fields => call('issue', { rewardId: 'Coin', ...fields }),
    redeem: (code, fields) => call('get_reward', { code, ...fields }),
    setBusy: value => { busy = value; },
  };
}

test('本人確認済みの発行を再送しても1件になり、既存の使用状況と旧コードを照合する', () => {
  const app = createRuntime(true);
  const rewardId = 'zundoko_cc_mochi';
  const legacyIssuer = 'mochinui-test-' + '1'.repeat(64);
  const legacy = app.issue({ rewardId, issuerUser: legacyIssuer });
  const key = 'a'.repeat(64);
  app.properties.set('MOCHINUI_REWARD_KEY', key);
  const issuerUser = 'mochinui-test-' + '2'.repeat(64);
  const sign = (fields = {}) => {
    const request = { action: 'account_issue', rewardId, issuerUser, knownCode: '', issuedAt: Math.floor(Date.now() / 1000), ...fields };
    const message = JSON.stringify(['mochinui-account-reward-v1', request.action, request.rewardId, request.issuerUser,
      request.knownCode, request.issuedAt]);
    request.signature = createHmac('sha256', key).update(message).digest('hex');
    return request;
  };
  assert.equal(app.issue({ rewardId, issuerUser }).status, 'forbidden');
  assert.equal(app.call('account_issue', { ...sign(), issuerUser: legacyIssuer }).status, 'forbidden');
  assert.equal(app.call('account_issue', sign({ issuedAt: 0 })).status, 'forbidden');
  assert.equal(app.call('account_issue', sign({ issuerUser: legacyIssuer })).status, 'already_issued');
  assert.equal(app.call('account_issue', sign({ issuerUser: legacyIssuer, knownCode: legacy.code })).code, legacy.code);
  const first = app.call('account_issue', sign());
  assert.equal(first.status, 'issued');
  assert.equal(app.call('account_issue', sign()).code, first.code);
  const ledger = app.sheets.get('RewardCodes').cells;
  assert.equal(ledger.length, 4);
  const status = sign({ action: 'account_status', knownCode: first.code });
  assert.equal(app.call('account_status', { ...status, action: 'account_issue' }).status, 'forbidden');
  assert.equal(app.call('account_status', status).status, 'available');
  assert.equal(app.call('account_status', status).status, 'available');
  assert.equal(ledger[3][3], '');
  assert.equal(app.redeem(first.code).status, 'redeemed');
  assert.equal(app.call('account_status', status).status, 'already_claimed');
  assert.equal(app.call('account_issue', sign()).status, 'already_claimed');
  assert.equal(ledger.length, 4);
});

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

test('記名はコードごとに一度、無記名は操作ごとに受け取れる', () => {
  const app = createRuntime();
  app.setup();
  assert.equal(app.issue({ usage: false }).status, 'invalid_usage');
  assert.equal(app.issue({ usage: '1' }).status, 'invalid_usage');
  const issued = app.issue({ usage: 1 });
  assert.equal(issued.status, 'issued');
  assert.equal(app.redeem(issued.code).status, 'request_id_required');
  assert.equal(app.redeem(issued.code, { requestId: 'bad' }).status, 'invalid_request_id');
  const receiptRequest = { requestId: requestId() };
  app.setBusy(true);
  assert.equal(app.redeem(issued.code, receiptRequest).status, 'busy');
  app.setBusy(false);
  const receipt = app.redeem(issued.code, receiptRequest);
  assert.equal(receipt.status, 'redeemed');
  assert.equal(receipt.rewardId, 'Coin');
  assert.deepEqual(app.redeem(issued.code.toUpperCase(), receiptRequest), receipt);
  assert.equal(app.redeem(issued.code, { ...receiptRequest, recipientUser: '002' }).status, 'request_conflict');
  const next = app.redeem(issued.code, { requestId: requestId() });
  assert.equal(next.status, 'redeemed');

  const namedRequest = { recipientUser: '001', requestId: requestId() };
  const named = app.redeem(issued.code, namedRequest);
  assert.equal(named.status, 'redeemed');
  assert.equal(app.redeem(issued.code, namedRequest).status, 'already_claimed');
  assert.equal(app.redeem(issued.code, { recipientUser: '001', requestId: requestId() }).status, 'already_claimed');
  assert.equal(app.redeem(issued.code, { requestId: namedRequest.requestId }).status, 'request_conflict');
  const other = app.redeem(issued.code, { recipientUser: '002' });
  assert.equal(other.status, 'redeemed');
  assert.equal(app.redeem(issued.code, { recipientUser: '002' }).status, 'already_claimed');
  assert.equal(new Set([receipt.claimId, next.claimId, named.claimId, other.claimId]).size, 4);
  assert.equal(app.sheets.get('RewardClaims').cells.length, 6);
  const ledger = app.sheets.get('RewardCodes').cells;
  assert.equal(ledger[2][3], '');
  assert.equal(ledger[2][8], 'reusable');
  assert(!JSON.stringify(ledger).includes(issued.code));

  app.context.onOpen();
  assert.equal(app.uiState.items.size, 2);
  app.uiState.prompts.push('Coin', null);
  app.context[app.uiState.items.get('繰り返し利用コードを発行')]();
  assert.equal(ledger.length, 3);
  app.uiState.prompts.push('Coin', '=1+1');
  app.context[app.uiState.items.get('繰り返し利用コードを発行')]();
  const sheetCode = app.uiState.alert.split('\n')[0];
  assert.equal(ledger[3][7], "'=1+1");
  assert.equal(ledger[3][8], 'reusable');
  assert.equal(app.redeem(sheetCode, receiptRequest).status, 'redeemed');
  assert.equal(app.redeem(sheetCode, namedRequest).status, 'redeemed');
  app.uiState.prompts.push('Coin', '');
  app.context[app.uiState.items.get('使い切りコードを発行')]();
  const single = app.uiState.alert.split('\n')[0];
  assert.equal(app.redeem(single).status, 'redeemed');
  assert.equal(app.redeem(single).status, 'already_claimed');
  const numericSingle = app.issue({ usage: 0 });
  assert.equal(ledger.at(-1)[8], 'single');
  assert.equal(app.redeem(numericSingle.code).status, 'redeemed');
  assert.equal(app.redeem(numericSingle.code).status, 'already_claimed');
});

test('7列の旧履歴の受取を維持し、派生キー列だけを移行する', () => {
  const app = createRuntime();
  app.setup();
  const issued = app.issue({ usage: 'reusable' });
  assert.equal(issued.status, 'issued');
  const named = { recipientUser: '001' };
  assert.equal(app.redeem(issued.code, named).status, 'redeemed');
  const history = app.sheets.get('RewardClaims');
  history.cells[0].unshift('requestKey');
  history.cells[1].unshift('string');
  history.cells[2].unshift('legacy-key');
  const anonymous = { requestId: requestId() };
  const oldReceipt = app.redeem(issued.code, anonymous);
  assert.equal(oldReceipt.status, 'redeemed');
  assert.equal(app.redeem(issued.code, named).status, 'already_claimed');
  assert.deepEqual(app.redeem(issued.code, anonymous), oldReceipt);
  assert.match(history.cells[3][0], /^[0-9a-f]{64}$/);
  const expectedRows = history.cells.map(row => row.slice(1));
  app.setup();
  app.setup();
  assert.deepEqual(history.cells, expectedRows);
  assert.equal(app.redeem(issued.code, named).status, 'already_claimed');
  assert.deepEqual(app.redeem(issued.code, anonymous), oldReceipt);
  assert.equal(app.redeem(issued.code, { requestId: requestId() }).status, 'redeemed');
  assert.equal(history.cells.at(-1).length, 6);
});
