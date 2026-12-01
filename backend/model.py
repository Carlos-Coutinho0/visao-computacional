"""Camada de inferência.

Usa o pipeline treinado no notebook (`notebooks/definitivomegablaster.ipynb`),
cujo código está em `backend/mri_pipeline.py`:

- três restaurações da imagem: NLM e BM3D (filtros clássicos) e difusão (rede);
- em cada versão (original + restaurações), o YOLO localiza o tumor e a
  EfficientNet classifica cada região encontrada.
"""

import threading
import time
from pathlib import Path

from PIL import Image, ImageOps

from backend.imaging import to_display

WEIGHTS_DIR = Path(__file__).resolve().parent / "weights"

# Imagens maiores que isso são reduzidas antes do processamento: BM3D e NLM
# ficam muito lentos na CPU em imagens grandes (cortes de RM raramente passam de 512 px).
MAX_SIDE = 1024

# Ordem e nomes exibidos no site.
METHODS = {
    "original": "Original",
    "nlm": "NLM",
    "bm3d": "BM3D",
    "diffusion": "Difusão (rede)",
}

# Parâmetros padrão do notebook.
CONFIDENCE = 0.40
DIFFUSION_STEPS = 16
DIFFUSION_STRENGTH = 0.60
SEED = 42
NLM_H = 0.05
BM3D_SIGMA = 0.04

_pipeline = None
# O YOLO e os modelos PyTorch não são seguros para uso simultâneo por várias
# requisições; processa uma imagem por vez.
_lock = threading.Lock()


def load_model() -> None:
    """Carrega os pesos uma única vez, na inicialização do servidor."""
    global _pipeline
    from backend.mri_pipeline import MRIPipeline

    _pipeline = MRIPipeline.from_folder(WEIGHTS_DIR)


def is_loaded() -> bool:
    return _pipeline is not None


def device() -> str | None:
    return str(_pipeline.device) if _pipeline is not None else None


def _prepare(image: Image.Image) -> tuple[Image.Image, tuple[int, int] | None]:
    """Converte para RGB de 8 bits e limita o tamanho. Devolve o tamanho
    original quando a imagem precisou ser reduzida."""
    rgb = ImageOps.exif_transpose(to_display(image)).convert("RGB")
    if max(rgb.size) <= MAX_SIDE:
        return rgb, None
    original_size = rgb.size
    return ImageOps.contain(rgb, (MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS), original_size


def _restorations(image: Image.Image):
    from backend.mri_pipeline import restore, restore_bm3d, restore_nlm

    yield "original", lambda: image
    yield "nlm", lambda: restore_nlm(image, h=NLM_H)
    yield "bm3d", lambda: restore_bm3d(image, sigma_psd=BM3D_SIGMA)
    yield "diffusion", lambda: restore(
        image, _pipeline.denoiser, _pipeline.config, _pipeline.device,
        steps=DIFFUSION_STEPS, strength=DIFFUSION_STRENGTH, seed=SEED,
    )


def compare(image: Image.Image) -> dict:
    """Aplica as restaurações e roda o mesmo detector em cada versão.

    Devolve:
        {
          "image": imagem de entrada já preparada (RGB),
          "resized_from": (w, h) original ou None,
          "methods": [
            {"key", "label", "image" (PIL), "seconds",
             "detections": [{"box", "class_name", "cnn_score", "yolo_class", "yolo_score"}]}
          ],
        }
    """
    if _pipeline is None:
        raise RuntimeError("Modelo não carregado.")

    prepared, resized_from = _prepare(image)
    methods = []
    with _lock:
        for key, run in _restorations(prepared):
            start = time.perf_counter()
            result = run()
            detections = _pipeline.detect(result, conf=CONFIDENCE)
            methods.append({
                "key": key,
                "label": METHODS[key],
                "image": result,
                "seconds": round(time.perf_counter() - start, 2),
                "detections": [_clean_detection(d) for d in detections],
            })
    return {"image": prepared, "resized_from": resized_from, "methods": methods}


def _clean_detection(detection: dict) -> dict:
    return {
        "box": [round(v, 1) for v in detection["xyxy"]],
        "class_name": detection.get("class_name"),
        "cnn_score": round(detection["cnn_score"], 4) if "cnn_score" in detection else None,
        "yolo_class": detection["yolo_class"],
        "yolo_score": round(detection["yolo_score"], 4),
    }
