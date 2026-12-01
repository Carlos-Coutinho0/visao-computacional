"""Servidor web: serve o site e expõe a API de restauração e detecção.

Executar (na raiz do projeto):
    uvicorn backend.app:app --reload
"""

import logging
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from PIL import Image

from backend import imaging, model

FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"

MAX_UPLOAD_BYTES = 20 * 1024 * 1024  # 20 MB

logger = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(_: FastAPI):
    try:
        model.load_model()
        logger.info("Modelos carregados (%s).", model.device())
    except Exception:
        # O site continua no ar e o indicador de status mostra o problema.
        logger.exception("Falha ao carregar os modelos de backend/weights/")
    yield


app = FastAPI(title="Restauração e Detecção em Ressonância", lifespan=lifespan)


async def read_upload(file: UploadFile, label: str | None = None) -> Image.Image:
    """Lê e valida um arquivo enviado, devolvendo a imagem PIL.

    `label` identifica o arquivo nas mensagens de erro quando a rota recebe
    mais de um (ex.: "Imagem de referência").
    """
    prefix = f"{label}: " if label else ""
    data = await file.read()
    if len(data) == 0:
        raise HTTPException(status_code=400, detail=f"{prefix}Arquivo vazio.")
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail=f"{prefix}Arquivo maior que 20 MB.")
    try:
        return imaging.load_image(data, file.filename)
    except imaging.UnsupportedFormatError as exc:
        raise HTTPException(status_code=415, detail=f"{prefix}{exc}") from None
    except imaging.ImageReadError as exc:
        raise HTTPException(status_code=400, detail=f"{prefix}{exc}") from None


@app.get("/api/health")
def health():
    return {"status": "ok", "model_loaded": model.is_loaded(), "device": model.device()}


@app.post("/api/preview")
async def preview(file: UploadFile = File(...)):
    """Converte a imagem para PNG, para exibir formatos que o navegador
    não abre sozinho (DICOM, TIFF)."""
    image = await read_upload(file)
    return Response(content=imaging.to_png_bytes(image), media_type="image/png")


@app.post("/api/compare")
async def compare(file: UploadFile = File(...), reference: UploadFile | None = File(None)):
    """Restaura a imagem com NLM, BM3D e difusão e roda a detecção em cada versão.

    Se uma imagem de referência for enviada, devolve também PSNR e SSIM de
    cada versão em relação a ela.
    """
    if not model.is_loaded():
        raise HTTPException(status_code=503, detail="Modelo não carregado no servidor.")

    image = await read_upload(file)
    # Valida a referência antes do processamento, que é a parte demorada.
    ref = await read_upload(reference, "Imagem de referência") if reference else None

    started = time.perf_counter()
    try:
        result = await run_in_threadpool(model.compare, image)
    except Exception:
        logger.exception("Falha ao processar %s", file.filename)
        raise HTTPException(
            status_code=500,
            detail="Erro interno ao processar a imagem. Tente novamente.",
        ) from None

    metrics = None
    if ref is not None:
        try:
            metrics = imaging.compute_metrics(
                {m["key"]: m["image"] for m in result["methods"]}, ref
            )
        except imaging.ImageReadError as exc:
            metrics = {"error": str(exc)}

    width, height = result["image"].size
    return {
        "width": width,
        "height": height,
        "resized_from": result["resized_from"],
        "seconds": round(time.perf_counter() - started, 2),
        "methods": [
            {
                "key": m["key"],
                "label": m["label"],
                "seconds": m["seconds"],
                "image": imaging.to_data_url(m["image"]),
                "detections": m["detections"],
            }
            for m in result["methods"]
        ],
        "metrics": metrics,
    }


# Site estático. Montado por último para não sobrepor as rotas /api.
app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
