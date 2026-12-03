import json
import threading
import time
from typing import Any, Iterator

import httpx

from app.core.config import get_settings

IAM_TOKEN_URL = "https://iam.cloud.ibm.com/identity/token"
WATSONX_API_VERSION = "2023-05-29"

_token_lock = threading.Lock()
_token_cache: dict[str, tuple[str, float]] = {}


def invalidate_iam_token(api_key: str) -> None:
    """Removes a cached IAM access token for the given API key."""
    with _token_lock:
        _token_cache.pop(api_key, None)


def get_iam_token(api_key: str, timeout: float = 15.0) -> str:
    """Exchanges an IBM Cloud API key for a cached IAM bearer token."""
    now = time.time()
    with _token_lock:
        cached = _token_cache.get(api_key)
        if cached and cached[1] - 120 > now:
            return cached[0]

    with httpx.Client(timeout=timeout) as client:
        resp = client.post(
            IAM_TOKEN_URL,
            data={
                "grant_type": "urn:ibm:params:oauth:grant-type:apikey",
                "apikey": api_key,
            },
            headers={
                "Content-Type": "application/x-www-form-urlencoded",
                "Accept": "application/json",
            },
        )
        resp.raise_for_status()
        payload = resp.json()

    access_token = payload["access_token"]
    expires_in = int(payload.get("expires_in", 3600))
    with _token_lock:
        _token_cache[api_key] = (access_token, time.time() + expires_in)
    return access_token


def _unwrap_double_encoded_arguments(arguments: Any) -> Any:
    """Unwraps double-encoded JSON strings returned by Granite on watsonx.ai."""
    if not isinstance(arguments, str):
        return arguments
    stripped = arguments.strip()
    if not stripped:
        return arguments
    try:
        first = json.loads(stripped)
        if isinstance(first, str):
            second = json.loads(first)
            if isinstance(second, (dict, list)):
                return json.dumps(second, ensure_ascii=False)
    except (json.JSONDecodeError, TypeError):
        pass
    return arguments


def normalize_watsonx_response(data: dict[str, Any]) -> dict[str, Any]:
    """Normalizes a watsonx chat completion response to standard OpenAI format."""
    choices = data.get("choices")
    if isinstance(choices, list):
        for choice in choices:
            if not isinstance(choice, dict):
                continue
            message = choice.get("message")
            if not isinstance(message, dict):
                continue
            tool_calls = message.get("tool_calls")
            if isinstance(tool_calls, list):
                for call in tool_calls:
                    fn = call.get("function") if isinstance(call, dict) else None
                    if isinstance(fn, dict) and "arguments" in fn:
                        fn["arguments"] = _unwrap_double_encoded_arguments(fn["arguments"])
    return data


def build_watsonx_payload(
    openai_payload: dict[str, Any],
    *,
    default_model_id: str,
    project_id: str,
) -> dict[str, Any]:
    """Translates an OpenAI chat/completions request into a watsonx.ai text/chat payload."""
    model_id = str(openai_payload.get("model") or default_model_id).strip() or default_model_id
    payload: dict[str, Any] = {
        "model_id": model_id,
        "project_id": project_id,
        "messages": openai_payload.get("messages", []),
    }

    max_tokens = openai_payload.get("max_tokens")
    if max_tokens is None:
        max_tokens = openai_payload.get("max_completion_tokens")
    if max_tokens is not None:
        payload["max_tokens"] = max_tokens

    passthrough_fields = (
        "temperature",
        "top_p",
        "tools",
        "tool_choice",
        "stop",
        "frequency_penalty",
        "presence_penalty",
        "seed",
        "response_format",
        "n",
        "logprobs",
        "top_logprobs",
    )
    for field in passthrough_fields:
        if field in openai_payload and openai_payload[field] is not None:
            payload[field] = openai_payload[field]

    return payload


def _watsonx_headers(token: str, accept: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
        "Accept": accept,
    }


def _resolve_watsonx_config(
    api_key_override: str | None = None,
    project_id_override: str | None = None,
) -> tuple[str, str, str, str]:
    settings = get_settings()
    api_key = (api_key_override or settings.ibm_cloud_apikey or "").strip()
    project_id = (project_id_override or settings.watsonx_project_id or "").strip()
    model_id = (settings.watsonx_model_id or "ibm/granite-4-h-small").strip()
    base_url = (settings.watsonx_url or "https://us-south.ml.cloud.ibm.com").strip().rstrip("/")
    if not api_key or not project_id:
        raise ValueError(
            "Faltan credenciales de IBM watsonx (IBM_CLOUD_APIKEY y WATSONX_PROJECT_ID)."
        )
    return api_key, project_id, model_id, base_url


def call_watsonx_chat(
    openai_payload: dict[str, Any],
    *,
    api_key_override: str | None = None,
    project_id_override: str | None = None,
    timeout: float = 120.0,
) -> dict[str, Any]:
    """Executes a synchronous chat completion against IBM watsonx.ai."""
    api_key, project_id, model_id, base_url = _resolve_watsonx_config(
        api_key_override=api_key_override,
        project_id_override=project_id_override,
    )
    wx_payload = build_watsonx_payload(
        openai_payload,
        default_model_id=model_id,
        project_id=project_id,
    )
    url = f"{base_url}/ml/v1/text/chat?version={WATSONX_API_VERSION}"

    with httpx.Client(timeout=timeout) as client:
        token = get_iam_token(api_key)
        resp = client.post(url, json=wx_payload, headers=_watsonx_headers(token, "application/json"))
        if resp.status_code == 401:
            invalidate_iam_token(api_key)
            token = get_iam_token(api_key)
            resp = client.post(url, json=wx_payload, headers=_watsonx_headers(token, "application/json"))
        resp.raise_for_status()
        return normalize_watsonx_response(resp.json())


