const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const path = require("path");
const readline = require("readline");
const User = require("../src/models/User");
const connectDB = require("../src/config/db");

require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

function describeDatabase(uri, configuredDatabaseName) {
  let parsed;
  try {
    parsed = new URL(uri);
  } catch (_error) {
    throw new Error("MONGODB_URI must be a valid MongoDB connection URI.");
  }

  if (!["mongodb:", "mongodb+srv:"].includes(parsed.protocol)) {
    throw new Error("MONGODB_URI must use mongodb:// or mongodb+srv://.");
  }

  const uriDatabaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, "") || parsed.searchParams.get("dbName") || "");
  const database = configuredDatabaseName?.trim() || uriDatabaseName;
  if (!database) {
    throw new Error("Set MONGODB_DB_NAME or name a database in MONGODB_URI; refusing to use MongoDB's default database.");
  }
  if (uriDatabaseName && configuredDatabaseName && uriDatabaseName !== configuredDatabaseName.trim()) {
    throw new Error("MONGODB_DB_NAME conflicts with the database name in MONGODB_URI.");
  }
  if (!/^[A-Za-z0-9_-]{1,63}$/.test(database)) {
    throw new Error("Database name must contain only letters, numbers, underscores, or hyphens.");
  }
  return { database, label: `${parsed.hostname}/${database}` };
}

function promptLine(question) {
  return new Promise((resolve, reject) => {
    const terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
    terminal.question(question, (answer) => {
      terminal.close();
      resolve(answer.trim());
    });
    terminal.on("error", reject);
  });
}

function promptSecret(question) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
    return Promise.reject(new Error("Run this command in an interactive terminal so password entry can be hidden."));
  }

  readline.emitKeypressEvents(process.stdin);
  const previousRawMode = process.stdin.isRaw;
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdout.write(question);

  return new Promise((resolve, reject) => {
    let secret = "";
    function cleanup() {
      process.stdin.removeListener("keypress", onKeypress);
      process.stdin.setRawMode(previousRawMode);
      process.stdin.pause();
      process.stdout.write("\n");
    }
    function onKeypress(character, key = {}) {
      if ((key.ctrl && key.name === "c") || key.name === "escape") {
        cleanup();
        reject(new Error("Admin setup cancelled."));
      } else if (key.name === "return" || key.name === "enter") {
        cleanup();
        resolve(secret);
      } else if (key.name === "backspace") {
        secret = secret.slice(0, -1);
      } else if (character && !key.ctrl) {
        secret += character;
      }
    }
    process.stdin.on("keypress", onKeypress);
  });
}

async function run() {
  if (process.argv.includes("--help")) {
    console.log("Use `npm run admin:create` with NODE_ENV=development or test and KARYLOAD_ADMIN_SETUP=YES.");
    console.log("The command shows the database host/name, requires an exact database-name confirmation, and hides password input.");
    console.log("Admin login is email-only; no phone number is requested.");
    return;
  }

  if (!["development", "test"].includes(process.env.NODE_ENV)) {
    throw new Error("Refusing admin provisioning unless NODE_ENV is development or test.");
  }
  if (process.env.KARYLOAD_ADMIN_SETUP !== "YES") {
    throw new Error("Set KARYLOAD_ADMIN_SETUP=YES only after confirming MONGODB_URI targets a development/test database.");
  }
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is required. Configure backend/.env for a development/test database.");
  }
  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is required for admin login.");
  }

  const target = describeDatabase(process.env.MONGODB_URI, process.env.MONGODB_DB_NAME);
  if (!process.stdin.isTTY) {
    throw new Error("Run this command directly in a terminal; it requires interactive confirmations.");
  }
  console.log(`Target database: ${target.label}`);
  const confirmedDatabase = await promptLine(`Type "${target.database}" to confirm this development/test database: `);
  if (confirmedDatabase !== target.database) throw new Error("Database confirmation did not match; no account was created.");

  const fullName = await promptLine("Admin full name: ");
  const emailInput = await promptLine("Admin email: ");
  if (fullName.length < 2 || fullName.length > 120) {
    throw new Error("Full name must be between 2 and 120 characters.");
  }
  const email = emailInput ? emailInput.toLowerCase() : undefined;
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Enter a valid email address.");
  }

  await connectDB();
  try {
    const existingUser = await User.findOne({ email }).select("role");
    if (existingUser) {
      if (existingUser.role === "ADMIN") {
        console.log("An admin account already exists for that email. No changes were made.");
        return;
      }
      throw new Error(`That email already belongs to a ${existingUser.role} account; refusing to promote it.`);
    }

    const password = await promptSecret("Admin password (hidden; minimum 12 characters): ");
    const passwordConfirmation = await promptSecret("Confirm admin password: ");
    if (password !== passwordConfirmation) throw new Error("Passwords do not match.");
    if (password.length < 12 || Buffer.byteLength(password, "utf8") > 72) {
      throw new Error("Password must be at least 12 characters and no more than 72 UTF-8 bytes.");
    }

    const passwordHash = await bcrypt.hash(password, 12);
    await User.create({
      fullName,
      email,
      passwordHash,
      role: "ADMIN",
      isActive: true
    });
    console.log(`Admin account created for ${email}. Use that email to sign in.`);
  } finally {
    await mongoose.disconnect();
  }
}

run().catch((error) => {
  console.error(`Admin setup failed: ${error.message}`);
  process.exitCode = 1;
});
