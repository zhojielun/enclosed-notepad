# Self-Host Configuration

There are no environment variables. The settings are in the admin page, at `/admin`, and apply without restarting.

The rest is chosen when starting the container:

- **Port**: the server listens on `8787`, publish it on another one with `-p 3000:8787`.
- **Data**: everything is in `/app/.data`, mount a volume or a directory with `-v /path/to/local/data:/app/.data`.
- **Setup code**: asked when setting the admin password for the first time, it is written in the logs (`docker logs`).
- **HTTPS**: use a reverse proxy. It must send the address of the visitors in `X-Forwarded-For`, which is only trusted when the proxy connects from a private address.
