# Self-host 3rdEye

From the repository root, run:

```sh
docker compose -f compose.standalone.yml up -d
```

Open `http://localhost:4321` on the host or `http://server-ip:4321` from another device. The first visit asks for your name and a password. Get the one-time setup code with `docker compose -f compose.standalone.yml logs thirdeye`. Connecting an AI provider is optional. For Ollama, enter a URL the server can reach. An Ollama instance running on the Docker host uses `http://host.docker.internal:11434` on Docker Desktop.

All data, credentials, and the default vault live in the `thirdeye-data` volume. Set `THIRDEYE_PORT` before starting Compose to change the host-side port. To provision the password before the first visit, set `APP_PASSWORD` or a bcrypt `APP_PASSWORD_HASH`. The hash takes precedence. A preset password skips setup. You can then enter your name and configure providers in Settings.

For a named HTTPS site, set `PUBLIC_ORIGIN` to the full external origin, such as `https://eye.example.com`, and `TRUSTED_PROXIES` to the comma-separated IPs of your TLS proxies as seen by 3rdEye. Have the proxy preserve the original `Host`, set `X-Forwarded-Proto` itself, and place the actual client address last in `X-Forwarded-For`. Session cookies use the Secure flag on HTTPS.

## Run from source

Use Node 22 and pnpm. From the repository root:

```sh
pnpm install --frozen-lockfile
node apps/standalone/build.mjs
node apps/standalone/dist/launch.mjs
```

The launcher defaults to `127.0.0.1:4321`. Set `HOST=0.0.0.0` to listen on your network. `PORT` selects the public listener. `DATA_DIR` defaults to `./data`, and `VAULT_DIR` defaults to `vault` inside it. Install Git for vault history. The API listener binds to loopback on a port picked by the OS.

## Keep an existing Syncthing vault

If you used the old split Compose setup with Syncthing, keep the same Compose project name and vault settings. The default `docker-compose.yml` runs the standalone image with the existing `home-data`, `vault` and `syncthing-config` volumes. The optional profile still uses `SYNCTHING_PC_DEVICE_ID` and `SYNCTHING_FOLDER_ID`.

```sh
docker compose --profile vault-sync up -d --remove-orphans
```

The old split services are replaced when you run that command. Keep any existing `SECRETS_KEY` set so 3rdEye can open the secrets already in the data volume. Keep using `-f compose.standalone.yml` if your data and vault were already in its single `thirdeye-data` volume.
