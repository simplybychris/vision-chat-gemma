/* 06-vision-chat — app.js */

const modelSelect   = document.getElementById("model-select");
const jsonToggle    = document.getElementById("json-mode");
const thinkToggle   = document.getElementById("think-mode");
const visionBadge   = document.getElementById("vision-badge");
const connStatus    = document.getElementById("conn-status");
const messagesEl    = document.getElementById("messages");
const imageInput    = document.getElementById("image-input");
const previewBar    = document.getElementById("image-preview-bar");
const previewThumb  = document.getElementById("preview-thumb");
const clearImgBtn   = document.getElementById("clear-image-btn");
const userInput     = document.getElementById("user-input");
const sendBtn       = document.getElementById("send-btn");
const clearChatBtn  = document.getElementById("clear-chat-btn");
const installHint   = document.getElementById("install-hint");
const installCmd    = document.getElementById("install-cmd");

let chatHistory   = [];
let imageB64      = null;   // base64 bez prefiksu "data:..."
let imageDataUrl  = null;   // pełny URL do podglądu
let visionModels  = new Set();
let isSending     = false;
let activeAbort   = null;   // AbortController bieżącego streamu

// ── Init ───────────────────────────────────────────────

async function init() {
  await loadModels();
  renderEmptyState();
  wireEvents();
}

async function loadModels() {
  try {
    const resp = await fetch("/api/models");
    const data = await resp.json();

    if (data.error) {
      setStatus("error", data.error);
      return;
    }

    visionModels = new Set(data.vision_capable || []);

    modelSelect.innerHTML = data.models.length
      ? data.models.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join("")
      : '<option value="">— brak modeli —</option>';

    if (data.default && data.models.includes(data.default)) {
      modelSelect.value = data.default;
    }

    setStatus("connected", `${data.models.length} model${pluralPL(data.models.length)} załadowany`);
    refreshVisionBadge();
  } catch {
    setStatus("error", "Brak połączenia z Ollama — uruchom: ollama serve");
  }
}

function wireEvents() {
  modelSelect.addEventListener("change", refreshVisionBadge);
  clearChatBtn.addEventListener("click", clearChat);
  clearImgBtn.addEventListener("click", clearImage);
  sendBtn.addEventListener("click", sendMessage);
  imageInput.addEventListener("change", onImageSelected);

  userInput.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  });

  userInput.addEventListener("input", () => {
    userInput.style.height = "auto";
    userInput.style.height = Math.min(userInput.scrollHeight, 160) + "px";
  });

  // Przykładowe komendy z chips
  document.querySelectorAll(".chip").forEach(chip => {
    chip.addEventListener("click", () => {
      userInput.value = chip.dataset.prompt;
      userInput.dispatchEvent(new Event("input"));
      userInput.focus();
    });
  });
}

// ── Status / badges ────────────────────────────────────

function setStatus(state, text) {
  connStatus.querySelector(".status-dot").className = `status-dot ${state}`;
  connStatus.querySelector(".status-text").textContent = text;
}

function refreshVisionBadge() {
  const m = modelSelect.value;
  if (!m) { visionBadge.classList.add("hidden"); return; }
  if (visionModels.has(m)) {
    visionBadge.className = "badge badge-vision";
    visionBadge.textContent = "vision ✓";
  } else {
    visionBadge.className = "badge badge-novision";
    visionBadge.textContent = "bez vision";
  }
  visionBadge.classList.remove("hidden");
}

// ── Image handling ─────────────────────────────────────

function onImageSelected() {
  const file = imageInput.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    imageDataUrl = e.target.result;
    // Ollama przyjmuje czyste base64 bez prefiksu "data:..."
    imageB64 = imageDataUrl.split(",")[1];
    previewThumb.src = imageDataUrl;
    previewBar.classList.remove("hidden");
  };
  reader.readAsDataURL(file);
  imageInput.value = "";
}

function clearImage() {
  imageB64 = null;
  imageDataUrl = null;
  previewThumb.src = "";
  previewBar.classList.add("hidden");
}

// ── Send / stream ──────────────────────────────────────

