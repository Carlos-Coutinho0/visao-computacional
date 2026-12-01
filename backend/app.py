"""Servidor web: serve o site e expõe a API de melhoria de imagens.

Executar (na raiz do projeto):
    uvicorn backend.app:app --reload
"""

import io
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from PIL import Image, UnidentifiedImageError

from backend import model

FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"

MAX_UPLOAD_BYTES = 20 * 1024 * 1024  # 20 MB
ALLOWED_TYPES = {"image/png", "image/jpeg", "image/bmp", "image/tiff"}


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
    if file.content_type not in ALLOWED_TYPES:
        raise HTTPException(
            status_code=415,
            detail=f"Tipo de arquivo não suportado: {file.content_type}. "
            "Use PNG, JPEG, BMP ou TIFF.",
        )

    data = await file.read()
    if len(data) == 0:
        raise HTTPException(status_code=400, detail="Arquivo vazio.")
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Arquivo maior que 20 MB.")

    try:
        image = Image.open(io.BytesIO(data))
        image.load()
    except (UnidentifiedImageError, OSError):
        raise HTTPException(status_code=400, detail="Não foi possível ler a imagem.")

    try:
        result = model.enhance(image)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao processar a imagem: {exc}")

    buffer = io.BytesIO()
    result.save(buffer, format="PNG")
    return Response(content=buffer.getvalue(), media_type="image/png")


# Site estático. Montado por último para não sobrepor as rotas /api.
app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
