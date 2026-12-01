# Imagem para o Hugging Face Spaces (SDK Docker). Também roda localmente:
#   docker build -t visao-rm .
#   docker run --rm -p 7860:7860 visao-rm
# e abra http://localhost:7860

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# Bibliotecas de sistema usadas pelo OpenCV (dependência do ultralytics),
# pelo PyTorch (OpenMP) e pelo BM3D (OpenBLAS).
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libgomp1 libopenblas0 \
    && rm -rf /var/lib/apt/lists/*

# O Spaces executa o contêiner com o usuário de UID 1000.
RUN useradd -m -u 1000 user
USER user
ENV HOME=/home/user \
    PATH=/home/user/.local/bin:$PATH \
    YOLO_CONFIG_DIR=/tmp/Ultralytics \
    MPLCONFIGDIR=/tmp/matplotlib
WORKDIR /home/user/app

# Dependências primeiro, para aproveitar o cache do Docker entre builds.
# PyTorch só para CPU: bem menor que a versão com CUDA (o Spaces gratuito não tem GPU).
COPY --chown=user requirements.txt .
RUN pip install --user torch torchvision --index-url https://download.pytorch.org/whl/cpu \
    && pip install --user -r requirements.txt

COPY --chown=user backend backend
COPY --chown=user frontend frontend

EXPOSE 7860
CMD ["uvicorn", "backend.app:app", "--host", "0.0.0.0", "--port", "7860"]
