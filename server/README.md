# LOCY API server

ASP.NET Core (.NET 10) backend for LOCY. It keeps the cloud and OCR provider keys on the server so the client never ships them.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/healthz` | Liveness probe, returns `{"ok":true}` |
| GET | `/v1/models` | Proxies `GET {LOCY_CLOUD_BASE_URL}/models` with the server cloud key |
| POST | `/v1/chat/completions` | Proxies the request body verbatim to `{base}/chat/completions`, streams SSE responses incrementally |
| POST | `/v1/ocr` | Forwards `{model?, file_base64, format?, filename?}` to `https://api.ocrrouter.ai/v1/ocr` and returns `{"text": ...}` |

CORS allows all origins with `Content-Type, Authorization` headers and `GET, POST, OPTIONS` methods. No client authentication is required.

## Environment

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `LOCY_CLOUD_KEY` or `VITE_LOCY_CLOUD_KEY` | yes | none | Bearer key for the cloud provider. Missing key makes cloud routes return 503. |
| `LOCY_OCR_KEY` or `VITE_LOCY_OCR_KEY` | yes | none | Bearer key for OCR Router. Missing key makes `/v1/ocr` return 503. |
| `LOCY_CLOUD_BASE_URL` | no | `https://backend.sovereigneg.com/v1` | Upstream OpenAI-compatible base URL. |
| `ASPNETCORE_URLS` | no | `http://+:8080` (container) | Listening address. |

Keys are read from the process environment only. Never commit them.

## Run locally

```powershell
cd server
$env:LOCY_CLOUD_KEY = "<cloud key>"
$env:LOCY_OCR_KEY = "<ocr key>"
dotnet run
```

Then open `http://localhost:5000/healthz` (or whichever port ASP.NET Core reports).

## Build

```powershell
cd server
dotnet build -c Release
```

## Deploy to Fly.io

The app is `locy-api-ammar` and the public URL is `https://locy-api-ammar.fly.dev`.

```powershell
cd server
flyctl apps create locy-api-ammar
flyctl secrets set LOCY_CLOUD_KEY="<cloud key>" LOCY_OCR_KEY="<ocr key>"
flyctl secrets set LOCY_CLOUD_BASE_URL="https://backend.sovereigneg.com/v1"
flyctl deploy --remote-only
```

`fly.toml` uses internal port 8080, forces HTTPS, and stops machines when idle (`min_machines_running = 0`). Check the deployment with:

```powershell
curl https://locy-api-ammar.fly.dev/healthz
```
