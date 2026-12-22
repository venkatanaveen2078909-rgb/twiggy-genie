FROM node:22-alpine AS base
WORKDIR /app
RUN apk add --no-cache openssl

COPY package.json package-lock.json* tsconfig.base.json ./
COPY packages/domain/package.json packages/domain/
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/database/package.json packages/database/
COPY packages/application/package.json packages/application/
COPY packages/agent/package.json packages/agent/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

RUN npm ci || npm install

COPY prisma ./prisma
COPY packages ./packages
COPY data ./data

RUN npx prisma generate --schema=prisma/schema.prisma

FROM base AS api
COPY apps/api ./apps/api
EXPOSE 4000
CMD ["sh", "-c", "npx prisma migrate deploy --schema=prisma/schema.prisma && npm run seed && npm --workspace=@twiggy/api run start"]

FROM base AS web
COPY apps/web ./apps/web
RUN npm --workspace=@twiggy/web run build
EXPOSE 3000
CMD ["npm", "--workspace=@twiggy/web", "run", "start"]
