const MAX_BYTES = 20 * 1024 * 1024; // mesmo limite do backend
const ALLOWED_EXT = ["png", "jpg", "jpeg", "bmp", "tif", "tiff", "dcm", "dicom"];
const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/bmp", "image/tiff", "application/dicom"];
// Formatos que o navegador exibe sozinho; os demais (TIFF, DICOM) são
// convertidos pelo servidor para a prévia.
const NATIVE_EXT = ["png", "jpg", "jpeg", "bmp"];
// Três restaurações + quatro detecções podem levar um tempo na CPU.
const REQUEST_TIMEOUT_MS = 300_000;

// Nomes exibidos e cores das caixas para cada classe da EfficientNet.
const CLASSES = {
  Glioma: { label: "Glioma", color: "#ff6b6b" },
  Meningioma: { label: "Meningioma", color: "#ffd43b" },
  Pituitary: { label: "Hipófise", color: "#4dabf7" },
  No_Tumor: { label: "Sem tumor", color: "#69db7c" },
};
const FALLBACK_CLASS = { color: "#e599f7" };

const SVG_NS = "http://www.w3.org/2000/svg";

const $ = (id) => document.getElementById(id);

const EXAMPLE_URL = "exemplos/exemplo_rm.jpg";

const els = {
  status: $("api-status"),
  upload: $("upload"),
  dropzone: $("dropzone"),
  btnExample: $("btn-example"),
  progressNote: $("progress-note"),
  summary: $("summary"),
  summaryTitle: $("summary-title"),
  summarySub: $("summary-sub"),
  summaryGrid: $("summary-grid"),
  lightbox: $("lightbox"),
  lightboxTitle: $("lightbox-title"),
  lightboxFrame: $("lightbox-frame"),
  lightboxClose: $("lightbox-close"),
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
  btnProcess: $("btn-process"),
  btnNew: $("btn-new"),
  result: $("result"),
  tabGrid: $("tab-grid"),
  tabSlider: $("tab-slider"),
  toggleBoxes: $("toggle-boxes"),
  viewGrid: $("view-grid"),
  viewSlider: $("view-slider"),
  sliderMethod: $("slider-method"),
  sliderFrame: $("slider-frame"),
  sliderOriginal: $("slider-original"),
  sliderOther: $("slider-other"),
  sliderTagRight: $("slider-tag-right"),
  sliderRange: $("slider-range"),
  resultMeta: $("result-meta"),
  metrics: $("metrics"),
  metricsStatus: $("metrics-status"),
  metricsTable: $("metrics-table"),
  metricsBody: $("metrics-body"),
  metricsNote: $("metrics-note"),
  error: $("error"),
};

let selectedFile = null;
let referenceFile = null;
let displayUrl = null; // imagem original em formato exibível (prévia)
let lastResult = null; // resposta de /api/compare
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

const pct = (v) => `${Math.round(v * 100)}%`;

function classInfo(name) {
  return CLASSES[name] || { label: name || "—", ...FALLBACK_CLASS };
}

function setUrl(current, next) {
  if (current) URL.revokeObjectURL(current);
  return next;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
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
      const where = data.device && data.device.startsWith("cuda") ? "GPU" : "CPU";
      setStatus("ok", `Servidor online · ${where}`);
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

  els.upload.hidden = true;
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
  els.upload.hidden = false;
  hideError();
}

/* ---------- Imagem de exemplo ---------- */
async function loadExample() {
  hideError();
  els.btnExample.disabled = true;
  try {
    const res = await fetch(EXAMPLE_URL);
    if (!res.ok) throw new Error();
    const blob = await res.blob();
    handleFile(new File([blob], "exemplo_rm.jpg", { type: blob.type || "image/jpeg" }));
  } catch {
    showError("Não foi possível carregar a imagem de exemplo.");
  } finally {
    els.btnExample.disabled = false;
  }
}

function clearResult() {
  lastResult = null;
  els.viewGrid.replaceChildren();
  els.summaryGrid.replaceChildren();
  els.sliderMethod.replaceChildren();
  els.metricsBody.replaceChildren();
  els.sliderOriginal.removeAttribute("src");
  els.sliderOther.removeAttribute("src");
  els.metrics.hidden = true;
}

/* ---------- Envio para o servidor ---------- */
async function processImage() {
  if (!selectedFile) return;
  hideError();
  setLoading(true);

  const form = new FormData();
  form.append("file", selectedFile);
  if (referenceFile) form.append("reference", referenceFile);

  try {
    const res = await postForm("/api/compare", form);
    showResult(await res.json());
  } catch (err) {
    showError(err.message);
  } finally {
    setLoading(false);
  }
}

