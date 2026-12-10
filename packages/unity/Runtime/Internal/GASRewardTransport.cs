using System;                   // 接続先URLを検証し、リクエストをJSONへ変換する。
using System.Text;              // GASに送るJSONをUTF-8に変換する。
using System.Threading;         // UniTaskに呼び出し元のキャンセルを伝える。
using Cysharp.Threading.Tasks;  // UnityWebRequestの完了を非同期で待つ。
using UnityEngine;              // JsonUtilityでGASの応答を復元する。
using UnityEngine.Networking;   // GASウェブアプリへのHTTP通信を行う。

namespace EightAID.RewardCodes
{
    // GASの通信形式とレスポンスの検査を公開APIから分離する。
    internal sealed class GASRewardTransport
    {
        [Serializable]
        private sealed class RequestBody
        {
            public string action;
            public string code;
            public string rewardId;
            public string issuerUser;
            public string recipientUser;
            public string requestId;
            public string note64;
            public int usage;
        }

        private readonly string endpoint;
        private const int TimeoutSeconds = 35;

        // 報酬コードの送信にはHTTPSを使う。
        internal GASRewardTransport(string endpoint)
        {
            if (!Uri.TryCreate(endpoint, UriKind.Absolute, out var uri) ||
                uri.Scheme != Uri.UriSchemeHttps)
                throw new ArgumentException("GASウェブアプリのHTTPS URLを指定してください。", nameof(endpoint));
            this.endpoint = endpoint;
        }

        // RewardCodesタブの備考はUTF-8のBase64で送り、GASの本文デコードによる文字化けを避ける。
        internal async UniTask<RewardCodeResult> SendAsync(string action, string code,
            CancellationToken cancellationToken, string rewardId = null, string fixedUserId = null, string note = "",
            string recipientUserId = null, string requestId = null,
            RewardCodeUsage usage = RewardCodeUsage.Single)
        {
            var payload = new RequestBody
            {
                action = action,
                code = code,
                rewardId = rewardId,
                issuerUser = fixedUserId,
                recipientUser = recipientUserId,
                requestId = requestId,
                note64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(note)),
                usage = (int)usage,
            };
            using var request = new UnityWebRequest(endpoint, UnityWebRequest.kHttpVerbPOST);
            request.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(JsonUtility.ToJson(payload)));
            request.downloadHandler = new DownloadHandlerBuffer();
            request.SetRequestHeader("Content-Type", "text/plain;charset=UTF-8");
            request.timeout = TimeoutSeconds;

            try
            {
                await request.SendWebRequest().ToUniTask(cancellationToken: cancellationToken);
            }
            catch (UnityWebRequestException)
            {
                return request.responseCode > 0 && request.result == UnityWebRequest.Result.ProtocolError
                    ? Error("http_error", request.responseCode)
                    : Error("network_error");
            }

            return ReadResponse(request.downloadHandler.text);
        }

        // HTTP 200でもGAS側の拒否は起こるため、本文の結果コードを読む。
        private static RewardCodeResult ReadResponse(string body)
        {
            try
            {
                var result = JsonUtility.FromJson<RewardCodeResult>(body);
                return string.IsNullOrEmpty(result?.status) ? Error("invalid_response") : result;
            }
            catch (ArgumentException)
            {
                return Error("invalid_response");
            }
        }

        private static RewardCodeResult Error(string status, long httpStatus = 0)
        {
            return new RewardCodeResult { ok = false, status = status, httpStatus = httpStatus };
        }
    }
}
