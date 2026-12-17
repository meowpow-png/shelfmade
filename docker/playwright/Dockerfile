FROM node:22-bookworm

WORKDIR /workspace

# Outside root's home, so the browsers stay readable when the container runs as host user
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

# Outside root's home for the same reason as PLAYWRIGHT_BROWSERS_PATH above
ENV COREPACK_HOME=/opt/corepack-cache

RUN corepack enable npm \
  && corepack prepare npm@12.2.3 --activate \
  && chmod -R a+rX "$COREPACK_HOME"

COPY package-lock.json ./
COPY docker/playwright/get-playwright-version.sh ./

RUN npx --yes "playwright@$(sh get-playwright-version.sh)" install --with-deps chromium firefox
