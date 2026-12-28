const assert = require("node:assert/strict");
const test = require("node:test");
const User = require("../src/models/User");

test("admin accounts can use email without a phone number", async () => {
  const admin = new User({
    fullName: "Karyload Admin",
    email: "admin@example.com",
    passwordHash: "hashed-password",
    role: "ADMIN"
  });

  await admin.validate();
  assert.equal(admin.phone, undefined);
});

test("sender and transporter accounts still require a phone number", async () => {
  for (const role of ["SENDER", "TRANSPORTER"]) {
    const user = new User({
      fullName: "Karyload User",
      email: `${role.toLowerCase()}@example.com`,
      passwordHash: "hashed-password",
      role
    });

    await assert.rejects(user.validate(), { name: "ValidationError" });
  }
});
