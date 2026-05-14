"""
06-vision-chat — szablon integracji Ollamy z frontendem webowym.

Endpointy:
  GET  /             — UI (index.html)
  GET  /api/models   — lista modeli dostępnych w Ollama (z flagą vision)
  POST /api/chat     — SSE streaming: tekst + vision + tryb JSON

Uruchomienie:
  python3 06-vision-chat/app.py
  # → http://127.0.0.1:5006
"""
from __future__ import annotations

import json
import os
from typing import Generator

import requests
from flask import Flask, Response, jsonify, render_template, request

OLLAMA_HOST = os.getenv("OLLAMA_HOST", "http://localhost:11434")
DEFAULT_MODEL = os.getenv("OLLAMA_MODEL", "gemma4:e4b")

# Heurystyka: które rodziny modeli w Ollama obsługują vision
_VISION_FAMILIES = (
    "gemma4", "llava", "minicpm", "moondream", "bakllava",
    "yi-vl", "llama3.2-vision", "qwen2-vl", "pixtral",
)

app = Flask(__name__)


def _is_vision(model_name: str) -> bool:
    return any(f in model_name for f in _VISION_FAMILIES)


def _stream_chat(payload: dict) -> Generator[str, None, None]:
    """Proxy /api/chat Ollamy → SSE (text/event-stream)."""
    try:
        with requests.post(
            f"{OLLAMA_HOST}/api/chat",
            json=payload,
            stream=True,
            timeout=120,
        ) as resp:
            if resp.status_code == 404:
                model = payload.get("model", "?")
                yield _sse_err(
                    f"Model {model!r} nie znaleziony. Zainstaluj: ollama pull {model}"
                )
                return
            if not resp.ok:
                yield _sse_err(f"Ollama zwróciła HTTP {resp.status_code}")
                return

            for line in resp.iter_lines():
                if not line:
                    continue
                chunk = json.loads(line)
                if err := chunk.get("error"):
                    yield _sse_err(err)
                    return
                msg = chunk.get("message", {})
                if thinking := msg.get("thinking"):
                    yield f"data: {json.dumps({'thinking': thinking})}\n\n"
                if token := msg.get("content"):
                    yield f"data: {json.dumps({'token': token})}\n\n"
                if chunk.get("done"):
                    yield f"data: {json.dumps({'done': True})}\n\n"

    except requests.ConnectionError:
        yield _sse_err("Ollama nie odpowiada — uruchom: ollama serve")
    except Exception as exc:
        yield _sse_err(str(exc))


def _sse_err(msg: str) -> str:
    return f"data: {json.dumps({'error': msg})}\n\n"


@app.get("/")
def index():
    return render_template("index.html")


@app.get("/api/models")
def list_models():
    try:
        r = requests.get(f"{OLLAMA_HOST}/api/tags", timeout=5)
        r.raise_for_status()
        models = [m["name"] for m in r.json().get("models", [])]
        vision_capable = [m for m in models if _is_vision(m)]
        return jsonify({
            "models": models,
            "vision_capable": vision_capable,
            "default": DEFAULT_MODEL,
        })
    except requests.ConnectionError:
        return jsonify({
            "error": "Ollama nie jest uruchomiona — wykonaj: ollama serve",
            "models": [],
            "vision_capable": [],
        }), 503


@app.post("/api/chat")
def chat():
    """Streaming SSE endpoint.

    Oczekiwany body JSON:
    {
      "model":     "gemma4:e4b",
      "messages":  [{"role": "user", "content": "..."}],
      "image_b64": "<base64 bez prefiksu data:>",  // opcjonalne
      "json_mode": false                            // wymusza JSON output
    }
    """
    body = request.get_json(force=True)
    if not body:
        return jsonify({"error": "Oczekiwano JSON w body"}), 400
    model: str = body.get("model", DEFAULT_MODEL)
    messages: list[dict] = list(body.get("messages", []))
    image_b64: str | None = body.get("image_b64")
    json_mode: bool = body.get("json_mode", False)
    think: bool = body.get("think", False)

    if json_mode:
        messages = [
            {
                "role": "system",
                "content": (
                    "Zwróć analizę WYŁĄCZNIE jako poprawny JSON — zero tekstu poza nim. "
                    "Przykładowa struktura:\n"
                    '{"obiekty": ["pies", "trawa"], "scena": "park", '
                    '"kolory_dominujące": ["zielony", "brązowy"], '
                    '"nastrój": "spokojny", "tekst_na_zdjęciu": null, '
                    '"szczegóły": "krótki opis jednym zdaniem"}'
                ),
            },
            *messages,
        ]

    # Doczep obraz do ostatniej wiadomości użytkownika
    if image_b64:
        for i in range(len(messages) - 1, -1, -1):
            if messages[i].get("role") == "user":
                messages[i] = {**messages[i], "images": [image_b64]}
                break

    payload: dict = {
        "model": model,
        "messages": messages,
        "stream": True,
        "think": think,
    }
    if json_mode:
        # Ollama structured output — wymusza poprawny JSON
        payload["format"] = "json"

    return Response(_stream_chat(payload), mimetype="text/event-stream")


if __name__ == "__main__":
    port = int(os.getenv("PORT", 5006))
    debug = os.getenv("FLASK_DEBUG", "1") == "1"
    print(f"\n  Vision Chat → http://127.0.0.1:{port}\n")
    app.run(debug=debug, port=port)