function setLoading(on) {
  els.preview.setAttribute("aria-busy", String(on));
  els.btnProcess.disabled = on;
  els.btnChange.disabled = on;
  els.btnRef.disabled = on;
  els.btnProcess.classList.toggle("loading", on);
  els.btnProcess.querySelector(".btn-label").textContent = on ? "Processando…" : "Processar imagem";
  els.progressNote.hidden = !on;
}

/* ---------- Resultado ---------- */
function showResult(data) {
  clearResult();
  lastResult = data;

  renderSummary(data.methods);
  for (const method of data.methods) {
    els.viewGrid.append(buildCard(method, data.width, data.height));
  }
  setupSlider(data.methods);
  if (data.metrics) renderMetrics(data.metrics, data.methods);
  applyBoxesVisibility();

  let meta = `${selectedFile.name} · ${data.width} × ${data.height} px · processado em ${data.seconds.toFixed(1)} s`;
  if (data.resized_from) {
    meta += ` · reduzida de ${data.resized_from[0]} × ${data.resized_from[1]} px`;
  }
  els.resultMeta.textContent = meta;
  selectView("grid");

  els.preview.hidden = true;
  els.result.hidden = false;
  els.result.closest(".card").scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ---------- Resumo entre métodos ---------- */

// Classes encontradas numa versão, como texto ordenado ("Glioma|Meningioma"),
// para comparar com a original sem depender da ordem das caixas.
function classSignature(method) {
  return method.detections.map((d) => d.class_name ?? d.yolo_class).sort().join("|");
}

function renderSummary(methods) {
  const original = methods.find((m) => m.key === "original");
  const reference = classSignature(original);
  const restored = methods.filter((m) => m.key !== "original");
  const changed = restored.filter((m) => classSignature(m) !== reference);

  els.summary.dataset.state = changed.length ? "changed" : "same";
  if (changed.length === 0) {
    els.summaryTitle.textContent = "Todas as versões concordam com a original";
    els.summarySub.textContent = "As restaurações não mudaram as classes encontradas pelo detector.";
  } else {
    const names = changed.map((m) => m.label).join(", ");
    els.summaryTitle.textContent = `O resultado mudou em ${changed.length} de ${restored.length} restaurações`;
    els.summarySub.textContent = `Classes diferentes da original em: ${names}. Compare as imagens abaixo.`;
  }

  for (const m of methods) {
    const isOriginal = m.key === "original";
    const isChanged = !isOriginal && classSignature(m) !== reference;
    const item = el("div", `summary-item${isChanged ? " changed" : ""}`);

    const head = el("div", "summary-method");
    head.append(el("span", null, m.label));
    head.append(isOriginal
      ? el("span", "badge badge-ref", "referência")
      : el("span", `badge ${isChanged ? "badge-changed" : "badge-same"}`, isChanged ? "mudou" : "igual"));
    item.append(head);

    const pills = el("div", "pills");
    if (m.detections.length === 0) {
      pills.append(el("span", "pill pill-empty", "Nenhuma detecção"));
    }
    for (const d of m.detections) {
      const cls = classInfo(d.class_name ?? d.yolo_class);
      const score = d.cnn_score ?? d.yolo_score;
      const pill = el("span", "pill", `${cls.label} ${pct(score)}`);
      pill.style.setProperty("--pill", cls.color);
      pills.append(pill);
    }
    item.append(pills);
    els.summaryGrid.append(item);
  }
}

/* ---------- Cartões da grade ---------- */
function buildCard(method, width, height) {
  const card = el("figure", "method-card");

  const caption = el("figcaption", "method-head");
  caption.append(el("span", "method-name", method.label));
  caption.append(el("span", "method-time", `${method.seconds.toFixed(1)} s`));
  card.append(caption);

  const frame = el("div", "compare-frame");
  const img = el("img");
  img.src = method.image;
  img.alt = describeImage(method);

  const zoom = el("button", "zoom-btn");
  zoom.type = "button";
  zoom.setAttribute("aria-label", `Ampliar imagem ${method.label}`);
  zoom.addEventListener("click", () => openLightbox(method, width, height));

  const hint = el("span", "zoom-hint");
  hint.setAttribute("aria-hidden", "true");
  hint.innerHTML = '<svg viewBox="0 0 24 24"><path d="M15 4h5v5M9 20H4v-5M20 4l-6 6M4 20l6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  frame.append(img, buildOverlay(method.detections, width, height), zoom, hint);
  card.append(frame);

  card.append(buildDetectionList(method.detections));

  const download = el("button", "btn btn-secondary btn-small method-download", "Baixar PNG");
  download.type = "button";
  download.addEventListener("click", () => downloadImage(method));
  card.append(download);

  return card;
}

function describeImage(method) {
  const n = method.detections.length;
  const found = n === 0 ? "nenhuma detecção" : `${n} detecç${n === 1 ? "ão" : "ões"}`;
  return `Imagem ${method.label}, ${found}`;
}

// Caixas desenhadas em SVG com as mesmas coordenadas da imagem; o viewBox faz
// a escala acompanhar o tamanho exibido (mesmo encaixe do object-fit: contain).
function buildOverlay(detections, width, height) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "boxes");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  svg.setAttribute("aria-hidden", "true");

  const size = Math.max(width, height);
  const stroke = Math.max(2, size / 200);
  const fontSize = Math.max(11, size / 34);
  const padX = fontSize * 0.45;
  const tagH = fontSize * 1.5;
  const placed = []; // etiquetas já posicionadas, para evitar sobreposição

  const overlaps = (a) =>
    placed.some((b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y);

  // Caixas maiores primeiro: as etiquetas pequenas se ajustam em volta delas.
  const ordered = [...detections].sort(
    (a, b) => (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]) - (a.box[2] - a.box[0]) * (a.box[3] - a.box[1])
  );

  for (const d of ordered) {
    const [x1, y1, x2, y2] = d.box;
    const { color, label } = classInfo(d.class_name ?? d.yolo_class);
    const score = d.cnn_score ?? d.yolo_score;
    const text = `${label} ${pct(score)}`;

    const rect = document.createElementNS(SVG_NS, "rect");
    rect.setAttribute("x", x1);
    rect.setAttribute("y", y1);
    rect.setAttribute("width", x2 - x1);
    rect.setAttribute("height", y2 - y1);
    rect.setAttribute("rx", stroke * 1.5);
    rect.setAttribute("fill", color);
    rect.setAttribute("fill-opacity", "0.08");
    rect.setAttribute("stroke", color);
    rect.setAttribute("stroke-width", stroke);
    svg.append(rect);

    // Largura aproximada do texto (fonte sem serifa, negrito).
    const w = text.length * fontSize * 0.6 + padX * 2;
    const clampX = (x) => Math.min(Math.max(0, x), width - w);
    // Posições candidatas: acima da caixa, abaixo dela, dentro no topo.
    const candidates = [
      { x: clampX(x1 - stroke / 2), y: y1 - tagH - stroke / 2 },
      { x: clampX(x1 - stroke / 2), y: y2 + stroke / 2 },
      { x: clampX(x1 + stroke), y: y1 + stroke },
    ].filter((c) => c.y >= 0 && c.y + tagH <= height);
    const spot = candidates.find((c) => !overlaps({ ...c, w, h: tagH }))
      ?? candidates[0] ?? { x: clampX(x1), y: Math.max(0, y1) };
    placed.push({ ...spot, w, h: tagH });

    const tag = document.createElementNS(SVG_NS, "rect");
    tag.setAttribute("x", spot.x);
    tag.setAttribute("y", spot.y);
    tag.setAttribute("width", w);
    tag.setAttribute("height", tagH);
    tag.setAttribute("rx", tagH / 3.5);
    tag.setAttribute("fill", color);

    const t = document.createElementNS(SVG_NS, "text");
    t.setAttribute("x", spot.x + padX);
    t.setAttribute("y", spot.y + tagH / 2);
    t.setAttribute("dominant-baseline", "central");
    t.setAttribute("font-size", fontSize);
    t.setAttribute("fill", "#0b0f19");
    t.setAttribute("class", "box-label");
    t.textContent = text;

    svg.append(tag, t);
  }
  return svg;
}

