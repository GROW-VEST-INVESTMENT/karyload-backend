const test = require("node:test");
const assert = require("node:assert/strict");
const {
  creditAvailableBalance,
  debitAvailableBalance,
  reserveAvailableBalance,
  settleReservedBalance,
  calculateFeeMinorUnits
} = require("../src/services/walletService");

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
  assert.throws(() => creditAvailableBalance(user, "USD", 0), /positive finite number/);
  assert.throws(() => creditAvailableBalance(user, "USD", 1.234), /two decimal places/);
  assert.deepEqual(user.walletBalances, []);
});

test("debits only available funds and leaves the wallet unchanged when funds are insufficient", () => {
  const user = { walletBalances: [{ currency: "NGN", availableBalance: 1500, lockedBalance: 0 }] };

  debitAvailableBalance(user, "NGN", 500.25);
  assert.equal(user.walletBalances[0].availableBalance, 999.75);
  assert.throws(() => debitAvailableBalance(user, "NGN", 1000), { code: "INSUFFICIENT_WALLET_BALANCE" });
  assert.equal(user.walletBalances[0].availableBalance, 999.75);
});

test("reserves withdrawals and restores the reserved amount only when a payout fails", () => {
  const user = { walletBalances: [{ currency: "NGN", availableBalance: 5000, lockedBalance: 0 }] };

  reserveAvailableBalance(user, "NGN", 1030);
  assert.deepEqual(user.walletBalances[0], { currency: "NGN", availableBalance: 3970, lockedBalance: 1030 });

  settleReservedBalance(user, "NGN", 1030, true);
  assert.deepEqual(user.walletBalances[0], { currency: "NGN", availableBalance: 5000, lockedBalance: 0 });

  reserveAvailableBalance(user, "NGN", 1030);
  settleReservedBalance(user, "NGN", 1030);
  assert.deepEqual(user.walletBalances[0], { currency: "NGN", availableBalance: 3970, lockedBalance: 0 });
});

test("calculates service fees in minor units with cent-level rounding", () => {
  assert.equal(calculateFeeMinorUnits(10000, 3), 300);
  assert.equal(calculateFeeMinorUnits(1001, 3), 30);
  assert.equal(calculateFeeMinorUnits(17, 3), 1);
});

test("rejects unsafe fee principals and percentages", () => {
  assert.throws(() => calculateFeeMinorUnits(0, 3), /positive integer/);
  assert.throws(() => calculateFeeMinorUnits(Number.MAX_SAFE_INTEGER + 1, 3), /positive integer/);
  assert.throws(() => calculateFeeMinorUnits(100, 101), /between 0 and 100/);
});
