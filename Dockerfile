# ---------- Stage 1: build the TypeScript code ----------
FROM node:20-alpine AS build
WORKDIR /app

# Install all dependencies (including dev dependencies for tsc)
COPY package*.json ./
RUN npm install

# Copy the source code and compile it to JavaScript in /app/dist
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ---------- Stage 2: run the compiled app ----------
FROM node:20-alpine
WORKDIR /app

# Install production dependencies only, to keep the image small
COPY package*.json ./
RUN npm install --omit=dev

# Copy the compiled code from the build stage
COPY --from=build /app/dist ./dist

EXPOSE 3000
CMD ["node", "dist/index.js"]