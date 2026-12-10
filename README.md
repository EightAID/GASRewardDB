# GASRewardDB

Unity・Godotで報酬コードを発行・受取するライブラリです。発行側と受取側は同じGoogleスプレッドシートの台帳を使います。ゲームやスプレッドシートから、用途に合った報酬コードを発行できます。

**[関数一覧・引数表](docs/api.md)** · [MIT License](LICENSE)

![発行側は報酬IDを渡してコードを取得し、受取側はコードを渡して報酬IDを取得する](docs/images/reward-code-flow.svg)

## コードの種類

| 種類 | 受け取れる回数 | 発行APIの `usage` |
| --- | --- | --- |
| 使い切り | コード全体で1回。使用済みなら `already_claimed` | `"single"`、`0`、または省略 |
| 繰り返し利用 | 記名なら受取者IDごとに1回。無記名なら新しい操作IDごとに1回 | `"reusable"` または `1` |

シートの編集者は両方のコードを発行できます。Unity・GodotのSDKと発行APIでは `usage` で方式を指定でき、既定は使い切りです。 [SDKでの発行例](#sdkから繰り返し利用コードを発行する)

## スプレッドシートとGASを用意する

### 1. 空のシートからApps Scriptを開く

[Googleスプレッドシート](https://docs.google.com/spreadsheets/u/0/)で **空白のスプレッドシート** を選び、**拡張機能 → Apps Script** を開きます。

![新規作成画面にある、プラス印の「空白のスプレッドシート」](docs/images/01-create-spreadsheet.jpg)

### 2. 報酬コードの台帳を作る

左の **コード.gs** に [Code.gs](gas/Code.gs) の全文を貼って保存します。上部の関数一覧で **setupRewardCodes** を選び、左の **▶ 実行** を押します。

![Apps Scriptの操作バー。左に「コード.gs」、上部に「実行」ボタンと「setupRewardCodes」の関数選択欄がある](docs/images/02-apps-script-editor.jpg)

初回は表示された権限を確認して承認します。実行ログに `REWARD_DB_READY` と出たら、スプレッドシートを開いて `RewardCodes` と `RewardClaims` のタブを確認します。

![Googleスプレッドシートのタブ一覧で選択中のRewardCodes](docs/images/reward-codes-tab.jpg)

### 3. ゲームに設定するURLをコピーする

Apps Script右上の **デプロイ → 新しいデプロイ** を開き、歯車から **ウェブアプリ** を選びます。

![「新しいデプロイ」の左側にある歯車と「ウェブアプリ」の選択肢](docs/images/04-web-app-deploy.jpg)

実行ユーザーは **自分**、ログイン不要のゲームならアクセスできるユーザーは **全員** にしてデプロイします。承認を求められたら許可し、表示された **ウェブアプリ URL**（末尾が `/exec`）をコピーします。公開済みなら **デプロイ → デプロイを管理** で確認できます。

ウェブアプリを **全員** に公開すると、どちらの発行方式もAPIから認証なしで利用できます。シート上の発行メニューは、シートの編集権限で利用できます。

## 自分のプロジェクトに追加する

**Unity 6.3 LTS以降** は、Package Managerの **Install package from git URL** で次の順に追加します。クローン済みなら **Install package from disk** で [package.json](packages/unity/package.json) を選べます。

1. UniTask — `https://github.com/Cysharp/UniTask.git?path=src/UniTask/Assets/Plugins/UniTask`
2. GASRewardDB — `https://github.com/EightAID/GASRewardDB.git?path=/packages/unity`

**Godot** は、[reward_codes](packages/godot/addons/reward_codes) フォルダーを `res://addons/` にコピーします。

### Unityで既存のパッケージを更新する

Package Managerの **Install package from git URL** で、上記のGASRewardDBのURLをもう一度入力します。同じURLで追加し直すと、既存のロックを更新して最新コミットを取得します。[UnityのGit依存関係の更新手順](https://docs.unity.com/en-us/engine/6000.3/manual/packages-list/upm-git-dependencies/upm-git#locked-git-dependencies)

### 接続先をJSONに書く

発行側・受取側の両方に [GASRewardDB.json](GASRewardDB.json) を置き、`endpoint` に同じ `/exec` URLを貼ります。

| エンジン | 配置先 |
| --- | --- |
| Unity | `Assets/Resources/GASRewardDB.json` |
| Godot | `res://GASRewardDB.json`（`project.godot` の隣） |

Godotでエクスポートする際はJSONとアドオンを含めます。JSONを生ファイルとして扱う場合は、リソース以外を含めるフィルターに `GASRewardDB.json` を追加してください。

## 既存の報酬台帳を更新する

1. 更新版の `Code.gs` を保存し、既存のウェブアプリを新しいバージョンに更新します。更新版は従来の8列台帳でも使い切りコードを処理できます。
2. `setupRewardCodes` を実行します。旧8列の `RewardCodes` には I 列を追加し、旧7列の `RewardClaims` からは `requestKey` 列を削除します。発行・受取履歴は再実行しても維持されます。
3. スプレッドシートを再読み込みして、上部の **報酬コード** メニューを確認します。

従来の使い切りコードは、旧版Unity・Godot SDKで引き続き発行・受取できます。繰り返し利用コードを無記名で扱う場合は、操作IDを送れるSDKを使います。 [無記名受取の実装例](docs/api.md#繰り返し利用コードの受け取り)

## スプレッドシートで発行する

スプレッドシートを編集権限のあるアカウントで開きます。上部の **報酬コード** メニューで **使い切りコードを発行** または **繰り返し利用コードを発行** を選び、報酬IDと任意の備考を入力します。コードの原文は発行直後のダイアログでコピーします。メニューは、紐づいたApps Scriptを保存してシートを開き直すと表示されます。

## SDKから繰り返し利用コードを発行する

最新版の `Code.gs` をデプロイし、SDKの発行関数に `usage` を渡します。

**Unity**

```csharp
using EightAID.RewardCodes;

string code = await GASRewards.IssueAsync("exampleReward", usage: RewardCodeUsage.Reusable);
```

**Godot**

```gdscript
var issued := await GASRewards.issue("exampleReward", "", "", "reusable")
if issued.ok:
    code_field.text = issued.code
```

Godotでは第4引数に数値の `1` も指定できます。 [HTTP APIの発行例](docs/api.md#繰り返し利用コードの発行)

## RewardCodesタブの見方

1行目は列名、2行目は型、3行目以降が発行履歴です。

![RewardCodesタブの発行日時・受取日時・備考](docs/images/reward-codes-sheet.jpg)

| 列 | 列名 | 内容 |
| --- | --- | --- |
| A | `claimId` | 発行したコードごとの管理ID。 |
| B | `codeHash` | 入力されたコードを照合するためのハッシュ値。 |
| C | `issuedAt` | コードを発行した日時。 |
| D | `claimedAt` | 使い切りコードの受取日時。使い切りで空欄なら未使用。 |
| E | `rewardId` | 受取側が付与する報酬のID。 |
| F | `issuerUser` | 発行者のゲーム内ID。無記名なら空欄。 |
| G | `recipientUser` | 使い切りコードの受取者のゲーム内ID。受取前または無記名なら空欄。 |
| H | `備考` | 発行時に指定したメモ。 |
| I | `usage` | `single` は使い切り、`reusable` は繰り返し利用。旧データの空欄は使い切りとして扱います。 |

繰り返し利用コードでは、受取日時・受取者・受取ごとの `claimId` が `RewardClaims` タブに記録されます。無記名で同じ操作IDを再送すると、最初と同じ `claimId` が返ります。 [受取APIと再試行の扱い](docs/api.md#繰り返し利用コードの受け取り)

## 使用例：exampleRewardでコインを10枚付与する

使い切りコードを発行し、プレイヤーが受取側で入力する例です。`coins` はゲーム側で管理する所持コイン数です。

**Unity**（`using EightAID.RewardCodes;`） · [発行の引数](docs/api.md#issueasync) · [受け取りの引数](docs/api.md#getrewardasync)

```csharp
// 発行側
codeField.text = await GASRewards.IssueAsync("exampleReward");

// 受取側
try
{
    var receipt = await GASRewards.GetRewardAsync(enteredCode);
    if (!receipt.ok)
    {
        statusLabel.text = receipt.status switch
        {
            "invalid_code" => "コードが見つかりません。入力を確認してください。",
            "already_claimed" => "このコードはすでに受取済みです。",
            _ => "報酬を受け取れませんでした。"
        };
    }
    else if (receipt.rewardId == "exampleReward")
    {
        coins += 10;
        statusLabel.text = "コインを10枚受け取りました。";
    }
}
catch (GASRewardDBException error)
{
    statusLabel.text = "報酬を受け取れませんでした。";
    UnityEngine.Debug.LogWarning($"報酬の受取エラー ({error.Status})");
}
```

Unityの受取処理では、無効・受取済みのコードが `ok = false` で返ります。この2件を例外の `catch` で処理していた場合は、上の例のように `receipt.status` を確認してください。通信・設定などの失敗は例外の `Status` で判別できます。[エラーコード一覧](docs/api.md#失敗時の扱い)

**Godot** · [発行の引数](docs/api.md#issue) · [受け取りの引数](docs/api.md#get_reward)

```gdscript
# 発行側
var issued := await GASRewards.issue("exampleReward")
if issued.ok:
    code_field.text = issued.code

# 受取側
var receipt := await GASRewards.get_reward(entered_code)
if receipt.ok and receipt.rewardId == "exampleReward":
    coins += 10
```

コインを加算したら、ゲームのセーブ処理で保存します。同じコードで再度受け取ると `already_claimed` になります。[エラーの見方](docs/api.md#失敗時の扱い)
