# HumanTest Local · stdio only. See docs/glama.md for an isolated example.
FROM node:24-bookworm-slim AS build
WORKDIR /opt/humantest
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --include=dev --no-audit --no-fund
COPY LICENSE tsconfig.json ./
COPY tools/build.cjs tools/build-mcp.cjs ./tools/
COPY src/ ./src/
COPY demo/ ./demo/
RUN npm run build:local

FROM node:24-bookworm-slim
WORKDIR /opt/humantest
# The CLI resolves its exact Playwright version relative to artifacts/mcp/.
# Only the headless shell and its runtime dependencies are needed.
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/browsers
COPY --from=build /opt/humantest/node_modules/playwright-core/ ./node_modules/playwright-core/
RUN node node_modules/playwright-core/cli.js install --with-deps --only-shell chromium \
    && apt-get clean && rm -rf /var/lib/apt/lists/*
COPY --from=build /opt/humantest/package.json /opt/humantest/LICENSE ./
COPY --from=build /opt/humantest/artifacts/mcp/ ./artifacts/mcp/

# An empty working directory by default. Private state belongs to the
# unprivileged user under /home/node, never to a mounted test project.
WORKDIR /workspace
USER node
ENV HOME=/home/node
CMD ["node", "/opt/humantest/artifacts/mcp/mcp-local.cjs"]
