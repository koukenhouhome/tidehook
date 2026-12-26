# LINE 入口预览

从仓库工作树根目录运行。此入口仅显示构建状态，不登录、不访问好友信息，也不连接房间服务。开发渠道实测需等控制台配置完成。

## 构建隔离

显式指定 TIDEHOOK_TARGET 为 development、review 或 production。每个目标只读取对应前缀 TIDEHOOK_DEVELOPMENT_、TIDEHOOK_REVIEW_ 或 TIDEHOOK_PRODUCTION_ 下的 BUILD 和 LIFF_ID。两者都会进入客户端，禁止填写任何秘密。切换目标后重新构建。以下为本地模拟值。

```powershell
$env:TIDEHOOK_TARGET = 'development'
$env:TIDEHOOK_DEVELOPMENT_BUILD = 'trial-01'
$env:TIDEHOOK_DEVELOPMENT_LIFF_ID = '1234-test'
npm run build:line
```

## 本机 HTTPS

在上述终端指定本机证书和私钥的绝对路径，证书需覆盖 127.0.0.1。可用已安装的 OpenSSL 在忽略目录生成仅用于测试的证书。无需修改系统信任库。已有密钥时使用单独的文件名，避免覆盖。

```powershell
$env:TIDEHOOK_PREVIEW_CERT = Join-Path (Get-Location) '.work/drafts/local.crt'
$env:TIDEHOOK_PREVIEW_KEY = Join-Path (Get-Location) '.work/drafts/local.key'
if ((Test-Path $env:TIDEHOOK_PREVIEW_CERT) -or (Test-Path $env:TIDEHOOK_PREVIEW_KEY)) { throw 'Choose new file names' }
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=127.0.0.1' -addext 'subjectAltName=IP:127.0.0.1' -keyout $env:TIDEHOOK_PREVIEW_KEY -out $env:TIDEHOOK_PREVIEW_CERT
npm run preview:line
```

用信任该证书的测试客户端访问 https://127.0.0.1:4173/ 和 /room/ABC234，应返回同一入口。浏览器未信任临时证书时不要绕过警告。按 Ctrl+C 退出。

## 开发渠道接入条件

获得部署授权后，仅将 apps/line/dist/development/ 内的文件发布到独立开发域名根目录。HTTPS 使用受信任证书。让 /room/ 加六位房间码的导航请求回源到 /index.html，保留原地址与查询参数。/assets/ 下的请求只返回实际静态文件，缺失时返回 404。入口重新验证缓存，带哈希的静态文件可长期缓存。回退时恢复上一版清单与资源。

核对渠道内 LIFF ID、端点和构建目标。两名有权限的测试者各从 LINE 打开首页和房间链接，记录版本标签与资源加载结果。不得用本地结果替代这一步。
