const MAX_BYTES = 20 * 1024 * 1024; // mesmo limite do backend
const ALLOWED_EXT = ["png", "jpg", "jpeg", "bmp", "tif", "tiff", "dcm", "dicom"];
const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/bmp", "image/tiff", "application/dicom"];
// Formatos que o navegador exibe sozinho; os demais (TIFF, DICOM) são
// convertidos pelo servidor para a prévia.
const NATIVE_EXT = ["png", "jpg", "jpeg", "bmp"];
const REQUEST_TIMEOUT_MS = 120_000;

const $ = (id) => document.getElementById(id);

const els = {
  status: $("api-status"),
  dropzone: $("dropzone"),
  input: $("file-input"),
  preview: $("preview"),
  previewImg: $("preview-img"),
  previewFallback: $("preview-fallback"),
  infoName: $("info-name"),
  infoSize: $("info-size"),
  infoDims: $("info-dims"),
  refInput: $("ref-input"),
  btnRef: $("btn-ref"),
  refSelected: $("ref-selected"),
  refName: $("ref-name"),
  btnRefRemove: $("btn-ref-remove"),
  btnChange: $("btn-change"),
  btnEnhance: $("btn-enhance"),
  btnNew: $("btn-new"),
  btnDownload: $("btn-download"),
  result: $("result"),
  tabSide: $("tab-side"),
  tabSlider: $("tab-slider"),
  viewSide: $("view-side"),
  viewSlider: $("view-slider"),
  resultOriginal: $("result-original"),
  resultEnhanced: $("result-enhanced"),
  sliderFrame: $("slider-frame"),
  sliderOriginal: $("slider-original"),
  sliderEnhanced: $("slider-enhanced"),
  sliderRange: $("slider-range"),
  resultMeta: $("result-meta"),
  metrics: $("metrics"),
  metricsStatus: $("metrics-status"),
  metricsTable: $("metrics-table"),
  metricsNote: $("metrics-note"),
  mOrigPsnr: $("m-orig-psnr"),
  mOrigSsim: $("m-orig-ssim"),
  mEnhPsnr: $("m-enh-psnr"),
  mEnhSsim: $("m-enh-ssim"),
  error: $("error"),
};

let selectedFile = null;
let referenceFile = null;
let displayUrl = null; // imagem original em formato exibível (prévia e resultado)
let enhancedBlob = null;
let enhancedUrl = null;
let previewToken = 0; // invalida prévias antigas se o usuário trocar de arquivo
let triedServerPreview = false;

