FROM node:20-alpine
WORKDIR /app
ARG BACKEND_URL
ENV BACKEND_URL=${BACKEND_URL}
COPY package*.json ./
RUN npm install
COPY . .
RUN test -n "$BACKEND_URL" || (echo "BACKEND_URL build argument is required" >&2 && exit 1)
RUN npm run build
EXPOSE 3000
CMD ["npm", "run", "start"]
