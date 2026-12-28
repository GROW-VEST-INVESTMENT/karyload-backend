const test = require("node:test");
const assert = require("node:assert/strict");
const requireKycSubmission = require("../src/middleware/requireKycSubmission");

function runMiddleware(status) {
  let nextCalled = false;
  const response = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };

  requireKycSubmission({ user: { kyc: { status } } }, response, () => {
    nextCalled = true;
  });

  return { nextCalled, response };
}

test("allows users once KYC is submitted or verified", () => {
  for (const status of ["PENDING", "VERIFIED"]) {
    const result = runMiddleware(status);
    assert.equal(result.nextCalled, true);
    assert.equal(result.response.statusCode, null);
  }
});

test("blocks users who have not submitted KYC or were rejected", () => {
  for (const status of ["NOT_SUBMITTED", "REJECTED", undefined]) {
    const result = runMiddleware(status);
    assert.equal(result.nextCalled, false);
    assert.equal(result.response.statusCode, 403);
    assert.equal(result.response.body.error, "KYC_REQUIRED");
  }
});
