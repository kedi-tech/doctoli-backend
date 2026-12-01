ARG NODE_VERSION=22-alpine

# ---- Étape 1 : dépendances complètes + génération du client Prisma ----
FROM node:${NODE_VERSION} AS builder
WORKDIR /app

COPY package.json package-lock.json ./
# --ignore-scripts : le postinstall (prisma generate) est lancé plus bas, une fois le schéma copié
RUN npm ci --ignore-scripts

COPY prisma ./prisma
# URL factice : « generate » ne se connecte pas à la base
RUN DATABASE_URL="mysql://build:build@localhost:3306/build" npx prisma generate

# ---- Étape 2 : dépendances de production uniquement ----
FROM node:${NODE_VERSION} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# --omit=optional : le CLI Prisma (+ Studio) est marqué « devOptional » (peer optionnel de @prisma/client)
# et resterait installé avec --omit=dev seul (~200 Mo). Il ne sert qu’à la cible « migrate ».
RUN npm ci --omit=dev --omit=optional --ignore-scripts && npm cache clean --force
# Client Prisma généré (sans moteur natif : portable)
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma

# ---- Cible optionnelle : migrations de la base ----
FROM builder AS migrate
ENV NODE_ENV=production
CMD ["npx", "prisma", "migrate", "deploy"]

# ---- Étape finale : image d'exécution minimale ----
FROM node:${NODE_VERSION} AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000

# Utilisateur non-root
RUN addgroup -S kedi && adduser -S kedi -G kedi

COPY --from=deps --chown=kedi:kedi /app/node_modules ./node_modules
COPY --chown=kedi:kedi package.json ./
COPY --chown=kedi:kedi src ./src

USER kedi
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" > /dev/null || exit 1

CMD ["node", "src/server.js"]
