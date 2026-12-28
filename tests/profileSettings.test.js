const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const test = require("node:test");
const authController = require("../src/controllers/authController");
const User = require("../src/models/User");

test("password change verifies the current password and rotates the user's sessions", async () => {
  const originalFindById = User.findById;
  const originalJwtSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "profile-settings-test-secret";
  const user = {
    id: "user-id",
    fullName: "Sender Example",
    email: "sender@example.com",
    phone: "+2348000000000",
    role: "SENDER",
    phoneVerified: true,
    isActive: true,
    tokenVersion: 2,
    passwordHash: await bcrypt.hash("oldPassword123", 4),
    async save() {}
  };
  User.findById = () => ({ select: async () => user });
  let response;
  let statusCode = 200;

  try {
    await authController.changePassword(
      { user: { id: user.id }, body: { currentPassword: "oldPassword123", newPassword: "newPassword123" } },
      {
        status(code) { statusCode = code; return this; },
        json(value) { response = value; return this; }
      },
      (error) => { throw error; }
    );

    assert.equal(statusCode, 200);
    assert.equal(await bcrypt.compare("newPassword123", user.passwordHash), true);
    assert.equal(user.tokenVersion, 3);
    assert.equal(jwt.verify(response.token, process.env.JWT_SECRET).tokenVersion, 3);
    assert.equal(response.user.passwordHash, undefined);
  } finally {
    User.findById = originalFindById;
    if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalJwtSecret;
  }
});

test("password change rejects an incorrect current password without modifying the account", async () => {
  const originalFindById = User.findById;
  const user = {
    id: "user-id",
    isActive: true,
    tokenVersion: 2,
    passwordHash: await bcrypt.hash("oldPassword123", 4),
    saveCalls: 0,
    async save() { this.saveCalls += 1; }
  };
  User.findById = () => ({ select: async () => user });
  let response;
  let statusCode = 200;

  try {
    await authController.changePassword(
      { user: { id: user.id }, body: { currentPassword: "wrongPassword123", newPassword: "newPassword123" } },
      {
        status(code) { statusCode = code; return this; },
        json(value) { response = value; return this; }
      },
      (error) => { throw error; }
    );

    assert.equal(statusCode, 400);
    assert.equal(response.error, "CURRENT_PASSWORD_INVALID");
    assert.equal(user.saveCalls, 0);
    assert.equal(user.tokenVersion, 2);
  } finally {
    User.findById = originalFindById;
  }
});
