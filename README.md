# Realce de Imagens de Ressonância Magnética

Aplicação web para melhorar imagens de ressonância magnética com uma rede neural.
O usuário envia uma imagem pelo navegador, o servidor a processa com a rede e o site
mostra a **original e a melhorada lado a lado**, com opção de **download** do resultado.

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
- Processamento pela rede e comparação lado a lado ou com slider
- Métricas PSNR e SSIM quando uma imagem de referência é enviada
- Download da imagem melhorada em PNG (`<nome>_melhorada.png`)
- Layout responsivo (celular e desktop), tema claro/escuro automático
- Indicador de status do servidor
