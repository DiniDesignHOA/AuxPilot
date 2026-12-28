FROM node:22-alpine

WORKDIR /webmixer

# The server runs as the user "node". This right alone lets it open port 80 with network_mode: host
RUN apk add --no-cache su-exec libcap-setcap \
 && setcap cap_net_bind_service=+ep "$(readlink -f "$(which node)")"

# Install dependencies first so this layer is cached until package files change
COPY package.json package-lock.json ./

RUN npm ci --omit=dev

# Then copy the rest of the source
COPY --chown=node:node . .

RUN chown node:node /webmixer

# Starts as root only to hand over the mounted folder config, then drops all rights and runs as "node"
COPY --chmod=755 tools/docker-start.sh /usr/local/bin/docker-start
ENTRYPOINT [ "docker-start" ]
