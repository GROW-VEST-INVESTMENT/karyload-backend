const assert = require("node:assert/strict");
const test = require("node:test");
const adminController = require("../src/controllers/adminController");
const User = require("../src/models/User");
const waybillController = require("../src/controllers/waybillController");

test("sender directory combines filters and pagination metadata", async () => {
  const originalFind = User.find;
  const originalCountDocuments = User.countDocuments;
  let query;
  let selectedFields;
  let response;
  User.find = (filter) => {
    query = filter;
    return {
      select(fields) { selectedFields = fields; return this; },
      sort() { return this; },
      skip() { return this; },
      limit() { return Promise.resolve([]); }
    };
  };
  User.countDocuments = async (filter) => {
    assert.equal(filter, query);
    return 0;
  };

  try {
    await adminController.listUsers(
      { query: { q: "sam.*", role: "SENDER", status: "ACTIVE", kycStatus: "NOT_SUBMITTED", page: "2", limit: "10" } },
      { json(value) { response = value; } },
      (error) => { throw error; }
    );

    assert.deepEqual(query.role, { $in: ["SENDER"] });
    assert.equal(query.isActive, true);
    assert.equal(query.$and.length, 2);
    assert.equal(query.$and[1].$or[0].fullName.source, "sam\\.\\*");
    assert.doesNotMatch(selectedFields, /password|documentNumberHash/i);
    assert.equal(response.page, 2);
    assert.equal(response.limit, 10);
    assert.equal(response.total, 0);
  } finally {
    User.find = originalFind;
    User.countDocuments = originalCountDocuments;
  }
});

test("KYC rejection requires an actionable reason", async () => {
  const errors = [];
  await adminController.reviewKyc(
    { body: { status: "REJECTED" }, params: { id: "user-id" } },
    {},
    (error) => errors.push(error)
  );

  assert.equal(errors.length, 1);
  assert.equal(errors[0].statusCode, 400);
});

test("hub intake rejection requires an inspection reason", async () => {
  const request = {
    user: { id: "admin-id", role: "ADMIN" },
    body: {
      publicId: "KL-12345",
      measuredWeightKg: 2,
      dimensionsCm: { length: 10, width: 10, height: 10 },
      photos: ["https://images.example.com/one.jpg", "https://images.example.com/two.jpg"],
      approved: false
    }
  };
  const errors = [];
  await waybillController.hubIntake(request, {}, (error) => errors.push(error));

  assert.equal(errors.length, 1);
  assert.equal(errors[0].statusCode, 400);
});

test("approved hub intake requires a seal number", async () => {
  const request = {
    user: { id: "admin-id", role: "ADMIN" },
    body: {
      publicId: "KL-12345",
      measuredWeightKg: 2,
      dimensionsCm: { length: 10, width: 10, height: 10 },
      photos: ["https://images.example.com/one.jpg", "https://images.example.com/two.jpg"],
      approved: true
    }
  };
  const errors = [];
  await waybillController.hubIntake(request, {}, (error) => errors.push(error));

  assert.equal(errors.length, 1);
  assert.equal(errors[0].statusCode, 400);
});
