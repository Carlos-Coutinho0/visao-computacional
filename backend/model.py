"""Camada de inferência.

Por enquanto usa uma função PROVISÓRIA (filtro de nitidez + contraste) para
permitir testar o fluxo completo do site. Na etapa de integração, basta trocar
o corpo de `load_model` e `enhance` pela rede treinada, mantendo a mesma
assinatura: recebe uma imagem PIL e devolve uma imagem PIL.
"""

from PIL import Image, ImageFilter, ImageOps

from backend.imaging import to_display

_model = None


def load_model() -> None:
    """Carrega o modelo uma única vez, na inicialização do servidor."""
    global _model
    # TODO (etapa 8): carregar os pesos da rede a partir de backend/weights/
    _model = "placeholder"


def is_loaded() -> bool:
    return _model is not None


def enhance(image: Image.Image) -> Image.Image:
    """Recebe a imagem original e devolve a imagem melhorada."""
    if _model is None:
        raise RuntimeError("Modelo não carregado.")

    # --- PROVISÓRIO: substituir pela inferência da rede na etapa 8 ---
    gray = ImageOps.grayscale(to_display(image))
    contrasted = ImageOps.autocontrast(gray, cutoff=1)
    return contrasted.filter(ImageFilter.UnsharpMask(radius=2, percent=150, threshold=3))
