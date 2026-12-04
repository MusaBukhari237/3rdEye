# OpenCode server with the vault as its workspace. Build context: the repository root.
#   docker build -f docker/opencode.Dockerfile -t thirdeye-opencode .

FROM node:22-bookworm-slim
ARG OPENCODE_VERSION=1.19.6
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl git ripgrep \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g "opencode-ai@${OPENCODE_VERSION}" \
    && npm cache clean --force \
    && opencode --version

# Default project configuration is also available for existing vaults.
COPY --chown=node:node vault/opencode.json /seed/vault/opencode.json
COPY --chmod=0755 docker/opencode-entrypoint.sh /usr/local/bin/opencode-entrypoint

# OpenCode's directories (see `opencode debug paths`): logins and sessions in data, plugin account
# files in config, downloaded plugins in cache. Created here so new named volumes are writable.
RUN mkdir -p /vault \
      /home/node/.local/share/opencode \
      /home/node/.local/state/opencode \
      /home/node/.config/opencode \
      /home/node/.cache/opencode \
    && chown -R node:node /vault /home/node

ENV HOME=/home/node \
    OPENCODE_HEADLESS=1
# OPENCODE_HEADLESS: logins return a link and a code to paste instead of trying to open a browser.
USER node
WORKDIR /vault
EXPOSE 4096
ENTRYPOINT ["opencode-entrypoint"]