async function sendMessage() {
  if (isSending) return;
  const text = userInput.value.trim();
  if (!text && !imageB64) return;

  messagesEl.querySelector(".empty-state")?.remove();

  const snapshotImageB64     = imageB64;
  const snapshotImageDataUrl = imageDataUrl;

  appendUserMessage(text, snapshotImageDataUrl);

  const userContent = text || "Opisz szczegółowo co widzisz na tym zdjęciu.";
  chatHistory.push({ role: "user", content: userContent });

  userInput.value = "";
  userInput.style.height = "auto";
  clearImage();

  isSending = true;
  sendBtn.disabled = true;
  activeAbort = new AbortController();

  const assistantContent = appendAssistantPlaceholder();

  try {
    const resp = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model:     modelSelect.value,
        messages:  chatHistory,
        image_b64: snapshotImageB64 ?? null,
        json_mode: jsonToggle.checked,
        think:     thinkToggle.checked,
      }),
      signal: activeAbort.signal,
    });

    let buf = "";
    let fullText = "";
    let fullThinking = "";
    let firstToken = true;
    const reader = resp.body.getReader();
    const dec = new TextDecoder();

    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        // Flush: ostatni fragment może nie mieć końcowego \n
        if (buf.startsWith("data: ")) {
          try { processEvent(JSON.parse(buf.slice(6))); } catch { /* ignore */ }
        }
        break;
      }

      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop();

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        let evt;
        try { evt = JSON.parse(line.slice(6)); } catch { continue; }
        processEvent(evt);
      }
    }

    function processEvent(evt) {
      if (evt.error) {
        renderError(assistantContent, evt.error);
        maybeShowInstallHint(modelSelect.value, evt.error);
        return;
      }
      if (evt.thinking) {
        fullThinking += evt.thinking;
        updateThinking(assistantContent, fullThinking);
      }
      if (evt.token) {
        if (firstToken) { assistantContent.querySelector(".typing-dots")?.remove(); firstToken = false; }
        fullText += evt.token;
        updateStreamingText(assistantContent, fullText);
      }
      if (evt.done) {
        chatHistory.push({ role: "assistant", content: fullText });
        if (jsonToggle.checked) tryRenderJson(assistantContent, fullText);
        finalizeThinking(assistantContent);
      }
    }
  } catch (err) {
    if (err.name !== "AbortError") {
      renderError(assistantContent, err.message);
    }
  } finally {
    isSending = false;
    sendBtn.disabled = false;
    activeAbort = null;
  }
}

// ── DOM helpers ────────────────────────────────────────

function renderEmptyState() {
  if (chatHistory.length) return;
  const div = document.createElement("div");
  div.className = "empty-state";
  div.innerHTML = `
    <div class="empty-state-icon">🦙</div>
    <div class="empty-state-title">Ollama Vision Chat</div>
    <div class="empty-state-sub">Wpisz pytanie lub wgraj zdjęcie i zapytaj model co widzi</div>
    <div class="empty-state-chips">
      <button class="chip" data-prompt="Cześć! Kim jesteś?">Cześć, kim jesteś?</button>
      <button class="chip" data-prompt="Opisz zdjęcie po polsku">📷 Opisz zdjęcie</button>
      <button class="chip" data-prompt="Zwróć analizę zdjęcia jako JSON">📋 Analizuj → JSON</button>
    </div>
  `;
  messagesEl.appendChild(div);

  div.querySelectorAll(".chip").forEach(chip => {
    chip.addEventListener("click", () => {
      userInput.value = chip.dataset.prompt;
      if (chip.dataset.prompt.includes("JSON")) jsonToggle.checked = true;
      userInput.dispatchEvent(new Event("input"));
      userInput.focus();
    });
  });
}

function appendUserMessage(text, imgDataUrl) {
  const wrap = createMessageWrap("user");
  const content = wrap.querySelector(".message-content");

  if (imgDataUrl) {
    const img = document.createElement("img");
    img.src = imgDataUrl;
    img.className = "message-image";
    content.appendChild(img);
  }
  if (text) {
    content.appendChild(document.createTextNode(text));
  }

  messagesEl.appendChild(wrap);
  scrollBottom();
}

