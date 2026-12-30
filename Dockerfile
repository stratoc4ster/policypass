# PolicyPass facilitator: docker build -t policypass . && docker run -p 4021:4021 -e FACILITATOR_SECRET=S... policypass
# Add `--stock` after the image name to serve the unmodified @x402/stellar facilitator instead (for comparisons).
FROM node:22.18-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY wasm ./wasm
ENV PORT=4021
EXPOSE 4021
ENTRYPOINT ["node", "src/server.ts"]
