const test = require("node:test");
const assert = require("node:assert/strict");
const { creditAvailableBalance } = require("../src/services/walletService");

test("credits balances independently by currency", () => {
  const user = { walletBalances: [], availableBalance: 0 };

  creditAvailableBalance(user, "USD", 20.25);
  creditAvailableBalance(user, "NGN", 1200);
  creditAvailableBalance(user, "usd", 9.75);

  assert.deepEqual(user.walletBalances, [
    { currency: "USD", availableBalance: 30, lockedBalance: 0 },
    { currency: "NGN", availableBalance: 1200, lockedBalance: 0 }
  ]);
  assert.equal(user.availableBalance, 0);
});

test("rejects invalid wallet currencies and credits", () => {
  const user = { walletBalances: [] };

  assert.throws(() => creditAvailableBalance(user, "US", 10), /three-letter code/);
  assert.throws(() => creditAvailableBalance(user, "USD", 0), /positive finite amount/);
  assert.deepEqual(user.walletBalances, []);
});