def _flush_buffered_tool_calls(
    buffered: dict[int, dict[str, Any]],
    template_chunk: dict[str, Any],
) -> list[str]:
    if not buffered:
        return []
    tool_calls_out: list[dict[str, Any]] = []
    for idx in sorted(buffered):
        entry = buffered[idx]
        fn = entry.get("function", {})
        unwrapped = _unwrap_double_encoded_arguments(fn.get("arguments", ""))
        item: dict[str, Any] = {
            "index": idx,
            "type": entry.get("type", "function"),
            "function": {
                "name": fn.get("name", ""),
                "arguments": unwrapped,
            },
        }
        if entry.get("id"):
            item["id"] = entry["id"]
        tool_calls_out.append(item)
    buffered.clear()

    chunk = {
        "id": template_chunk.get("id", "chatcmpl-watsonx"),
        "object": "chat.completion.chunk",
        "created": template_chunk.get("created", int(time.time())),
        "model": template_chunk.get("model", ""),
        "choices": [
            {
                "index": 0,
                "finish_reason": None,
                "delta": {"tool_calls": tool_calls_out},
            }
        ],
    }
    return [f"data: {json.dumps(chunk, ensure_ascii=False)}\n\n"]


def stream_watsonx_chat(
    openai_payload: dict[str, Any],
    *,
    api_key_override: str | None = None,
    project_id_override: str | None = None,
    timeout: float = 120.0,
) -> Iterator[bytes]:
    """Streams OpenAI-compatible SSE chunks from IBM watsonx.ai text/chat_stream."""
    api_key, project_id, model_id, base_url = _resolve_watsonx_config(
        api_key_override=api_key_override,
        project_id_override=project_id_override,
    )
    wx_payload = build_watsonx_payload(
        openai_payload,
        default_model_id=model_id,
        project_id=project_id,
    )
    url = f"{base_url}/ml/v1/text/chat_stream?version={WATSONX_API_VERSION}"

    def _stream_once(token: str) -> Iterator[bytes]:
        buffered_tools: dict[int, dict[str, Any]] = {}
        last_chunk: dict[str, Any] = {}
        saw_done = False

        with httpx.Client(timeout=timeout) as client:
            with client.stream(
                "POST",
                url,
                json=wx_payload,
                headers=_watsonx_headers(token, "text/event-stream"),
            ) as resp:
                if resp.status_code == 401:
                    raise PermissionError("watsonx_unauthorized")
                resp.raise_for_status()
                for line in resp.iter_lines():
                    if not line or not line.startswith("data:"):
                        continue
                    raw_data = line[5:].strip()
                    if not raw_data:
                        continue
                    if raw_data == "[DONE]":
                        saw_done = True
                        for flushed in _flush_buffered_tool_calls(buffered_tools, last_chunk):
                            yield flushed.encode("utf-8")
                        yield b"data: [DONE]\n\n"
                        continue

                    try:
                        chunk = json.loads(raw_data)
                    except json.JSONDecodeError:
                        yield f"data: {raw_data}\n\n".encode("utf-8")
                        continue

                    last_chunk = chunk
                    choices = chunk.get("choices") or []
                    if choices and isinstance(choices[0], dict):
                        choice0 = choices[0]
                        delta = choice0.get("delta") or {}
                        tool_deltas = delta.get("tool_calls")
                        if isinstance(tool_deltas, list) and tool_deltas:
                            for td in tool_deltas:
                                if not isinstance(td, dict):
                                    continue
                                idx = int(td.get("index", 0))
                                acc = buffered_tools.setdefault(
                                    idx,
                                    {
                                        "id": td.get("id", ""),
                                        "type": td.get("type", "function"),
                                        "function": {"name": "", "arguments": ""},
                                    },
                                )
                                if td.get("id"):
                                    acc["id"] = td["id"]
                                if td.get("type"):
                                    acc["type"] = td["type"]
                                fn_delta = td.get("function") or {}
                                if fn_delta.get("name"):
                                    acc["function"]["name"] += fn_delta["name"]
                                if fn_delta.get("arguments"):
                                    acc["function"]["arguments"] += fn_delta["arguments"]
                            if choice0.get("finish_reason") is None:
                                continue

                        if choice0.get("finish_reason") is not None and buffered_tools:
                            for flushed in _flush_buffered_tool_calls(buffered_tools, chunk):
                                yield flushed.encode("utf-8")
                            if "tool_calls" in delta:
                                delta = {k: v for k, v in delta.items() if k != "tool_calls"}
                                choice0 = {**choice0, "delta": delta}
                                chunk = {**chunk, "choices": [choice0, *choices[1:]]}

                    yield f"data: {json.dumps(chunk, ensure_ascii=False)}\n\n".encode("utf-8")

        for flushed in _flush_buffered_tool_calls(buffered_tools, last_chunk):
            yield flushed.encode("utf-8")
        if not saw_done:
            yield b"data: [DONE]\n\n"

    token = get_iam_token(api_key)
    try:
        yield from _stream_once(token)
    except PermissionError:
        invalidate_iam_token(api_key)
        token = get_iam_token(api_key)
        yield from _stream_once(token)
