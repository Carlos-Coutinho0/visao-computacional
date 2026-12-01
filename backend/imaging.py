"""Leitura de imagens (incluindo DICOM) e cálculo de métricas de qualidade."""

import base64
import io

import numpy as np
import pydicom
from PIL import Image, UnidentifiedImageError
from pydicom.errors import InvalidDicomError
from pydicom.pixels import apply_modality_lut, apply_voi_lut
from skimage.metrics import peak_signal_noise_ratio, structural_similarity

# Formatos aceitos, conforme detectados pelo conteúdo do arquivo
# (mais confiável que o content-type enviado pelo navegador).
ALLOWED_FORMATS = {"PNG", "JPEG", "BMP", "TIFF", "DICOM"}


class ImageReadError(ValueError):
    """Arquivo ilegível ou corrompido."""


class UnsupportedFormatError(ValueError):
    """Arquivo legível, mas em formato não suportado."""


def _is_dicom(data: bytes, filename: str | None) -> bool:
    # Arquivos DICOM padrão têm o marcador "DICM" no byte 128.
    if len(data) > 132 and data[128:132] == b"DICM":
        return True
    return bool(filename) and filename.lower().endswith((".dcm", ".dicom"))


def _dicom_to_image(data: bytes) -> Image.Image:
    try:
        ds = pydicom.dcmread(io.BytesIO(data), force=True)
        pixels = ds.pixel_array
    except (InvalidDicomError, AttributeError, KeyError, ValueError, OSError) as exc:
        raise ImageReadError("Não foi possível ler o arquivo DICOM.") from exc
    except RuntimeError as exc:
        # Ex.: DICOM comprimido sem o decodificador instalado.
        raise ImageReadError(
            "DICOM comprimido em formato não suportado pelo servidor."
        ) from exc

    is_color = getattr(ds, "SamplesPerPixel", 1) == 3

    # Exames com várias fatias: usa a fatia central.
    if pixels.ndim == (4 if is_color else 3):
        pixels = pixels[pixels.shape[0] // 2]

    if is_color:
        return Image.fromarray(pixels.astype(np.uint8))

    # Converte para unidades físicas e aplica a janela de visualização do exame.
    arr = apply_modality_lut(pixels, ds)
    if "WindowCenter" in ds and "WindowWidth" in ds:
        arr = apply_voi_lut(arr, ds)
    arr = arr.astype(np.float64)

    lo, hi = float(arr.min()), float(arr.max())
    arr = (arr - lo) / (hi - lo) * 255 if hi > lo else np.zeros_like(arr)

    if getattr(ds, "PhotometricInterpretation", "") == "MONOCHROME1":
        arr = 255 - arr  # nesse padrão, valores altos são escuros

    return Image.fromarray(arr.round().astype(np.uint8))


def load_image(data: bytes, filename: str | None = None) -> Image.Image:
    """Abre os bytes enviados como imagem PIL (PNG, JPEG, BMP, TIFF ou DICOM)."""
    if _is_dicom(data, filename):
        return _dicom_to_image(data)

    try:
        image = Image.open(io.BytesIO(data))
        image.load()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise ImageReadError(
            "Não foi possível ler a imagem. Verifique se o arquivo não está corrompido."
        ) from exc

    if image.format not in ALLOWED_FORMATS:
        raise UnsupportedFormatError(
            f"Formato não suportado ({image.format}). Use PNG, JPEG, BMP, TIFF ou DICOM."
        )
    return image


def to_display(image: Image.Image) -> Image.Image:
    """Converte para um modo que o PNG e o navegador exibem corretamente."""
    if image.mode in ("L", "RGB", "RGBA"):
        return image
    if image.mode in ("I;16", "I;16B", "I;16L", "I", "F"):
        # TIFF de 16 bits / float: normaliza para 8 bits.
        arr = np.asarray(image, dtype=np.float64)
        lo, hi = float(arr.min()), float(arr.max())
        arr = (arr - lo) / (hi - lo) * 255 if hi > lo else np.zeros_like(arr)
        return Image.fromarray(arr.round().astype(np.uint8))
    return image.convert("RGB")


def to_png_bytes(image: Image.Image) -> bytes:
    buffer = io.BytesIO()
    to_display(image).save(buffer, format="PNG")
    return buffer.getvalue()


def to_data_url(image: Image.Image) -> str:
    """PNG embutido em texto, para enviar várias imagens numa única resposta JSON."""
    return "data:image/png;base64," + base64.b64encode(to_png_bytes(image)).decode("ascii")


def _gray_array(image: Image.Image, size: tuple[int, int] | None = None) -> np.ndarray:
    gray = to_display(image).convert("L")
    if size and gray.size != size:
        gray = gray.resize(size, Image.Resampling.BICUBIC)
    return np.asarray(gray, dtype=np.float64)


def compute_metrics(images: dict[str, Image.Image], reference: Image.Image) -> dict:
    """PSNR e SSIM de cada imagem em relação à referência.

    As imagens são comparadas em tons de cinza (0–255). Se o tamanho for
    diferente do da referência, são redimensionadas para ele.
    """
    ref = _gray_array(reference)
    size = (ref.shape[1], ref.shape[0])
    resized = any(image.size != size for image in images.values())

    if min(ref.shape) < 7:
        raise ImageReadError("A imagem de referência é pequena demais (mínimo 7×7 px).")

    def score(image: Image.Image) -> dict:
        arr = _gray_array(image, size)
        # Imagens idênticas têm PSNR infinito, que não existe em JSON: usa null.
        identical = np.array_equal(ref, arr)
        psnr = None if identical else round(float(peak_signal_noise_ratio(ref, arr, data_range=255)), 2)
        return {
            "psnr": psnr,
            "ssim": round(float(structural_similarity(ref, arr, data_range=255)), 4),
        }

    return {
        "values": {key: score(image) for key, image in images.items()},
        "resized": resized,
    }
