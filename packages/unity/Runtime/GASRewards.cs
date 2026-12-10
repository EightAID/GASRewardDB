using System;
using System.Threading;
using Cysharp.Threading.Tasks;
using UnityEngine;

namespace EightAID.RewardCodes
{
    /// <summary>報酬コードを受け取れる回数を決める発行方式。</summary>
    public enum RewardCodeUsage
    {
        Single = 0,
        Reusable = 1,
    }

    /// <summary>ゲームの設定JSONを使って、Unityのメインスレッドから報酬コードを操作する。</summary>
    public static class GASRewards
    {
        private const string SettingsPath = "Assets/Resources/GASRewardDB.json";

        [Serializable]
        private sealed class Settings
        {
            public string endpoint = "";
        }

        /// <summary>既存の呼び出しと同じ引数で使い切りコードを発行する。</summary>
        public static UniTask<string> IssueAsync(string rewardId, string fixedUserId, string note,
            CancellationToken cancellationToken)
        {
            return IssueAsync(rewardId, fixedUserId, note, cancellationToken, RewardCodeUsage.Single);
        }

        /// <summary>指定した方式で発行する。usage を省略すると従来どおり使い切りになる。</summary>
        public static UniTask<string> IssueAsync(string rewardId, string fixedUserId = "", string note = "",
            CancellationToken cancellationToken = default, RewardCodeUsage usage = RewardCodeUsage.Single)
        {
            return LoadTransport().SendAsync("issue", "", cancellationToken,
                rewardId: rewardId ?? "", fixedUserId: fixedUserId, note: note ?? "", usage: usage)
                .ContinueWith(result => RequireSuccess(result).code);
        }

        /// <summary>報酬コードを受け取る。無効・受取済みのコードは ok が false の結果で返す。</summary>
        /// <exception cref="GASRewardDBException">通信・設定など、受取判定を続けられない場合。</exception>
        public static UniTask<RewardCodeResult> GetRewardAsync(string code, CancellationToken cancellationToken = default,
            string recipientUserId = "")
        {
            return GetRewardWithRequestIdAsync(code, null, recipientUserId, cancellationToken);
        }

        /// <summary>操作IDを指定して受け取る。繰り返し利用コードの無記名受取では、再試行に同じ requestId を渡す。</summary>
        public static UniTask<RewardCodeResult> GetRewardWithRequestIdAsync(string code, string requestId,
            string recipientUserId = "", CancellationToken cancellationToken = default)
        {
            return LoadTransport().SendAsync("get_reward", code, cancellationToken,
                recipientUserId: recipientUserId, requestId: requestId)
                .ContinueWith(result => result.status is "invalid_code" or "already_claimed"
                    ? result
                    : RequireSuccess(result));
        }

        private static RewardCodeResult RequireSuccess(RewardCodeResult result)
        {
            if (!result.ok)
                throw new GASRewardDBException(result.status, result.httpStatus);
            return result;
        }

        // 設定の修正先を例外に含め、初期化に失敗した状態を次の呼び出しへ持ち越さない。
        private static GASRewardTransport LoadTransport()
        {
            var asset = Resources.Load<TextAsset>("GASRewardDB");
            if (asset == null)
                throw new GASRewardDBException("config_missing", 0, SettingsPath + " を配置してください。");

            try
            {
                var settings = JsonUtility.FromJson<Settings>(asset.text);
                return new GASRewardTransport(settings?.endpoint?.Trim());
            }
            catch (ArgumentException)
            {
                throw new GASRewardDBException("config_invalid", 0, SettingsPath + " の endpoint にGASのHTTPS URLを指定してください。");
            }
        }
    }
}
