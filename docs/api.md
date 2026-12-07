# GASRewards 関数リファレンス

ゲームのメインスレッドから使いたい関数を `await` します。Unityでは `using EightAID.RewardCodes;` を追加してください。[接続先JSONの設定](../README.md#接続先をjsonに書く)

| 処理 | Unity | Godot |
| --- | --- | --- |
| 報酬コードを発行する | [`IssueAsync`](#issueasync) | [`issue`](#issue) |
| 報酬コードを使う | [`GetRewardAsync`](#getrewardasync) | [`get_reward`](#get_reward) |

## 報酬コードの発行

報酬IDを渡すと、GASが台帳に1件追加します。発行者IDを省くと毎回新しいコードが返ります。同じ発行者IDと報酬IDの組み合わせで再発行すると `already_issued` になります。コードを再表示したい場合は、発行時にゲーム側で保存してください。

### IssueAsync

Unityでプレイヤーに表示するコードを発行します。

```csharp
string code = await GASRewards.IssueAsync("Coin");
codeField.text = code;
```

| 引数・型 | 省略時 | 説明 |
| --- | --- | --- |
| `string rewardId` | 必須 | 付与する報酬のID。例は `Coin`。 |
| `string fixedUserId` | `""` | 発行者のゲーム内ID。省略すると無記名。 |
| `string note` | `""` | 台帳のH列に残すメモ。 |
| `CancellationToken cancellationToken` | `default` | 待機を中断するときのトークン。 |

**戻り値**　`string`。`await` した結果をそのまま表示・コピーできます。

### issue

Godotで報酬コードを発行します。

```gdscript
var issued := await GASRewards.issue("Coin")
if issued.ok:
    code_field.text = issued.code
```

| 引数・型 | 省略時 | 説明 |
| --- | --- | --- |
| `reward_id: String` | 必須 | 付与する報酬のID。例は `Coin`。 |
| `fixed_user_id: String` | `""` | 発行者のゲーム内ID。省略すると無記名。 |
| `note: String` | `""` | 台帳のH列に残すメモ。 |

**戻り値**　`Dictionary`。成功時は `code`、失敗時は `status` を読みます。

## 報酬の受け取り

GASが未使用のコードを使用済みにし、ゲームに報酬IDを返します。ゲーム側でそのIDに対応する報酬を付与・保存してください。GASは応答前に受取日時を記録するため、応答の受信やゲーム側の保存に失敗した後の再入力でも `already_claimed` になることがあります。

### GetRewardAsync

Unityで入力されたコードを使います。受取者を記録するときは `recipientUserId:` で渡せます。

```csharp
var receipt = await GASRewards.GetRewardAsync(enteredCode, recipientUserId: playerId);
Debug.Log(receipt.rewardId);
```

| 引数・型 | 省略時 | 説明 |
| --- | --- | --- |
| `string code` | 必須 | プレイヤーが入力した報酬コード。 |
| `CancellationToken cancellationToken` | `default` | 待機を中断するときのトークン。 |
| `string recipientUserId` | `""` | 受取者のゲーム内ID。省略すると無記名。 |

**戻り値**　`RewardCodeResult`。`rewardId` は付与する報酬のID、`claimId` は今回の受け取りを識別する管理IDです。

### get_reward

Godotで入力されたコードを使います。受取者を記録するときは第2引数にIDを渡します。

```gdscript
var receipt := await GASRewards.get_reward(entered_code, player_id)
if receipt.ok:
    print(receipt.rewardId)
```

| 引数・型 | 省略時 | 説明 |
| --- | --- | --- |
| `code: String` | 必須 | プレイヤーが入力した報酬コード。 |
| `recipient_user_id: String` | `""` | 受取者のゲーム内ID。省略すると無記名。 |

**戻り値**　`Dictionary`。成功時は付与する報酬の `rewardId` と管理ID `claimId`、失敗時は `status` を読みます。

## 入力できる値

| 項目 | 形式 |
| --- | --- |
| 報酬ID | 半角英字で始まる96文字以内。以降は半角英数字と `_`、`.`、`-`。 |
| 発行者ID・受取者ID | 半角英数字で始まる96文字以内。以降は半角英数字と `_`、`.`、`:`、`-`。発行側・受取側で個別に省略できます。本人確認はゲーム側が担当します。 |
| 備考 | 最大160 UTF-16コード単位。 |
| 報酬コード | 英字の大文字・小文字、区切りのハイフン、前後の空白を無視して照合します。 |

## 失敗時の扱い

- **Unity**　`IssueAsync`、`GetRewardAsync` は失敗時に `GASRewardDBException` を投げます。`catch` で `error.Status` を確認してください。キャンセル時は `OperationCanceledException` です。
- **Godot**　すべての関数が辞書を返します。`result.ok` が偽なら `result.status` を確認してください。

| 主なエラー | 意味 |
| --- | --- |
| `already_issued` | 同じ発行者IDで同じ報酬を発行済みです。 |
| `invalid_code` / `already_claimed` | コードが見つからないか、すでに受取済みです。 |
| `reward_id_required` / `invalid_reward_id` | 報酬IDが空か、指定できる形式を外れています。 |
| `invalid_user_id` | ユーザーIDの形式を確認してください。 |
| `config_missing` / `config_invalid` | 設定JSONの配置先、内容、`endpoint` を確認してください。 |
| `not_configured` / `invalid_schema` | GASの初期設定、または台帳の構成を確認してください。 |
| `network_error` / `http_error` | 通信に失敗しました。HTTPエラー時の番号はUnityの例外の `HttpStatus`、Godotの辞書の `httpStatus` で確認できます。 |
