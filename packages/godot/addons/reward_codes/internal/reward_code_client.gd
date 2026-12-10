extends RefCounted

var _request: HTTPRequest
var _endpoint: String
var _busy: bool = false


## GASRewards が通信中だけ所有するノードを借り、リダイレクトを明示的に処理する。
func _init(request: HTTPRequest, endpoint: String) -> void:
	assert(is_instance_valid(request), "報酬コードの通信ノードが未設定です")
	_request = request
	_request.max_redirects = 0
	_endpoint = endpoint


## 既定の使い切りは旧版と同じ形式で送り、繰り返し利用のときだけ利用方式を付ける。
func issue(
	reward_id: String,
	fixed_user_id: String,
	note: String,
	usage: Variant
) -> Dictionary:
	var fields: Dictionary = {
		"rewardId": reward_id,
		"issuerUser": fixed_user_id,
	}
	match usage:
		0, "single":
			pass
		1, "reusable":
			fields["usage"] = usage
		_:
			return {"ok": false, "status": "invalid_usage"}
	if not note.is_empty():
		fields["note64"] = Marshalls.raw_to_base64(note.to_utf8_buffer())
	return await _send("issue", fields)


## 旧版のGASにも使い切りコードを送れるよう、操作IDは指定時だけ追加する。
func get_reward(code: String, recipient_user_id: String = "", request_id: String = "") -> Dictionary:
	var fields: Dictionary = {"code": code, "recipientUser": recipient_user_id}
	if not request_id.is_empty():
		fields["requestId"] = request_id
	return await _send("get_reward", fields)


## HTTPRequestの応答をAPI共通の結果形式へ変換する。
func _send(action: String, fields: Dictionary = {}) -> Dictionary:
	if not _endpoint.begins_with("https://"):
		return {"ok": false, "status": "invalid_endpoint"}
	if _busy:
		return {"ok": false, "status": "client_busy"}
	var body: Dictionary = {"action": action}
	body.merge(fields)
	_busy = true
	var started: Error = _request.request(
		_endpoint, PackedStringArray(["Content-Type: text/plain;charset=UTF-8"]),
		HTTPClient.METHOD_POST, JSON.stringify(body))
	if started != OK:
		_busy = false
		return {"ok": false, "status": "network_error"}
	var response: Array = await _request.request_completed
	if response[1] in [302, 303] and response[0] in [HTTPRequest.RESULT_SUCCESS, HTTPRequest.RESULT_REDIRECT_LIMIT_REACHED]:
		response = await _read_redirected_response(response[2])
	_busy = false
	if response.is_empty():
		return {"ok": false, "status": "invalid_redirect"}
	if response[0] != HTTPRequest.RESULT_SUCCESS:
		return {"ok": false, "status": "network_error"}
	if response[1] != 200:
		return {"ok": false, "status": "http_error", "httpStatus": response[1]}
	var bytes: PackedByteArray = response[3]
	var parsed: Variant = JSON.parse_string(bytes.get_string_from_utf8())
	if parsed is Dictionary and parsed.get("ok") is bool and parsed.get("status") is String:
		return parsed
	return {"ok": false, "status": "invalid_response"}


## GASは応答本文を別URLに置くため、元のPOSTを繰り返さずGETで読む。
func _read_redirected_response(headers: PackedStringArray) -> Array:
	for header: String in headers:
		if header.get_slice(":", 0).to_lower() != "location":
			continue
		var destination: String = header.substr(header.find(":") + 1).strip_edges()
		var trusted: bool = destination.begins_with("https://script.googleusercontent.com/macros/echo?")
		if trusted and _request.request(destination, PackedStringArray(), HTTPClient.METHOD_GET) == OK:
			return await _request.request_completed
		break
	return []
