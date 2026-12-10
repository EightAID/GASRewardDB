# GASRewards 関数リファレンス

ゲームのメインスレッドから使いたい関数を `await` します。Unityでは `using EightAID.RewardCodes;` を追加してください。[接続先JSONの設定](../README.md#接続先をjsonに書く)

| 処理 | Unity | Godot |
| --- | --- | --- |
| 報酬コードを発行する | [`IssueAsync`](#issueasync) | [`issue`](#issue) |
| 報酬コードを使う | [`GetRewardAsync`](#getrewardasync) | [`get_reward`](#get_reward) |

## 報酬コードの発行

報酬IDを渡すと、GASが台帳に1件追加します。発行者IDを省くと毎回新しいコードが返ります。同じ発行者IDと報酬IDの組み合わせで再発行すると `already_issued` になります。コードを再表示したい場合は、発行時にゲーム側で保存してください。

### 繰り返し利用コードの発行

繰り返し利用コードは [スプレッドシートの発行メニュー](../README.md#スプレッドシートで発行する)、SDK、HTTP APIで発行できます。SDKとHTTP APIから利用する場合は、最新版の `Code.gs` をデプロイしてください。

UnityのSDKでは、`usage` に `RewardCodeUsage.Reusable` を指定します。

```csharp
string code = await GASRewards.IssueAsync("Coin", usage: RewardCodeUsage.Reusable);
```

GodotのSDKでは、`usage` に `"reusable"` または `1` を指定します。

```gdscript
var issued := await GASRewards.issue("Coin", "", "", "reusable")
if issued.ok:
    code_field.text = issued.code
```

HTTPで直接発行するときは、`/exec` に `Content-Type: text/plain;charset=UTF-8` で次のJSONを POST します。

```json
{"action":"issue","rewardId":"Coin","usage":"reusable"}
```

`usage` は使い切りなら `"single"` または数値の `0`、繰り返し利用なら `"reusable"` または数値の `1` です。省略時は使い切りです。

備考が必要な場合は、UTF-8をBase64にした `note64` を指定します。`issuerUser` を指定した場合は、使い切りと共通の重複発行判定が働きます。成功時は `issued` と `code` を返します。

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
| `RewardCodeUsage usage` | `Single` | `Single` は使い切り、`Reusable` は繰り返し利用。 |

**戻り値**　`string`。`await` した結果をそのまま表示・コピーできます。発行に失敗した場合は `GASRewardDBException.Status` で理由を確認します。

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
| `usage: Variant` | `"single"` | `"single"` または `0` は使い切り、`"reusable"` または `1` は繰り返し利用。 |

**戻り値**　`Dictionary`。成功時は `code`、失敗時は `status` を読みます。

## 報酬の受け取り

使い切りコードでは、GASが未使用のコードを使用済みにし、ゲームに報酬IDを返します。ゲーム側でそのIDに対応する報酬を付与・保存してください。GASは応答前に受取日時を記録するため、応答の受信やゲーム側の保存に失敗した後の再入力でも `already_claimed` になることがあります。

### GetRewardAsync

Unityで入力されたコードを使います。受取者を記録するときは `recipientUserId:` で渡せます。

```csharp
var receipt = await GASRewards.GetRewardAsync(enteredCode, recipientUserId: playerId);
if (receipt.ok)
    Debug.Log(receipt.rewardId);
else
    Debug.LogWarning(receipt.status); // invalid_code または already_claimed
```

| 引数・型 | 省略時 | 説明 |
| --- | --- | --- |
| `string code` | 必須 | プレイヤーが入力した報酬コード。 |
| `CancellationToken cancellationToken` | `default` | 待機を中断するときのトークン。 |
| `string recipientUserId` | `""` | 受取者のゲーム内ID。省略すると無記名。 |

**戻り値**　`RewardCodeResult`。`ok` が `true` なら `rewardId` は付与する報酬のID、`claimId` は今回の受け取りを識別する管理IDです。`ok` が `false` の場合は `status` で無効・受取済みを判別します。[画面表示の例](../README.md#使用例examplerewardでコインを10枚付与する)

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

### 繰り返し利用コードの受け取り

**記名**の場合は、ゲームが受取者の固定IDを渡します。同じコードと受取者IDの組み合わせで受取済みなら `already_claimed` が返ります。操作IDの指定は任意です。

```csharp
var receipt = await GASRewards.GetRewardAsync(enteredCode, recipientUserId: playerId);
```

```gdscript
var receipt := await GASRewards.get_reward(entered_code, player_id)
```

**無記名**の場合は、受取者IDを空欄にし、新しい受取操作ごとに小文字の16進数32桁の操作IDを生成します。操作IDは最初の送信前に保存し、同じコード・操作IDを再送すると同じ `claimId` が返ります。ゲーム側は `claimId` を報酬と一緒に保存し、同じ受取結果の二重付与を防ぎます。

```csharp
var receipt = await GASRewards.GetRewardWithRequestIdAsync(enteredCode, requestId);
```

```gdscript
var receipt := await GASRewards.get_reward(entered_code, "", request_id)
```

操作IDは POST本文の `requestId` として送られます。使い切りコードでも同じ関数を呼べます。

## 入力できる値

| 項目 | 形式 |
| --- | --- |
| 報酬ID | 半角英字で始まる96文字以内。以降は半角英数字と `_`、`.`、`-`。 |
| 発行者ID・受取者ID | 半角英数字で始まる96文字以内。以降は半角英数字と `_`、`.`、`:`、`-`。発行側・受取側で個別に省略できます。本人確認はゲーム側が担当します。 |
| 備考 | 最大160 UTF-16コード単位。 |
| 報酬コード | 英字の大文字・小文字、区切りのハイフン、前後の空白を無視して照合します。 |

## 失敗時の扱い

- **Unity**　`GetRewardAsync` は `invalid_code` と `already_claimed` を `ok = false` の結果として返します。`IssueAsync` の失敗と、その他の受取エラーでは `catch (GASRewardDBException error)` で `error.Status` を確認します。キャンセル時は `OperationCanceledException` です。
- **Godot**　発行・受取とも辞書を返します。`result.ok` が `false` なら `result.status` を確認してください。

| エラーコード | 意味 |
| --- | --- |
| `already_issued` | 同じ発行者IDで同じ報酬を発行済みです。 |
| `invalid_code` | 入力した報酬コードが見つかりません。 |
| `already_claimed` | 使い切りコードが使用済みか、繰り返し利用コードを同じ受取者が使用済みです。 |
| `invalid_usage` | 発行時の利用方式が不正です。 |
| `request_id_required` | 繰り返し利用コードの無記名受取に必要な操作IDがありません。 |
| `invalid_request_id` | 受取の操作IDの形式が不正です。 |
| `request_conflict` | 同じコードと操作IDが別の受取者で記録されています。 |
| `reward_id_required` | 発行時の報酬IDが空です。 |
| `invalid_reward_id` | 発行時の報酬IDの形式が不正です。 |
| `reward_id_missing` | 台帳の該当行に報酬IDがありません。 |
| `invalid_user_id` | 発行者IDまたは受取者IDの形式が不正です。 |
| `invalid_request` | リクエストの本文や入力値が受け付けられませんでした。 |
| `config_missing` | 接続設定のJSONファイルが見つかりません。 |
| `config_invalid` | 接続設定のJSONまたは `endpoint` が不正です。 |
| `not_configured` | GASが台帳に接続するための初期設定が済んでいません。 |
| `invalid_schema` | 台帳のタブや列構成が想定と異なります。 |
| `busy` | GASが台帳の処理用ロックを取得できませんでした。 |
| `server_error` | GASで処理中にエラーが発生しました。 |
| `network_error` | 通信に失敗しました。 |
| `http_error` | HTTPエラーです。番号はUnityの例外の `HttpStatus`、Godotの辞書の `httpStatus` で確認できます。 |
| `invalid_response` | 応答が想定したJSON形式ではありません。 |
| `invalid_redirect` | GodotクライアントがGASのリダイレクト先から応答の取得を開始できませんでした。 |