/* ---------- Imagem ampliada ---------- */
function openLightbox(method, width, height) {
  els.lightboxTitle.textContent = method.label;
  const img = el("img");
  img.src = method.image;
  img.alt = describeImage(method);
  els.lightboxFrame.replaceChildren(img, buildOverlay(method.detections, width, height));
  // As caixas seguem o mesmo interruptor da grade.
  els.lightbox.classList.toggle("hide-boxes", !els.toggleBoxes.checked);
  els.lightbox.showModal();
}

els.lightboxClose.addEventListener("click", () => els.lightbox.close());
// Clique fora do conteúdo (no fundo escurecido) fecha.
els.lightbox.addEventListener("click", (e) => {
  if (e.target === els.lightbox) els.lightbox.close();
});

function buildDetectionList(detections) {
  if (detections.length === 0) {
    return el("p", "detections-empty", "Nenhuma detecção acima do limiar.");
  }
  const list = el("ul", "detections");
  for (const d of detections) {
    const cls = classInfo(d.class_name);
    const item = el("li");
    const dot = el("span", "dot");
    dot.style.background = cls.color;
    item.append(dot);
    item.append(el("strong", null, cls.label));
    if (d.cnn_score !== null) item.append(el("span", "det-score", pct(d.cnn_score)));
    const yolo = classInfo(d.yolo_class);
    item.append(el("span", "detections-yolo", `YOLO: ${yolo.label} ${pct(d.yolo_score)}`));
    list.append(item);
  }
  return list;
}

