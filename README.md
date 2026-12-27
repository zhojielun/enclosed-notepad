# 随手记

打开网址就能写的网页记事本，可以给笔记加密码。基于 [Enclosed](https://github.com/CorentinTh/enclosed) 改造，用法参考 [minimalist-web-notepad](https://github.com/pereorga/minimalist-web-notepad)。

- 打开 `/任意名字` 直接写，自动保存，多台设备同步
- 设了密码的笔记在浏览器里加密，服务器看不到内容
- 断网也能写，联网后自动同步
- 历史版本、回收站、只读链接
- `/admin` 管理页：查看全部笔记和密码、添加用户、封禁 IP、查看登录记录、备份和恢复、修改各种设置
- `/share`：一次性加密分享

## 运行

不需要任何环境变量：端口用 `-p` 改，数据位置用 `-v` 改，其他设置都在管理页里。

```bash
docker run -d \
  --name notepad \
  --restart unless-stopped \
  -p 8787:8787 \
  -v notepad-data:/app/.data \
  ghcr.io/zhojielun/enclosed-notepad:latest
```

1. 查看设置码：`docker logs notepad 2>&1 | grep "setup code"`
2. 打开 `http://localhost:8787/admin`，用设置码创建管理员账号。**在此之前不能给笔记设密码。**

除了 `localhost`，其他地址都要用 **HTTPS** 访问，否则浏览器不提供加密功能，管理页也打不开。

### 反向代理

先把上面的 `-p 8787:8787` 换成 `-p 127.0.0.1:8787:8787`，防止有人绕过 Nginx 伪造 IP。

下面这份 Nginx 配置放在网站的 `server` 中。宝塔面板用它替换该网站原有的反向代理配置：

```nginx
location ^~ / {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;

    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;

    client_max_body_size 0;
    proxy_request_buffering off;
    proxy_buffering off;
    proxy_cache off;

    proxy_send_timeout 3600s;
    proxy_read_timeout 3600s;
}
```

- `X-Forwarded-For` 不能省略，否则所有访客都会显示成 Nginx 的地址，封禁 IP 和登录保护会不准。
- `client_max_body_size 0;` 不能省略：Nginx 默认只允许 1 MB，长笔记、附件和恢复备份都会失败。大小上限由管理页的设置控制。
- `proxy_cache off;` 不能省略：宝塔等面板可能默认开启缓存，会让你看到旧的页面和内容。

域名开启了 Cloudflare 代理（橙色云朵）时，Nginx 看到的都是 Cloudflare 的 IP，登录保护和封禁可能误伤其他人。在 `location ^~ / {` 下面加入这些内容，还原访客的真实 IP（IP 段来自 [Cloudflare](https://www.cloudflare.com/ips/)，很少变化）：

```nginx
    set_real_ip_from 173.245.48.0/20;
    set_real_ip_from 103.21.244.0/22;
    set_real_ip_from 103.22.200.0/22;
    set_real_ip_from 103.31.4.0/22;
    set_real_ip_from 141.101.64.0/18;
    set_real_ip_from 108.162.192.0/18;
    set_real_ip_from 190.93.240.0/20;
    set_real_ip_from 188.114.96.0/20;
    set_real_ip_from 197.234.240.0/22;
    set_real_ip_from 198.41.128.0/17;
    set_real_ip_from 162.158.0.0/15;
    set_real_ip_from 104.16.0.0/13;
    set_real_ip_from 104.24.0.0/14;
    set_real_ip_from 172.64.0.0/13;
    set_real_ip_from 131.0.72.0/22;
    set_real_ip_from 2400:cb00::/32;
    set_real_ip_from 2606:4700::/32;
    set_real_ip_from 2803:f800::/32;
    set_real_ip_from 2405:b500::/32;
    set_real_ip_from 2405:8100::/32;
    set_real_ip_from 2a06:98c0::/29;
    set_real_ip_from 2c0f:f248::/32;
    real_ip_header CF-Connecting-IP;
```

### 更新和备份

更新时先拉取新镜像并删除旧容器，再执行一次上面的 `docker run`。数据在 `notepad-data` 卷里，不会丢：

```bash
docker pull ghcr.io/zhojielun/enclosed-notepad:latest
docker rm -f notepad
```

备份用管理页的“设置 → 备份”，换服务器时在新服务器上创建管理员，再上传备份文件即可。恢复会替换全部数据，替换前的数据会存到数据目录的 `backups/before-restore.ndjson.gz`，恢复错了可以再用它恢复回来。

也可以直接备份整个数据卷：

```bash
docker run --rm -v notepad-data:/data:ro -v "$PWD":/backup alpine tar czf /backup/notepad.tar.gz -C /data .
```

也可以用 `docker compose up -d`，配置见 `docker-compose.yml`。

## 多用户

默认所有人都能新建笔记。想限制时：

1. 在 `/admin` 的“用户”里添加账号。
2. 在“设置 → 安全”里，把“谁能新建笔记和分享”改成“登录用户”，或“只有管理员”。

账号只管新建。已有的开放笔记，知道网址的人都能看和改，重要内容请设密码。

## 历史版本、回收站、只读链接和离线

- **历史版本**：写作时大约每 5 分钟留一版，大段删除前也会留。开放笔记的历史版本，知道网址的人都能看；加上密码后，之前的明文版本会加密，只有管理员能看。
- **回收站**：删除的笔记保留 30 天，由管理员恢复。到期自动删除的笔记不进回收站。
- **只读链接**：在笔记的 `⋮` 菜单里生成，随时可以停用。加密笔记的链接里带着钥匙，拿到链接就能看。
- **离线**：打开过的笔记会在浏览器里留一份，加密笔记存的是密文。断网时写的内容，要在同一个浏览器里再次打开那篇笔记才会同步。如果别处也改了，会让你选保留哪一份。

保留几个版本、回收站保留几天，都可以在“设置 → 笔记”里改。

## 安全须知

- 管理员密码能解开所有笔记，请设得足够复杂。忘记后无法找回，但笔记仍能用各自的密码打开。
- 登录时密码不会发给服务器，也查不出哪个用户名是管理员。输错太多次会锁定所在的 IP，被大量 IP 攻击时，只有登录过的 IP 还能登录。自己被锁住时，`docker restart notepad` 就能解开。
- 如果怀疑管理员密码泄露，除了在“设置 → 管理页”里修改，也要更换重要笔记的密码，因为对方可能已经存下了解密的密钥。
- 开放笔记是明文存储的，在备份文件和打开过它的浏览器里也是。敏感内容请先设密码再写。
- 停用只读链接不能收回对方已经看到的内容。加密笔记的链接泄露后，最好同时改密码。

## 命令行

只支持开放笔记：

```bash
curl https://example.com/todo                          # 读取
curl https://example.com/todo -d '内容'                 # 覆盖
curl https://example.com/todo --data-binary @file.txt  # 保存文件
curl https://example.com/todo -d ''                    # 删除
```

## 开发

```bash
pnpm install
pnpm --filter @enclosed/app-server dev    # 接口，端口 8787
pnpm --filter @enclosed/app-client dev    # 界面，http://localhost:3000
```

推送标签（如 `git tag v1.2.3 && git push origin v1.2.3`）会自动构建并发布镜像，平时的 push 不会。只有 `v1.2.3` 这样的正式版本号会更新 `latest`。

## 许可

Apache 2.0，原项目版权归 Corentin Thomasset 所有。
