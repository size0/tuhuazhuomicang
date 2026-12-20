FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PICTURE_COOP_HOST=0.0.0.0 PORT=9000
COPY coop-server/package.json coop-server/package-lock.json ./coop-server/
RUN npm --prefix coop-server ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY coop-server/*.mjs ./coop-server/
COPY wechat-minigame/ ./wechat-minigame/
USER node
EXPOSE 9000
CMD ["node", "coop-server/server.mjs"]
