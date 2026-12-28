function creditAvailableBalance(user, currency, amount) {
  const normalizedCurrency = String(currency || "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalizedCurrency)) {
    throw new TypeError("Wallet currency must be a three-letter code");
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new TypeError("Wallet credit must be a positive finite amount");
  }

  if (!Array.isArray(user.walletBalances)) user.walletBalances = [];
  let balance = user.walletBalances.find((entry) => entry.currency === normalizedCurrency);
  if (!balance) {
    balance = { currency: normalizedCurrency, availableBalance: 0, lockedBalance: 0 };
    user.walletBalances.push(balance);
  }
  balance.availableBalance = Math.round((Number(balance.availableBalance || 0) + amount + Number.EPSILON) * 100) / 100;
  return balance;
}

module.exports = { creditAvailableBalance };
