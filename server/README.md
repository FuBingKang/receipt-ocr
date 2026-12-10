# Utiny 本机 OCR 服务（可选，PP-OCRv6 medium）

**默认不需要它**：前端 `VITE_OCR_PROVIDER` 缺省为 `local`，图片只在浏览器里用
PP-OCRv5 Worker 识别。本服务只在用户主动切到「服务端 medium」时使用。

## 隐私边界

- 服务只监听 `127.0.0.1`，**不要改成 `0.0.0.0`**。
- 图片从浏览器经本机回环 HTTP 发到本进程，识别完即丢弃，不落盘、不出本机、
  不调用任何云端 OCR / LLM。
- 服务端只输出 `OcrLine[]`（文本 + 置信度 + 原图像素坐标四点框），
  商户 / 金额 / 日期等语义抽取仍由浏览器里的 `src/extract/v2` 完成。

## 安装与启动

推荐 Python 3.10 / 3.11（PaddleOCR 3.7 官方支持 3.8~3.12；本机若是 3.13，
`paddlepaddle` 可能没有对应 wheel）。用 `uv` 建独立解释器最省事：

```bash
uv python install 3.11
uv venv .venv-ocr --python 3.11
uv pip install --python .venv-ocr/Scripts/python.exe -r server/requirements.txt
```

若当前 Python 已是 3.10~3.12，也可以直接用 pip：

```bash
python -m pip install -r server/requirements.txt
python -m uvicorn app:app --app-dir server --host 127.0.0.1 --port 8000
```

Windows PowerShell 下 `.venv-ocr` 的激活与启动：

```powershell
.\.venv-ocr\Scripts\Activate.ps1
python -m uvicorn app:app --app-dir server --host 127.0.0.1 --port 8000
```

服务启动很快：模型**懒加载**，首次 `/ocr` 才加载。PaddleOCR 会自动从官方源
下载 PP-OCRv6_medium_det / rec 的预转换 ONNX 模型到
`~/.paddlex/official_models/`，约 130MB，需要能访问一次模型下载源；之后离线可用。
**不要手动 `paddle2onnx`**：PaddleOCR 3.x 已切 PIR，手转会报
`ConvertPirAttribute2RuntimeAttribute`。

## 验证

健康检查（不会触发模型加载）：

```bash
curl http://127.0.0.1:8000/health
# Windows PowerShell 里 curl 是 Invoke-WebRequest 别名，请用 curl.exe
```

返回示例：

```json
{
  "loaded": false,
  "ready": false,
  "engine": "server-medium",
  "model": "PP-OCRv6_medium",
  "backend": "onnxruntime",
  "error": null,
  "config": {
    "rec_input_height": 48,
    "det_resize_multiple": 64,
    "ctc_blank_index": 0,
    "ort_graph_optimization_level": "ORT_ENABLE_BASIC"
  }
}
```

识别一张小票：

```bash
curl -F "file=@receipt.jpg" http://127.0.0.1:8000/ocr
```

返回形状（与 `src/ocr/client.ts` 的 `OcrLine` 完全一致）：

```json
{
  "lines": [
    { "text": "示例商户", "confidence": 0.98, "box": [[12, 8], [210, 8], [210, 36], [12, 36]] }
  ],
  "engine": "server-medium",
  "elapsed_ms": 1234.5
}
```

## 前端接线

在前端项目根目录复制 `.env.example` 为 `.env.local`，按需改：

```
VITE_OCR_PROVIDER=remote
VITE_OCR_ENDPOINT=http://127.0.0.1:8000
```

也可以在页面顶部「识别引擎」里直接切换，控件会明示隐私提示。Vite dev server
(5173/5174) 已在服务端的 CORS 白名单内；换端口可设 `OCR_ALLOWED_ORIGINS`。

## 实现踩坑备忘

| 坑 | 原因 | 处理 |
| --- | --- | --- |
| rec 输入高度必须是 48px | medium rec 训练配置固定 48，改 32 会整行乱码 | 用官方模型名，服务端不二次 resize |
| det resize 边长对齐 64 倍数 | 不对齐会让框坐标回算偏移 | PaddleOCR 按模型配置内部处理 |
| 字典取自 rec 的 `inference.yml` 的 `character_dict` | 网上随便找的 dict 会导致整体错字 | 官方模型自带，禁止外部替换 |
| CTC blank index = 0 | 不是字典末尾 | 官方解码器已处理，勿写自定义后处理 |
| ORT 默认开 NCHWC 会崩 `nchwc_ops.cc:221` | PP-OCRv6 部分算子无 NCHWc 内核 | `app.py` 在 import paddleocr 前把 ORT 图优化级别设为 `ORT_ENABLE_BASIC` |
| 手动 paddle2onnx 报 `ConvertPirAttribute2RuntimeAttribute` | 3.x PIR 与旧转换链不兼容 | 只用官方预转换 ONNX |
