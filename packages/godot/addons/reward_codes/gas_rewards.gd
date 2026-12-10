class_name GASRewards
extends RefCounted

const _RewardCodeClient = preload("internal/reward_code_client.gd")
const SETTINGS_PATH: String = "res://GASRewardDB.json"
const TIMEOUT_SECONDS: float = 35.0


## 使い切りが既定。繰り返し利用は usage に "reusable" または 1 を渡して発行する。
static func issue(
	reward_id: String,
	fixed_user_id: String = "",
	note: String = "",
	usage: Variant = "single"
) -> Dictionary:
	return await _run(func(client: _RewardCodeClient) -> Dictionary:
		return await client.issue(reward_id, fixed_user_id, note, usage))


## 付与する rewardId と claimId を返す。繰り返し利用コードの無記名受取では、再試行に同じ request_id を渡す。
static func get_reward(code: String, recipient_user_id: String = "", request_id: String = "") -> Dictionary:
	return await _run(func(client: _RewardCodeClient) -> Dictionary:
		return await client.get_reward(code, recipient_user_id, request_id))


## 並行する呼び出しごとに一時通信ノードを所有し、画面遷移をまたいでも完了時に破棄する。
static func _run(operation: Callable) -> Dictionary:
	var config: Dictionary = _load_settings()
	if not config.ok:
		return config
	var tree: SceneTree = Engine.get_main_loop() as SceneTree
	if tree == null:
		return {"ok": false, "status": "network_error"}
	var request := HTTPRequest.new()
	request.timeout = TIMEOUT_SECONDS
	request.process_mode = Node.PROCESS_MODE_ALWAYS
	# 起動シーンの _ready() 中でもルートに追加できるようにする。
	tree.root.add_child.call_deferred(request)
	await request.ready
	var client := _RewardCodeClient.new(request, config.endpoint)
	var result: Dictionary = await operation.call(client)
	request.queue_free()
	return result


## JSONがリソースに変換されたエクスポートと、生ファイルの両方から同じ設定を読む。
static func _load_settings() -> Dictionary:
	var data: Variant
	if FileAccess.file_exists(SETTINGS_PATH):
		data = JSON.parse_string(FileAccess.get_file_as_string(SETTINGS_PATH))
	elif ResourceLoader.exists(SETTINGS_PATH):
		var resource := ResourceLoader.load(SETTINGS_PATH) as JSON
		if resource != null:
			data = resource.data
	else:
		return {"ok": false, "status": "config_missing", "path": SETTINGS_PATH}
	if data is Dictionary and data.get("endpoint") is String:
		var endpoint: String = data.endpoint.strip_edges()
		if endpoint.begins_with("https://") and not endpoint.get_slice("/", 2).is_empty():
			return {"ok": true, "endpoint": endpoint}
	return {"ok": false, "status": "config_invalid", "path": SETTINGS_PATH}
