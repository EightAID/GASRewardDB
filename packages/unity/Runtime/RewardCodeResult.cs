using System;  // UnityのJsonUtilityで応答を復元できるようにする。

namespace EightAID.RewardCodes
{
    /// <summary>GASの発行・受け取り結果。</summary>
    [Serializable]
    public sealed class RewardCodeResult
    {
        /// <summary>GASが処理を受け付けた場合にtrue。</summary>
        public bool ok;
        /// <summary>受取結果を示すコード。受取失敗の戻り値では invalid_code または already_claimed。</summary>
        public string status;
        /// <summary>発行に成功したときに表示・コピーするコード。</summary>
        public string code;
        /// <summary>受取成功時の管理ID。ゲーム内の付与履歴にも使える。</summary>
        public string claimId;
        /// <summary>受取側で商品付与などの処理を選ぶ報酬ID。</summary>
        public string rewardId;
        /// <summary>HTTPエラー時のステータスコード。</summary>
        public long httpStatus;
    }

    /// <summary>発行・受け取りの失敗理由をゲームに通知する例外。</summary>
    public sealed class GASRewardDBException : Exception
    {
        /// <summary>already_issued、network_error、config_invalid などの失敗理由。</summary>
        public string Status { get; }
        /// <summary>HTTPエラー時のステータスコード。</summary>
        public long HttpStatus { get; }

        internal GASRewardDBException(string status, long httpStatus, string message = null) : base(message ?? status)
        {
            Status = status;
            HttpStatus = httpStatus;
        }
    }
}
