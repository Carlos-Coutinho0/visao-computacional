---
title: Visão RM
emoji: 🧠
colorFrom: indigo
colorTo: purple
sdk: docker
app_port: 7860
pinned: false
short_description: Restauração e detecção de tumores em RM
---

# Visão RM: Restauração e Detecção em Ressonância Magnética

> O bloco acima, entre `---`, é a configuração do Hugging Face Spaces. No GitHub ele aparece como uma tabela.

Aplicação web que compara métodos de restauração de imagens de ressonância magnética
e o efeito de cada um na detecção de tumores. O usuário envia um corte 2D pelo navegador e
o servidor gera três versões restauradas: **NLM** e **BM3D** (filtros clássicos) e
**difusão** (rede treinada). Na original e em cada versão, o mesmo **YOLO** localiza o tumor
e uma **EfficientNet** classifica cada região (glioma, meningioma, hipófise ou sem tumor).
O site mostra as quatro imagens com as caixas desenhadas, para comparar os resultados.

> Projeto acadêmico de Visão Computacional. Os resultados não substituem a avaliação
> de um profissional de saúde.

## Autores

- Augusto Soares Brandão Galvão de Carvalho
- Carlos Eduardo Lima Coutinho
- Evelly Victory Vieira Pinto
- Francisco Loenel Ferreira dos Santos

## Funcionalidades

- Upload pelo seletor de arquivos ou arrastando a imagem para a página
- Validação de formato (PNG, JPEG, BMP, TIFF, DICOM) e tamanho (até 20 MB)
- Suporte a DICOM (`.dcm`), com a janela de visualização do exame e a fatia central em exames com várias fatias
- Prévia da imagem com nome, tamanho e dimensões
- Restauração com NLM, BM3D e difusão, exibidas em grade com a original
- Detecção e classificação em cada versão, com caixas que podem ser ocultadas
- Resumo que destaca quando uma restauração muda as classes encontradas na original
- Ampliação de qualquer versão em tela cheia, com as caixas
- Botão "Testar com imagem de exemplo" (`frontend/exemplos/exemplo_rm.jpg`, corte extraído da figura de resultados do notebook)
- Seção "Como funciona" explicando o pipeline
- Slider para comparar a original com qualquer uma das restaurações
- Métricas PSNR e SSIM de cada versão quando uma imagem de referência é enviada
- Download de cada versão em PNG (`<nome>_<método>.png`)
- Layout responsivo (celular e desktop), tema claro/escuro automático
- Indicador de status do servidor (e se ele está usando CPU ou GPU)

## Como executar

Requer Python 3.10 ou mais novo.

```bash
python -m venv .venv
.venv\Scripts\activate          # Windows (no Linux/macOS: source .venv/bin/activate)

# PyTorch só para CPU (para GPU NVIDIA, use o comando de https://pytorch.org)
pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
pip install -r requirements.txt

uvicorn backend.app:app --reload
```

Depois abra <http://127.0.0.1:8000> no navegador.

Também dá para rodar com Docker, igual ao ambiente publicado:

```bash
docker build -t visao-rm .
docker run --rm -p 7860:7860 visao-rm      # http://localhost:7860
```

## Publicação no Hugging Face Spaces

O site roda num Space com SDK Docker (CPU gratuita), usando o `Dockerfile` da raiz.

1. Em <https://huggingface.co/new-space>, crie um Space com **SDK: Docker**, template **Blank**
   e hardware **CPU basic** (gratuito).
2. Gere um token com permissão de escrita em <https://huggingface.co/settings/tokens>.
3. Na raiz do projeto, com o ambiente virtual ativo:

   ```bash
   pip install -U huggingface_hub
   hf auth login                     # cole o token quando pedir
   hf upload <usuario>/<nome-do-space> . . --repo-type space \
     --exclude ".venv/*" ".git/*" "notebooks/*" "*/__pycache__/*"
   ```

4. Acompanhe o build na aba **Logs** do Space. O primeiro leva alguns minutos (instala o PyTorch).
   Depois o site fica em `https://<usuario>-<nome-do-space>.hf.space`.

Para atualizar, repita o `hf upload`. Ele envia só os arquivos que mudaram.

Use `hf upload`, não `git push`, para o Space: o Hugging Face recusa arquivos acima de 10 MB fora
do Git LFS, e `best_cnn_tumor.pth` (16 MB) já está no histórico do git como arquivo comum.

No plano gratuito o Space hiberna depois de um tempo sem acesso. A primeira visita depois disso leva
um ou dois minutos para carregar, então abra o site antes de uma apresentação. Não envie exames reais
de pacientes: as imagens passam pelo servidor do Hugging Face.

## Estrutura

```
backend/
  app.py            API (FastAPI) e servidor do site
  model.py          integração com o pipeline: carrega os pesos e processa as imagens
  mri_pipeline.py   arquitetura da difusão, filtros e detector (gerado pelo notebook)
  imaging.py        leitura de PNG/JPEG/BMP/TIFF/DICOM e métricas PSNR/SSIM
  weights/          pesos treinados (diffusion.pt, best.pt, best_cnn_tumor.pth)
frontend/           site (HTML, CSS e JavaScript, sem build)
notebooks/          notebook de treino (Kaggle, dataset augustootruman/tumordatasett)
```

## Modelos

| Etapa | Modelo | Arquivo |
|---|---|---|
| Restauração | Difusão condicional (U-Net pequena, DDIM com 16 passos, 128 × 128) | `diffusion.pt` |
| Restauração | NLM (scikit-image) e BM3D | — |
| Localização | YOLOv8n | `best.pt` |
| Classificação | EfficientNet-B0 sobre a região detectada | `best_cnn_tumor.pth` |

Todas as versões mantêm as dimensões da imagem enviada. Imagens com lado maior que
1024 px são reduzidas antes do processamento para que o NLM e o BM3D não fiquem lentos demais na CPU.

## Limitações

- A difusão foi treinada com ruído Gaussiano sintético. Ela pode produzir detalhes plausíveis
  que não estavam na entrada, e o resultado depende de quanto essa degradação se parece com
  a das imagens reais.
- NLM e BM3D trabalham sobre a imagem exportada (PNG/JPG) e não corrigem o ruído Rician
  típico da RM. O BM3D supõe ruído Gaussiano.
- Escores do detector e aparência visual, sozinhos, não provam preservação anatômica nem
  melhora diagnóstica.
- A implementação Python do BM3D tem licença para uso **não comercial**.