function appendAssistantPlaceholder() {
  const wrap = createMessageWrap("assistant");
  const content = wrap.querySelector(".message-content");
  content.innerHTML = `<div class="typing-dots"><span></span><span></span><span></span></div>`;
  messagesEl.appendChild(wrap);
  scrollBottom();
  return content;
}

function updateThinking(contentEl, text) {
  let block = contentEl.querySelector(".thinking-block");
  if (!block) {
    block = document.createElement("details");
    block.className = "thinking-block";
    block.innerHTML = `<summary>Thinking…</summary><pre class="thinking-pre"></pre>`;
    contentEl.insertBefore(block, contentEl.firstChild);
  }
  block.querySelector(".thinking-pre").textContent = text;
}

function finalizeThinking(contentEl) {
  const block = contentEl.querySelector(".thinking-block");
  if (block) block.querySelector("summary").textContent = "Tok rozumowania ▸";
}

function updateStreamingText(contentEl, text) {
  let span = contentEl.querySelector(".streaming-text");
  if (!span) {
    span = document.createElement("span");
    span.className = "streaming-text";
    contentEl.appendChild(span);
  }
  span.textContent = text;
  scrollBottom();
}

function tryRenderJson(contentEl, raw) {
  try {
    const parsed = JSON.parse(raw);
    const pre = document.createElement("pre");
    pre.className = "json-pre";
    pre.innerHTML = highlightJson(JSON.stringify(parsed, null, 2));
    contentEl.querySelector(".streaming-text")?.remove();
    contentEl.appendChild(pre);
  } catch {
    // Model nie zwrócił poprawnego JSON — wyświetlamy surowy tekst
    contentEl.title = "Uwaga: odpowiedź nie jest poprawnym JSON";
  }
}

function renderError(contentEl, msg) {
  contentEl.querySelector(".typing-dots")?.remove();
  contentEl.classList.add("message-error");
  contentEl.innerHTML = `<strong>Błąd:</strong> <code>${esc(msg)}</code>`;
}

function maybeShowInstallHint(model, errorMsg) {
  if (!errorMsg.toLowerCase().includes("nie znaleziony")) return;
  installCmd.textContent = `ollama pull ${model}`;
  installHint.classList.remove("hidden");
}

function clearChat() {
  activeAbort?.abort();   // przerwij bieżący stream jeśli aktywny
  chatHistory = [];
  messagesEl.innerHTML = "";
  renderEmptyState();
  installHint.classList.add("hidden");
}

function createMessageWrap(role) {
  const wrap = document.createElement("div");
  wrap.className = `message ${role}`;

  const avatar = document.createElement("div");
  avatar.className = "message-avatar";
  avatar.textContent = role === "user" ? "Ty" : "AI";

  const content = document.createElement("div");
  content.className = "message-content";

  wrap.appendChild(avatar);
  wrap.appendChild(content);
  return wrap;
}

function scrollBottom() {
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

// ── Utilities ──────────────────────────────────────────

function copyInstallCmd() {
  navigator.clipboard.writeText(installCmd.textContent)
    .then(() => { /* silent success */ });
}

// Minimalistyczny syntax highlighter dla JSON
function highlightJson(json) {
  return esc(json)
    .replace(/(&quot;(?:[^&]|&(?!quot;))*&quot;)\s*:/g,   '<span class="json-key">$1</span>:')
    .replace(/:\s*(&quot;(?:[^&]|&(?!quot;))*&quot;)/g,   ': <span class="json-string">$1</span>')
    .replace(/:\s*(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g,  ': <span class="json-number">$1</span>')
    .replace(/:\s*(true|false)/g,                          ': <span class="json-bool">$1</span>')
    .replace(/:\s*(null)/g,                                ': <span class="json-null">$1</span>');
}

function esc(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function pluralPL(n) {
  // "1 model załadowany" / "2-4 modele załadowane" / "5+ modeli załadowanych"
  if (n === 1) return "";
  if (n >= 2 && n <= 4) return "e";
  return "i";
}

// Eksport dla inline onclick w HTML
window.copyInstallCmd = copyInstallCmd;

init();
