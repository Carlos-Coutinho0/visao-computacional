"""Inferência comparativa de restauração e detecção em cortes 2D de RM."""
from pathlib import Path
import json
import math

import numpy as np
from PIL import Image, ImageOps
import torch
from torch import nn
from torch.nn import functional as F


def gray_on_square(image, size):
    """Redimensiona com proporção preservada e devolve a área útil."""
    gray = ImageOps.contain(image.convert("L"), (size, size), Image.Resampling.BILINEAR)
    left = (size - gray.width) // 2
    top = (size - gray.height) // 2
    square = Image.new("L", (size, size))
    square.paste(gray, (left, top))
    tensor = torch.from_numpy(np.asarray(square, dtype=np.float32) / 127.5 - 1).unsqueeze(0)
    return tensor, (left, top, left + gray.width, top + gray.height)


def conv_block(in_channels, out_channels, stride=1):
    return nn.Sequential(
        nn.Conv2d(in_channels, out_channels, 3, stride=stride, padding=1),
        nn.GroupNorm(4, out_channels),
        nn.SiLU(),
        nn.Conv2d(out_channels, out_channels, 3, padding=1),
        nn.GroupNorm(4, out_channels),
        nn.SiLU(),
    )


class TinyConditionalUNet(nn.Module):
    def __init__(self, base=24):
        super().__init__()
        self.time = nn.Sequential(nn.Linear(32, 4 * base), nn.SiLU(), nn.Linear(4 * base, 4 * base))
        self.enc1 = conv_block(2, base)
        self.enc2 = conv_block(base, 2 * base, stride=2)
        self.mid = conv_block(2 * base, 4 * base, stride=2)
        self.dec2 = conv_block(6 * base, 2 * base)
        self.dec1 = conv_block(3 * base, base)
        self.out = nn.Conv2d(base, 1, 1)

    def forward(self, x_t, condition, timesteps):
        frequencies = torch.exp(
            torch.arange(16, device=x_t.device) * (-math.log(10_000) / 15)
        )
        angles = timesteps.float()[:, None] * frequencies
        time = self.time(torch.cat((angles.sin(), angles.cos()), dim=1))
        skip1 = self.enc1(torch.cat((x_t, condition), dim=1))
        skip2 = self.enc2(skip1)
        center = self.mid(skip2) + time[:, :, None, None]
        up2 = F.interpolate(center, size=skip2.shape[-2:], mode="nearest")
        up2 = self.dec2(torch.cat((up2, skip2), dim=1))
        up1 = F.interpolate(up2, size=skip1.shape[-2:], mode="nearest")
        return self.out(self.dec1(torch.cat((up1, skip1), dim=1)))


def diffusion_schedule(steps, device):
    return torch.cumprod(1 - torch.linspace(0.0001, 0.10, steps, device=device), dim=0)


@torch.inference_mode()
def restore(image, model, config, device, *, steps=16, strength=0.60, seed=42):
    """Aplica DDIM condicional e devolve a imagem na geometria original."""
    start = config["restore_start"]
    if steps < 2 or steps > start + 1:
        raise ValueError(f"Use entre 2 e {start + 1} passos DDIM.")
    if not 0 <= strength <= 1:
        raise ValueError("strength deve estar entre 0 e 1.")
    if strength == 0:
        return image.copy()

    condition, box = gray_on_square(image, config["size"])
    condition = condition.unsqueeze(0).to(device)
    alpha = diffusion_schedule(config["timesteps"], device)
    schedule = np.linspace(start, 0, steps, dtype=int).tolist()
    generator = torch.Generator(device=device).manual_seed(seed)
    initial_noise = torch.randn(condition.shape, generator=generator, device=device)
    x_t = alpha[start].sqrt() * condition + (1 - alpha[start]).sqrt() * initial_noise

    for index, step in enumerate(schedule):
        t = torch.full((1,), step, device=device, dtype=torch.long)
        noise = model(x_t, condition, t)
        a = alpha[step]
        clean = ((x_t - (1 - a).sqrt() * noise) / a.sqrt()).clamp(-1, 1)
        if index + 1 < len(schedule):
            next_a = alpha[schedule[index + 1]]
            consistent_noise = (x_t - a.sqrt() * clean) / (1 - a).sqrt()
            x_t = next_a.sqrt() * clean + (1 - next_a).sqrt() * consistent_noise

    h, w = image.height, image.width
    x0, y0, x1, y1 = box
    # Restaura o resíduo, mantendo o detalhe espacial da entrada em alta resolução.
    delta = (clean - condition)[:, :, y0:y1, x0:x1] * (strength * 127.5)
    delta = F.interpolate(delta, size=(h, w), mode="bilinear", align_corners=False)
    original = np.asarray(image.convert("RGB"), dtype=np.float32)
    restored = np.rint(original + delta[0, 0].cpu().numpy()[..., None]).clip(0, 255)
    return Image.fromarray(restored.astype(np.uint8))



def _gray_float(image):
    """Converte um corte 2D para intensidades em [0, 1], sem redimensionar."""
    gray = ImageOps.exif_transpose(image).convert("L")
    return np.asarray(gray, dtype=np.float32) / 255.0


def _gray_result(array):
    """Converte uma matriz [0, 1] para RGB no tamanho espacial original."""
    pixels = np.rint(np.clip(array, 0.0, 1.0) * 255).astype(np.uint8)
    return Image.fromarray(pixels, mode="L").convert("RGB")


