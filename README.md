# 06 · Ollama Vision Chat — szablon integracji

Prosty szablon webowy pokazujący jak zintegrować Ollamę z własną aplikacją.
Działa **offline**, bez żadnych zewnętrznych API.

## Co potrafi

| Funkcja | Opis |
|---------|------|
| **Czat tekstowy** | Rozmowa z dowolnym modelem dostępnym w Ollama |
| **Vision** | Wgraj zdjęcie → model opisuje co widzi po polsku |
| **Tryb JSON** | Włącz przełącznik → model zwraca ustrukturyzowany JSON |
| **Selektor modeli** | Lista modeli ładowana z Ollamy — z oznaczeniem `vision ✓` |
| **Podpowiedź instalacji** | Jeśli model nie jest załadowany, aplikacja pokazuje komendę `ollama pull` |

## Uruchomienie

```bash
# 1. Upewnij się, że Ollama działa
ollama serve              # w osobnym terminalu

# 2. Zainstaluj model z vision (jeśli nie masz)
ollama pull gemma4:e4b    # ~9.6 GB, vision + tools + audio

# 3. Uruchom aplikację
pip install flask requests
python3 06-vision-chat/app.py
# → http://127.0.0.1:5006
```

## Zmienne środowiskowe

```bash
OLLAMA_HOST=http://localhost:11434   # domyślny host Ollamy
OLLAMA_MODEL=gemma4:e4b              # domyślny model
PORT=5006                            # port aplikacji
```

## Modele z obsługą vision

| Model | Rozmiar | Uwagi |
|-------|---------|-------|
| `gemma4:e4b` | ~9.6 GB | Polecany — vision + tools + audio, Apache 2.0 |
| `gemma4:2b` | ~3 GB | Mniejszy, szybszy, słabszy |
| `llava:7b` | ~4.7 GB | Sprawdzony model vision |
| `moondream:latest` | ~1.7 GB | Bardzo mały, tylko vision |
| `llava-phi3` | ~2.9 GB | Microsoft Phi-3 + vision |

## Instalacja modeli na zewnętrznym dysku (np. T7)

Domyślnie Ollama trzyma modele w `~/.ollama`. Żeby zmienić lokalizację:

```bash
# macOS / Linux — dodaj do ~/.zshrc lub ~/.bashrc
export OLLAMA_MODELS=/Volumes/T7/ollama-models

# Następnie pull pobierze model na dysk T7
ollama pull gemma4:e4b
```

## Architektura

```
06-vision-chat/
├── app.py              # Flask backend: /api/models, /api/chat (SSE)
├── templates/
│   └── index.html      # UI: sidebar + czat + upload zdjęcia
├── static/
│   ├── style.css       # Zero zewnętrznych zależności CSS
│   └── app.js          # Vanilla JS: SSE streaming, base64 image, JSON highlight
└── README.md
```

**Backend** (`app.py`) — trzy endpointy:
- `GET /api/models` — lista modeli z flagą `vision_capable`
- `POST /api/chat` — proxy do `POST /api/chat` Ollamy z SSE streaming

**Frontend** — vanilla JS (brak React/Vue/Svelte), żeby było łatwo przenieść
do dowolnego projektu. Streaming przez `fetch()` + `ReadableStream`.

## Przykładowe użycie vision + JSON

1. Otwórz `http://127.0.0.1:5006`
2. Wybierz model `gemma4:e4b` (lub inny z `vision ✓`)
3. Wgraj zdjęcie ikonką 📎
4. Włącz przełącznik **Tryb JSON**
5. Wyślij wiadomość (np. „Opisz zdjęcie")

Model zwróci strukturę JSON jak:

```json
{
  "obiekty": ["laptop", "kawa", "notes"],
  "scena": "biurko domowego biura",
  "kolory_dominujące": ["biały", "brązowy", "szary"],
  "nastrój": "skupiony, produktywny",
  "tekst_na_zdjęciu": null,
  "szczegóły": "Biurko z laptopem, kubkiem kawy i notatnikiem, oświetlone naturalnym światłem."
}
```

## Rozszerzenia (TODO)

- [ ] Persistencja historii czatu (localStorage lub SQLite)
- [ ] Upload wielu zdjęć naraz (gallery vision)
- [ ] Export czatu do Markdown
- [ ] Streaming z `think=True` dla bardziej złożonych promptów
- [ ] Obsługa `system_prompt` konfigurowalnego z UI