function applyBoxesVisibility() {
  els.result.classList.toggle("hide-boxes", !els.toggleBoxes.checked);
}

/* ---------- Métricas ---------- */
function renderMetrics(metrics, methods) {
  els.metrics.hidden = false;
  els.metricsNote.hidden = true;

  if (metrics.error) {
    els.metricsTable.hidden = true;
    els.metricsStatus.textContent = `Não foi possível calcular as métricas: ${metrics.error}`;
    return;
  }

  const psnrVal = (v) => (v === null ? Infinity : v);
  const values = methods.map((m) => metrics.values[m.key]);
  const bestPsnr = Math.max(...values.map((v) => psnrVal(v.psnr)));
  const bestSsim = Math.max(...values.map((v) => v.ssim));

  methods.forEach((m, i) => {
    const v = values[i];
    const row = el("tr");
    const head = el("th", null, m.label);
    head.scope = "row";
    const psnr = el("td", null, v.psnr === null ? "∞ (idêntica)" : v.psnr.toFixed(2));
    const ssim = el("td", null, v.ssim.toFixed(4));
    psnr.classList.toggle("best", psnrVal(v.psnr) === bestPsnr);
    ssim.classList.toggle("best", v.ssim === bestSsim);
    row.append(head, psnr, ssim);
    els.metricsBody.append(row);
  });

  els.metricsStatus.textContent = "";
  els.metricsTable.hidden = false;
  els.metricsNote.hidden = !metrics.resized;
}

/* ---------- Visualização: grade / slider ---------- */
function selectView(view) {
  const slider = view === "slider";
  els.tabGrid.setAttribute("aria-selected", String(!slider));
  els.tabSlider.setAttribute("aria-selected", String(slider));
  els.viewGrid.hidden = slider;
  els.viewSlider.hidden = !slider;
}

function setupSlider(methods) {
  const original = methods.find((m) => m.key === "original");
  els.sliderOriginal.src = original.image;

  for (const m of methods) {
    if (m.key === "original") continue;
    const option = el("option", null, m.label);
    option.value = m.key;
    els.sliderMethod.append(option);
  }
  els.sliderMethod.value = "diffusion";
  updateSliderMethod();
  setSliderPos(50);
}

function updateSliderMethod() {
  const method = lastResult?.methods.find((m) => m.key === els.sliderMethod.value);
  if (!method) return;
  els.sliderOther.src = method.image;
  els.sliderOther.alt = `Imagem ${method.label}`;
  els.sliderTagRight.textContent = method.label;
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

els.tabGrid.addEventListener("click", () => selectView("grid"));
els.tabSlider.addEventListener("click", () => selectView("slider"));
els.toggleBoxes.addEventListener("change", applyBoxesVisibility);
els.sliderMethod.addEventListener("change", updateSliderMethod);
els.sliderRange.addEventListener("input", () => setSliderPos(Number(els.sliderRange.value)));

els.sliderFrame.addEventListener("pointerdown", (e) => {
  els.sliderFrame.setPointerCapture(e.pointerId);
  sliderFromPointer(e);
});
els.sliderFrame.addEventListener("pointermove", (e) => {
  if (els.sliderFrame.hasPointerCapture(e.pointerId)) sliderFromPointer(e);
});

/* ---------- Download ---------- */
function downloadImage(method) {
  if (!selectedFile) return;
  const baseName = selectedFile.name.replace(/\.[^.]+$/, "");
  const link = document.createElement("a");
  link.href = method.image;
  link.download = `${baseName}_${method.key}.png`;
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

els.btnProcess.addEventListener("click", processImage);
els.btnExample.addEventListener("click", loadExample);
els.btnNew.addEventListener("click", reset);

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
