FROM node:22-alpine

WORKDIR /app

COPY package.json ./
COPY db ./db
COPY src ./src
COPY public ./public

ENV NODE_ENV=production
ENV PORT=4040

EXPOSE 4040

CMD ["node", "src/server.js"]