/* ---------- Utilidades ---------- */
function extOf(name) {
  const parts = name.toLowerCase().split(".");
  return parts.length > 1 ? parts.pop() : "";
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function setUrl(current, next) {
  if (current) URL.revokeObjectURL(current);
  return next;
}

async function readErrorMessage(res) {
  try {
    const data = await res.json();
    if (data && typeof data.detail === "string") return data.detail;
  } catch {
    /* resposta sem JSON */
  }
  return `Erro no servidor (código ${res.status}).`;
}

async function postForm(url, form) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { method: "POST", body: form, signal: controller.signal });
    if (!res.ok) throw new Error(await readErrorMessage(res));
    return res;
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error("O servidor demorou demais para responder. Tente novamente.");
    }
    if (err instanceof TypeError) {
      checkApi();
      throw new Error("Não foi possível conectar ao servidor. Verifique se ele está rodando.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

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
  const typeOk = ALLOWED_TYPES.includes(file.type) || ALLOWED_EXT.includes(extOf(file.name));
  if (!typeOk) return "Formato não suportado. Use PNG, JPEG, BMP, TIFF ou DICOM.";
  if (file.size === 0) return "O arquivo está vazio.";
  if (file.size > MAX_BYTES) return "O arquivo é maior que 20 MB.";
  return null;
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
  previewToken++;
  triedServerPreview = false;

  els.infoName.textContent = file.name;
  els.infoSize.textContent = formatBytes(file.size);
  els.infoDims.textContent = "—";

  els.dropzone.hidden = true;
  els.preview.hidden = false;

  if (NATIVE_EXT.includes(extOf(file.name))) {
    displayUrl = setUrl(displayUrl, URL.createObjectURL(file));
    showPreviewImage();
  } else {
    loadServerPreview(file);
  }
}

function showPreviewImage() {
  els.previewFallback.hidden = true;
  els.previewImg.hidden = false;
  els.previewImg.src = displayUrl;
}

function showPreviewMessage(msg) {
  els.previewImg.hidden = true;
  els.previewImg.removeAttribute("src");
  els.previewFallback.textContent = msg;
  els.previewFallback.hidden = false;
}

// Pede ao servidor um PNG da imagem (DICOM, TIFF ou arquivo que o navegador não abriu).
async function loadServerPreview(file) {
  triedServerPreview = true;
  const token = previewToken;
  showPreviewMessage("Gerando prévia…");

  const form = new FormData();
  form.append("file", file);
  try {
    const res = await postForm("/api/preview", form);
    const blob = await res.blob();
    if (token !== previewToken) return; // usuário já trocou de arquivo
    displayUrl = setUrl(displayUrl, URL.createObjectURL(blob));
    showPreviewImage();
  } catch (err) {
    if (token !== previewToken) return;
    displayUrl = setUrl(displayUrl, null);
    showPreviewMessage(`Prévia indisponível: ${err.message}`);
  }
}

els.previewImg.addEventListener("load", () => {
  els.infoDims.textContent = `${els.previewImg.naturalWidth} × ${els.previewImg.naturalHeight} px`;
});

// Se o navegador não conseguir exibir o arquivo, tenta a conversão no servidor.
els.previewImg.addEventListener("error", () => {
  if (!selectedFile || !els.previewImg.getAttribute("src")) return;
  if (!triedServerPreview) loadServerPreview(selectedFile);
});

/* ---------- Imagem de referência ---------- */
function handleReference(file) {
  if (!file) return;
  const err = validate(file);
  if (err) {
    showError(`Imagem de referência: ${err}`);
    return;
  }
  hideError();
  referenceFile = file;
  els.refName.textContent = file.name;
  els.refSelected.hidden = false;
  els.btnRef.hidden = true;
}

function clearReference() {
  referenceFile = null;
  els.refInput.value = "";
  els.refSelected.hidden = true;
  els.btnRef.hidden = false;
}

/* ---------- Reiniciar ---------- */
function reset() {
  previewToken++;
  selectedFile = null;
  displayUrl = setUrl(displayUrl, null);
  clearResult();
  clearReference();
  els.previewImg.removeAttribute("src");
  els.input.value = "";
  els.preview.hidden = true;
  els.result.hidden = true;
  els.dropzone.hidden = false;
  hideError();
}

function clearResult() {
  enhancedUrl = setUrl(enhancedUrl, null);
  enhancedBlob = null;
  for (const img of [els.resultOriginal, els.resultEnhanced, els.sliderOriginal, els.sliderEnhanced]) {
    img.removeAttribute("src");
  }
  els.metrics.hidden = true;
}

/* ---------- Envio para a rede ---------- */
async function enhance() {
  if (!selectedFile) return;
  hideError();
  setLoading(true);

  const form = new FormData();
  form.append("file", selectedFile);
  const started = performance.now();

  try {
    const res = await postForm("/api/enhance", form);
    const blob = await res.blob();
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    showResult(blob, seconds);
    if (referenceFile) computeMetrics();
  } catch (err) {
    showError(err.message);
  } finally {
    setLoading(false);
  }
}

function setLoading(on) {
  els.preview.setAttribute("aria-busy", String(on));
  els.btnEnhance.disabled = on;
  els.btnChange.disabled = on;
  els.btnRef.disabled = on;
  els.btnEnhance.classList.toggle("loading", on);
  els.btnEnhance.querySelector(".btn-label").textContent = on ? "Processando…" : "Melhorar imagem";
}

function showResult(blob, seconds) {
  clearResult();
  enhancedBlob = blob;
  enhancedUrl = URL.createObjectURL(blob);

  if (displayUrl) {
    els.resultOriginal.src = displayUrl;
    els.sliderOriginal.src = displayUrl;
  }
  els.resultEnhanced.src = enhancedUrl;
  els.sliderEnhanced.src = enhancedUrl;

  els.resultMeta.textContent = `${selectedFile.name} · processado em ${seconds} s`;
  setSliderPos(50);
  selectView("side");

  els.preview.hidden = true;
  els.result.hidden = false;
}

/* ---------- Métricas ---------- */
async function computeMetrics() {
  els.metrics.hidden = false;
  els.metricsTable.hidden = true;
  els.metricsNote.hidden = true;
  els.metricsStatus.textContent = "Calculando métricas…";

  const form = new FormData();
  form.append("original", selectedFile);
  form.append("enhanced", enhancedBlob, "melhorada.png");
  form.append("reference", referenceFile);

  try {
    const res = await postForm("/api/metrics", form);
    const data = await res.json();
    renderMetrics(data);
  } catch (err) {
    els.metricsStatus.textContent = `Não foi possível calcular as métricas: ${err.message}`;
  }
}

function renderMetrics({ original, enhanced, resized }) {
  const fmtPsnr = (v) => (v === null ? "∞ (idêntica)" : v.toFixed(2));
  const psnrVal = (v) => (v === null ? Infinity : v);

  els.mOrigPsnr.textContent = fmtPsnr(original.psnr);
  els.mEnhPsnr.textContent = fmtPsnr(enhanced.psnr);
  els.mOrigSsim.textContent = original.ssim.toFixed(4);
  els.mEnhSsim.textContent = enhanced.ssim.toFixed(4);

  // Destaca o melhor valor de cada métrica.
  markBest(els.mOrigPsnr, els.mEnhPsnr, psnrVal(original.psnr), psnrVal(enhanced.psnr));
  markBest(els.mOrigSsim, els.mEnhSsim, original.ssim, enhanced.ssim);

  els.metricsStatus.textContent = "";
  els.metricsTable.hidden = false;
  els.metricsNote.hidden = !resized;
}

function markBest(cellA, cellB, a, b) {
  cellA.classList.toggle("best", a > b);
  cellB.classList.toggle("best", b > a);
}

/* ---------- Visualização: lado a lado / slider ---------- */
function selectView(view) {
  const slider = view === "slider";
  els.tabSide.setAttribute("aria-selected", String(!slider));
  els.tabSlider.setAttribute("aria-selected", String(slider));
  els.viewSide.hidden = slider;
  els.viewSlider.hidden = !slider;
}

function setSliderPos(percent) {
  const p = Math.min(100, Math.max(0, percent));
  els.sliderFrame.style.setProperty("--pos", `${p}%`);
  els.sliderRange.value = String(p);
}

function sliderFromPointer(e) {
  const rect = els.sliderFrame.getBoundingClientRect();
  setSliderPos(((e.clientX - rect.left) / rect.width) * 100);
}

els.tabSide.addEventListener("click", () => selectView("side"));
els.tabSlider.addEventListener("click", () => selectView("slider"));
els.sliderRange.addEventListener("input", () => setSliderPos(Number(els.sliderRange.value)));

els.sliderFrame.addEventListener("pointerdown", (e) => {
  els.sliderFrame.setPointerCapture(e.pointerId);
  sliderFromPointer(e);
});
els.sliderFrame.addEventListener("pointermove", (e) => {
  if (els.sliderFrame.hasPointerCapture(e.pointerId)) sliderFromPointer(e);
});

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

els.btnRef.addEventListener("click", () => els.refInput.click());
els.refInput.addEventListener("change", () => handleReference(els.refInput.files[0]));
els.btnRefRemove.addEventListener("click", clearReference);

els.btnEnhance.addEventListener("click", enhance);
els.btnNew.addEventListener("click", reset);
els.btnDownload.addEventListener("click", download);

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