def restore_nlm(image, *, h=0.05, patch_size=5, patch_distance=6):
    """Redução conservadora de ruído NLM em um corte 2D exportado."""
    from skimage.restoration import denoise_nl_means

    if h < 0:
        raise ValueError("h deve ser maior ou igual a zero.")
    gray = _gray_float(image)
    clean = denoise_nl_means(
        gray, h=h, patch_size=patch_size, patch_distance=patch_distance,
        fast_mode=True, channel_axis=None,
    )
    return _gray_result(clean)


def restore_bm3d(image, *, sigma_psd=0.04):
    """BM3D para ruído Gaussiano aproximado; sigma_psd está na escala [0, 1]."""
    from bm3d import bm3d

    if sigma_psd < 0:
        raise ValueError("sigma_psd deve ser maior ou igual a zero.")
    gray = _gray_float(image)
    clean = bm3d(gray, sigma_psd=sigma_psd)
    return _gray_result(clean)


def roi_crop(image, box, margin=0.15):
    x1, y1, x2, y2 = box
    mx, my = (x2 - x1) * margin, (y2 - y1) * margin
    return image.crop((
        max(0, math.floor(x1 - mx)), max(0, math.floor(y1 - my)),
        min(image.width, math.ceil(x2 + mx)), min(image.height, math.ceil(y2 + my)),
    ))


def pad_roi(image):
    return ImageOps.expand(
        image,
        (
            (max(image.size) - image.width) // 2,
            (max(image.size) - image.height) // 2,
            (max(image.size) - image.width + 1) // 2,
            (max(image.size) - image.height + 1) // 2,
        ),
    )


def roi_transform(training=False):
    from torchvision import transforms

    augment = [transforms.RandomHorizontalFlip(), transforms.RandomRotation(15)] if training else []
    return transforms.Compose([
        transforms.Resize((224, 224)),
        *augment,
        transforms.ToTensor(),
        transforms.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225]),
    ])


def build_classifier(class_count, pretrained=False):
    from torchvision.models import EfficientNet_B0_Weights, efficientnet_b0

    weights = EfficientNet_B0_Weights.IMAGENET1K_V1 if pretrained else None
    model = efficientnet_b0(weights=weights)
    model.classifier[1] = nn.Linear(model.classifier[1].in_features, class_count)
    return model


class MRIPipeline:
    @classmethod
    def from_folder(cls, folder, device=None):
        from ultralytics import YOLO

        folder = Path(folder)
        device = torch.device(device or ("cuda:0" if torch.cuda.is_available() else "cpu"))
        state = torch.load(folder / "diffusion.pt", map_location="cpu", weights_only=True)
        denoiser = TinyConditionalUNet(base=state["config"]["base"]).to(device)
        denoiser.load_state_dict(state["model"])
        yolo = YOLO(str(folder / "best.pt"))
        with (folder / "cnn_classes.json").open(encoding="utf-8") as file:
            class_names = json.load(file)
        cnn = build_classifier(len(class_names)).to(device)
        cnn.load_state_dict(torch.load(folder / "best_cnn_tumor.pth", map_location="cpu", weights_only=True))
        return cls(denoiser, state["config"], yolo, cnn, class_names, device)

    def __init__(self, denoiser, config, yolo, cnn, class_names, device):
        self.denoiser = denoiser.eval()
        self.config = config
        self.yolo = yolo
        self.cnn = cnn.eval()
        self.class_names = class_names
        self.device = device
        self.transform = roi_transform()

    @torch.inference_mode()
    def detect(self, image, *, conf=0.40):
        result = self.yolo.predict(source=image, conf=conf, imgsz=640, device=str(self.device), verbose=False)[0]
        if result.boxes is None:
            return []
        coordinates = result.boxes.xyxy.cpu().tolist()
        scores = result.boxes.conf.cpu().tolist()
        class_ids = result.boxes.cls.cpu().tolist()
        detections = []
        crops = []
        for box, score, class_id in zip(coordinates, scores, class_ids):
            x1, y1, x2, y2 = box
            box = [max(0.0, x1), max(0.0, y1), min(float(image.width), x2), min(float(image.height), y2)]
            if box[2] <= box[0] or box[3] <= box[1]:
                continue
            crops.append(self.transform(pad_roi(roi_crop(image, box))))
            detections.append({
                "xyxy": box, "yolo_class": result.names[int(class_id)], "yolo_score": score,
            })
        if crops:
            values, indices = self.cnn(torch.stack(crops).to(self.device)).softmax(1).max(1)
            for detection, score, class_id in zip(detections, values.cpu().tolist(), indices.cpu().tolist()):
                detection.update(class_name=self.class_names[class_id], cnn_score=score)
        return detections

    def compare(self, image, *, conf=0.40, steps=16, strength=0.60, seed=42,
                nlm_h=0.05, bm3d_sigma=0.04):
        """Aplica os filtros e roda o mesmo detector em cada imagem."""
        original = ImageOps.exif_transpose(image).convert("RGB")
        candidates = {
            "original": original,
            "nlm": restore_nlm(original, h=nlm_h),
            "bm3d": restore_bm3d(original, sigma_psd=bm3d_sigma),
            "diffusion": restore(
                original, self.denoiser, self.config, self.device,
                steps=steps, strength=strength, seed=seed,
            ),
        }
        return {
            name: {"image": candidate, "detections": self.detect(candidate, conf=conf)}
            for name, candidate in candidates.items()
        }
