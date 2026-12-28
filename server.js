require("dotenv").config();
const http = require("http");
const { Server } = require("socket.io");
const app = require("./src/app");
const connectDB = require("./src/config/db");
const registerChatSocket = require("./src/sockets/chatSocket");

const port = Number(process.env.PORT || 4000);
const host = process.env.HOST || "0.0.0.0";

async function start() {
  await connectDB();
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: {
      origin: [process.env.FRONTEND_URL, process.env.ADMIN_URL].filter(Boolean),
      credentials: true
    }
  });
  app.set("io", io);
  registerChatSocket(io);

  server.listen(port, host, () => {
    console.log(`Karyload API listening on http://${host}:${port}`);
  });
}

start().catch((error) => {
  console.error("Karyload failed to start:", error);
  process.exit(1);
});
