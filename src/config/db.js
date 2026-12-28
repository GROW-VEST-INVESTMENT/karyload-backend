const mongoose = require("mongoose");
const User = require("../models/User");

async function ensureUserIndexes() {
  let indexes;
  try {
    indexes = await User.collection.indexes();
  } catch (error) {
    if (error.codeName !== "NamespaceNotFound" && error.code !== 26) throw error;
    indexes = [];
  }

  const phoneIndex = indexes.find((index) => index.key?.phone === 1);
  if (phoneIndex && (phoneIndex.unique !== true || phoneIndex.sparse !== true)) {
    await User.collection.dropIndex(phoneIndex.name);
  }
  await User.createIndexes();
}

module.exports = async function connectDB() {
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is required");
  }
  const databaseName = process.env.MONGODB_DB_NAME?.trim();
  if (databaseName && !/^[A-Za-z0-9_-]{1,63}$/.test(databaseName)) {
    throw new Error("MONGODB_DB_NAME must contain only letters, numbers, underscores, or hyphens.");
  }
  mongoose.set("strictQuery", true);
  await mongoose.connect(process.env.MONGODB_URI, {
    serverSelectionTimeoutMS: 10000,
    ...(databaseName ? { dbName: databaseName } : {})
  });
  await ensureUserIndexes();
};
