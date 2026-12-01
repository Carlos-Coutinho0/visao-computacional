"""Servidor web: serve o site e expõe a API de melhoria de imagens.

Executar (na raiz do projeto):
    uvicorn backend.app:app --reload
"""

import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from PIL import Image

from backend import imaging, model

FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"

MAX_UPLOAD_BYTES = 20 * 1024 * 1024  # 20 MB

logger = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(_: FastAPI):
    model.load_model()
    yield


app = FastAPI(title="Melhoria de Imagens de Ressonância", lifespan=lifespan)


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


def png_response(image: Image.Image) -> Response:
    return Response(content=imaging.to_png_bytes(image), media_type="image/png")


@app.get("/api/health")
def health():
    return {"status": "ok", "model_loaded": model.is_loaded()}


@app.post("/api/preview")
async def preview(file: UploadFile = File(...)):
    """Converte a imagem para PNG, para exibir formatos que o navegador
    não abre sozinho (DICOM, TIFF)."""
    return png_response(await read_upload(file))


@app.post("/api/enhance")
async def enhance(file: UploadFile = File(...)):
    image = await read_upload(file)
    try:
        result = model.enhance(image)
    except Exception:
        logger.exception("Falha ao processar %s", file.filename)
        raise HTTPException(
            status_code=500,
            detail="Erro interno ao processar a imagem. Tente novamente.",
        ) from None
    return png_response(result)


@app.post("/api/metrics")
async def metrics(
    original: UploadFile = File(...),
    enhanced: UploadFile = File(...),
    reference: UploadFile = File(...),
):
    """PSNR e SSIM da original e da melhorada em relação a uma referência."""
    orig = await read_upload(original, "Imagem original")
    enh = await read_upload(enhanced, "Imagem melhorada")
    ref = await read_upload(reference, "Imagem de referência")
    try:
        return imaging.compute_metrics(orig, enh, ref)
    except imaging.ImageReadError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None


# Site estático. Montado por último para não sobrepor as rotas /api.
app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
