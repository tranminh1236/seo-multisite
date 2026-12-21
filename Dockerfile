FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@9.12.0 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/npm/package.json packages/npm/package.json
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM node:22-bookworm-slim
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@9.12.0 --activate
COPY --from=build /app /app
EXPOSE 8787
CMD ["sh", "-c", "pnpm exec wrangler d1 execute open-seo-db --local --file=schema.sql && exec pnpm exec wrangler dev --ip 0.0.0.0 --port 8787"]
