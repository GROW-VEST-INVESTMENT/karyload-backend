function normalizeCurrency(currency) {
  const normalizedCurrency = String(currency || "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalizedCurrency)) {
    throw new TypeError("Wallet currency must be a three-letter code");
  }
  return normalizedCurrency;
}

function toMinorUnits(amount) {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new TypeError("Wallet amount must be a positive finite number");
  }
  const scaledAmount = amount * 100;
  const minorUnits = Math.round(scaledAmount);
  if (Math.abs(scaledAmount - minorUnits) > 1e-7) {
    throw new TypeError("Wallet amount must have no more than two decimal places");
  }
  if (!Number.isSafeInteger(minorUnits) || minorUnits <= 0) {
    throw new TypeError("Wallet amount must be a positive value with at most two decimal places");
  }
  return minorUnits;
}

function calculateFeeMinorUnits(amountMinor, percentage) {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    throw new TypeError("Wallet fee principal must be a positive integer in minor units");
  }
  if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
    throw new TypeError("Wallet fee percentage must be between 0 and 100");
  }
  return Math.round(amountMinor * percentage / 100);
}

function getBalance(user, currency) {
  const normalizedCurrency = normalizeCurrency(currency);
  if (!Array.isArray(user.walletBalances)) user.walletBalances = [];
  let balance = user.walletBalances.find((entry) => entry.currency === normalizedCurrency);
  if (!balance) {
    balance = { currency: normalizedCurrency, availableBalance: 0, lockedBalance: 0 };
    user.walletBalances.push(balance);
  }
  return balance;
}

function roundMoney(amount) {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

function creditAvailableBalance(user, currency, amount) {
  const minorUnits = toMinorUnits(amount);
  const balance = getBalance(user, currency);
  balance.availableBalance = roundMoney(Number(balance.availableBalance || 0) + minorUnits / 100);
  return balance;
}

function debitAvailableBalance(user, currency, amount) {
  const minorUnits = toMinorUnits(amount);
  const normalizedCurrency = normalizeCurrency(currency);
  const existingBalance = Array.isArray(user.walletBalances)
    ? user.walletBalances.find((entry) => entry.currency === normalizedCurrency)
    : null;
  const available = Number(existingBalance?.availableBalance || 0);
  const availableMinorUnits = available > 0 ? Math.round((available + Number.EPSILON) * 100) : 0;
  if (availableMinorUnits < minorUnits) {
    const error = new Error("Insufficient available wallet balance");
    error.code = "INSUFFICIENT_WALLET_BALANCE";
    throw error;
  }
  const balance = existingBalance || getBalance(user, normalizedCurrency);
  balance.availableBalance = roundMoney((availableMinorUnits - minorUnits) / 100);
  return balance;
}

function reserveAvailableBalance(user, currency, amount) {
  const minorUnits = toMinorUnits(amount);
  const normalizedCurrency = normalizeCurrency(currency);
  const existingBalance = Array.isArray(user.walletBalances)
    ? user.walletBalances.find((entry) => entry.currency === normalizedCurrency)
    : null;
  const available = Number(existingBalance?.availableBalance || 0);
  const availableMinorUnits = available > 0 ? Math.round((available + Number.EPSILON) * 100) : 0;
  if (availableMinorUnits < minorUnits) {
    const error = new Error("Insufficient available wallet balance");
    error.code = "INSUFFICIENT_WALLET_BALANCE";
    throw error;
  }
  const balance = existingBalance || getBalance(user, normalizedCurrency);
  balance.availableBalance = roundMoney((availableMinorUnits - minorUnits) / 100);
  balance.lockedBalance = roundMoney(Number(balance.lockedBalance || 0) + minorUnits / 100);
  return balance;
}

function settleReservedBalance(user, currency, amount, restoreAvailable = false) {
  const minorUnits = toMinorUnits(amount);
  const normalizedCurrency = normalizeCurrency(currency);
  const existingBalance = Array.isArray(user.walletBalances)
    ? user.walletBalances.find((entry) => entry.currency === normalizedCurrency)
    : null;
  const lockedMinorUnits = Math.round((Number(existingBalance?.lockedBalance || 0) + Number.EPSILON) * 100);
  if (lockedMinorUnits < minorUnits) {
    throw new Error("Wallet locked balance is lower than the pending reservation");
  }
  const balance = existingBalance || getBalance(user, normalizedCurrency);
  balance.lockedBalance = roundMoney((lockedMinorUnits - minorUnits) / 100);
  if (restoreAvailable) {
    balance.availableBalance = roundMoney(Number(balance.availableBalance || 0) + minorUnits / 100);
  }
  return balance;
}

module.exports = {
  creditAvailableBalance,
  debitAvailableBalance,
  reserveAvailableBalance,
  settleReservedBalance,
  calculateFeeMinorUnits,
  normalizeCurrency,
  toMinorUnits
};
