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
  error: document.getElementById("error"),
};

// Arquivo escolhido pelo usuário (usado na etapa de envio).
let selectedFile = null;
let previewUrl = null;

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
  els.previewImg.removeAttribute("src");
  els.input.value = "";
  els.preview.hidden = true;
  els.dropzone.hidden = false;
  hideError();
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

els.btnChange.addEventListener("click", () => {
  reset();
  els.input.click();
});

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
