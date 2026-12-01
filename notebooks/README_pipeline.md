# Backend de inferência

Instale PyTorch e torchvision compatíveis com seu ambiente, junto com ultralytics,
scikit-image, bm3d, Pillow e numpy. As versões usadas no treino estão em versoes.json.

```python
from PIL import Image
from mri_pipeline import MRIPipeline

# Faça isto uma vez na inicialização do servidor.
pipeline = MRIPipeline.from_folder("weights")

# Faça isto a cada upload.
with Image.open(arquivo_enviado) as image:
    result = pipeline.compare(image)

# result possui as chaves "original", "nlm", "bm3d" e "diffusion"; cada item contém:
# image: imagem PIL RGB, pronta para codificar em PNG
# detections: lista de objetos serializáveis em JSON
# Cada caixa está em pixels xyxy nas dimensões da imagem correspondente.
```

Na interface, desenhe as caixas sobre as imagens a partir das coordenadas retornadas.
NLM padrão e BM3D são referências para arquivos exportados, não métodos com correção Rician ou acesso aos dados k-space. A implementação Python do BM3D tem licença não comercial; confira os termos antes de outros usos.
Use o protótipo em demonstração acadêmica; não interprete a saída como diagnóstico.
