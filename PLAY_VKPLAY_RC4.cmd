@echo off
chcp 65001 >nul
setlocal
title GREY ZONE 2026 — VK Play RC4.6 Local Playtest Server (dist/)

set "ROOT=%~dp0"
set "DIST=%ROOT%dist"
set "NODE_EXE=C:\Project\radar\bin\node.exe"
if not exist "%NODE_EXE%" set "NODE_EXE=node"

if not exist "%DIST%\index.html" (
  echo [ERROR] dist\index.html not found in "%DIST%"
  pause
  exit /b 1
)

echo ====================================================================
echo   СЕРАЯ ЗОНА 2026 (GREY ZONE 2026) — VK Play RC4.6 Playtest Server
echo   Serving: %DIST%
echo   URL:     http://127.0.0.1:8766/
echo   Close this window or press Ctrl+C to stop the server.
echo ====================================================================

start "" "http://127.0.0.1:8766/"

"%NODE_EXE%" -e "const http=require('node:http'),fs=require('node:fs'),path=require('node:path');const DIST=path.resolve(process.argv[1]);const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.mp3':'audio/mpeg','.png':'image/png','.svg':'image/svg+xml','.glb':'model/gltf-binary','.wasm':'application/wasm'};http.createServer((req,res)=>{const u=decodeURIComponent((req.url||'/').split('?')[0]);const rel=u==='/'?'index.html':u.replace(/^\/+/,'');const full=path.resolve(DIST,rel);if(!full.startsWith(DIST)||!fs.existsSync(full)||fs.statSync(full).isDirectory()){res.writeHead(404,{'Cache-Control':'no-store'});return res.end('Not Found');}res.writeHead(200,{'Content-Type':MIME[path.extname(full).toLowerCase()]||'application/octet-stream','Cache-Control':'no-store, no-cache, must-revalidate'});fs.createReadStream(full).pipe(res);}).listen(8766,'127.0.0.1',()=>console.log('[RC4.6] Listening on http://127.0.0.1:8766/'));" "%DIST%"
endlocal
