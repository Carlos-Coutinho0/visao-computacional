"""Servidor web: serve o site e expõe a API de melhoria de imagens.

Executar (na raiz do projeto):
    uvicorn backend.app:app --reload
"""

import io
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from PIL import Image, UnidentifiedImageError

from backend import model

FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"

MAX_UPLOAD_BYTES = 20 * 1024 * 1024  # 20 MB
# Formatos aceitos, conforme detectados pelo Pillow a partir do conteúdo do
# arquivo (mais confiável que o content-type enviado pelo navegador).
ALLOWED_FORMATS = {"PNG", "JPEG", "BMP", "TIFF"}

logger = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(_: FastAPI):
    model.load_model()
    yield


app = FastAPI(title="Melhoria de Imagens de Ressonância", lifespan=lifespan)


@app.get("/api/health")
def health():
    return {"status": "ok", "model_loaded": model.is_loaded()}


@app.post("/api/enhance")
async def enhance(file: UploadFile = File(...)):
    data = await file.read()
    if len(data) == 0:
        raise HTTPException(status_code=400, detail="Arquivo vazio.")
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Arquivo maior que 20 MB.")

    try:
        image = Image.open(io.BytesIO(data))
        image.load()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
        raise HTTPException(
            status_code=400,
            detail="Não foi possível ler a imagem. Verifique se o arquivo não está corrompido.",
        ) from None

    if image.format not in ALLOWED_FORMATS:
        raise HTTPException(
            status_code=415,
            detail=f"Formato não suportado ({image.format}). Use PNG, JPEG, BMP ou TIFF.",
        )

    try:
        result = model.enhance(image)
    except Exception:
        logger.exception("Falha ao processar %s", file.filename)
        raise HTTPException(
            status_code=500,
            detail="Erro interno ao processar a imagem. Tente novamente.",
        ) from None

    buffer = io.BytesIO()
    result.save(buffer, format="PNG")
    return Response(content=buffer.getvalue(), media_type="image/png")


# Site estático. Montado por último para não sobrepor as rotas /api.
app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
