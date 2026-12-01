const MAX_BYTES = 20 * 1024 * 1024; // mesmo limite do backend
const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/bmp", "image/tiff"];
const ALLOWED_EXT = ["png", "jpg", "jpeg", "bmp", "tif", "tiff"];

const els = {
  status: document.getElementById("api-status"),
  dropzone: document.getElementById("dropzone"),
  input: document.getElementById("file-input"),
  preview: document.getElementById("preview"),
  previewImg: document.getElementById("preview-img"),
  previewFallback: document.getElementById("preview-fallback"),
  infoName: document.getElementById("info-name"),
  infoSize: document.getElementById("info-size"),
  infoDims: document.getElementById("info-dims"),
  btnChange: document.getElementById("btn-change"),
  btnEnhance: document.getElementById("btn-enhance"),
  btnNew: document.getElementById("btn-new"),
  btnDownload: document.getElementById("btn-download"),
  result: document.getElementById("result"),
  resultOriginal: document.getElementById("result-original"),
  resultOriginalFallback: document.getElementById("result-original-fallback"),
  resultEnhanced: document.getElementById("result-enhanced"),
  resultMeta: document.getElementById("result-meta"),
  error: document.getElementById("error"),
};

const REQUEST_TIMEOUT_MS = 120_000;

let selectedFile = null;
let previewUrl = null;
let enhancedBlob = null; // imagem processada (usada no download)
let enhancedUrl = null;

/* ---------- Status do servidor ---------- */
async function checkApi() {
  try {
    const res = await fetch("/api/health");
    const data = await res.json();
    if (res.ok && data.model_loaded) {
      setStatus("ok", "Servidor online");
    } else {
      setStatus("error", "Modelo não carregado");
    }
  } catch {
    setStatus("error", "Servidor indisponível");
  }
}

function setStatus(state, text) {
  els.status.dataset.state = state;
  els.status.textContent = text;
}

/* ---------- Validação ---------- */
function validate(file) {
  const ext = file.name.split(".").pop().toLowerCase();
  const typeOk = ALLOWED_TYPES.includes(file.type) || ALLOWED_EXT.includes(ext);
  if (!typeOk) return "Formato não suportado. Use PNG, JPEG, BMP ou TIFF.";
  if (file.size === 0) return "O arquivo está vazio.";
  if (file.size > MAX_BYTES) return "O arquivo é maior que 20 MB.";
  return null;
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

/* ---------- Seleção do arquivo ---------- */
function handleFile(file) {
  if (!file) return;
  const err = validate(file);
  if (err) {
    showError(err);
    return;
  }
  hideError();
  selectedFile = file;
  showPreview(file);
}

function showPreview(file) {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);

  els.infoName.textContent = file.name;
  els.infoSize.textContent = formatBytes(file.size);
  els.infoDims.textContent = "—";

  els.previewImg.hidden = false;
  els.previewFallback.hidden = true;
  els.previewImg.src = previewUrl;

  els.dropzone.hidden = true;
  els.preview.hidden = false;
}

els.previewImg.addEventListener("load", () => {
  els.infoDims.textContent = `${els.previewImg.naturalWidth} × ${els.previewImg.naturalHeight} px`;
});

// TIFF não é exibido pela maioria dos navegadores.
els.previewImg.addEventListener("error", () => {
  if (!selectedFile) return;
  els.previewImg.hidden = true;
  els.previewFallback.hidden = false;
});

function reset() {
  selectedFile = null;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  clearResult();
  els.previewImg.removeAttribute("src");
  els.resultOriginal.removeAttribute("src");
  els.input.value = "";
  els.preview.hidden = true;
  els.result.hidden = true;
  els.dropzone.hidden = false;
  hideError();
}

function clearResult() {
  if (enhancedUrl) URL.revokeObjectURL(enhancedUrl);
  enhancedUrl = null;
  enhancedBlob = null;
  els.resultEnhanced.removeAttribute("src");
}

/* ---------- Envio para a rede ---------- */
async function enhance() {
  if (!selectedFile) return;
  hideError();
  setLoading(true);

  const form = new FormData();
  form.append("file", selectedFile);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const started = performance.now();

  try {
    const res = await fetch("/api/enhance", {
      method: "POST",
      body: form,
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(await readErrorMessage(res));
    }

    const blob = await res.blob();
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    showResult(blob, seconds);
  } catch (err) {
    if (err.name === "AbortError") {
      showError("O servidor demorou demais para responder. Tente novamente.");
    } else if (err instanceof TypeError) {
      showError("Não foi possível conectar ao servidor. Verifique se ele está rodando.");
      checkApi();
    } else {
      showError(err.message);
    }
  } finally {
    clearTimeout(timer);
    setLoading(false);
  }
}

async function readErrorMessage(res) {
  try {
    const data = await res.json();
    if (data && typeof data.detail === "string") return data.detail;
  } catch {
    /* resposta sem JSON */
  }
  return `Erro ao processar a imagem (código ${res.status}).`;
}

function setLoading(on) {
  els.preview.setAttribute("aria-busy", String(on));
  els.btnEnhance.disabled = on;
  els.btnChange.disabled = on;
  els.btnEnhance.classList.toggle("loading", on);
  els.btnEnhance.querySelector(".btn-label").textContent = on ? "Processando…" : "Melhorar imagem";
}

function showResult(blob, seconds) {
  clearResult();
  enhancedBlob = blob;
  enhancedUrl = URL.createObjectURL(blob);

  const previewFailed = els.previewImg.hidden;
  els.resultOriginal.hidden = previewFailed;
  els.resultOriginalFallback.hidden = !previewFailed;
  if (!previewFailed) els.resultOriginal.src = previewUrl;
  els.resultEnhanced.src = enhancedUrl;

  els.resultMeta.textContent = `${selectedFile.name} · processado em ${seconds} s`;

  els.preview.hidden = true;
  els.result.hidden = false;
}

/* ---------- Erros ---------- */
function showError(msg) {
  els.error.textContent = msg;
  els.error.hidden = false;
}

function hideError() {
  els.error.hidden = true;
}

/* ---------- Eventos ---------- */
els.input.addEventListener("change", () => handleFile(els.input.files[0]));

// Acessibilidade: abrir o seletor de arquivos pelo teclado.
els.dropzone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    els.input.click();
  }
});

els.btnChange.addEventListener("click", () => {
  reset();
  els.input.click();
});

els.btnEnhance.addEventListener("click", enhance);

els.btnNew.addEventListener("click", reset);

els.btnDownload.addEventListener("click", download);

/* ---------- Download ---------- */
function download() {
  if (!enhancedUrl || !selectedFile) return;
  const baseName = selectedFile.name.replace(/\.[^.]+$/, "");
  const link = document.createElement("a");
  link.href = enhancedUrl;
  link.download = `${baseName}_melhorada.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

["dragenter", "dragover"].forEach((evt) =>
  els.dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    els.dropzone.classList.add("dragover");
  })
);

["dragleave", "drop"].forEach((evt) =>
  els.dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    els.dropzone.classList.remove("dragover");
  })
);

els.dropzone.addEventListener("drop", (e) => {
  const files = e.dataTransfer.files;
  if (files.length > 1) {
    showError("Envie apenas uma imagem por vez.");
    return;
  }
  handleFile(files[0]);
});

// Evita que o navegador abra a imagem se ela for solta fora da área.
["dragover", "drop"].forEach((evt) =>
  window.addEventListener(evt, (e) => e.preventDefault())
);

checkApi();
