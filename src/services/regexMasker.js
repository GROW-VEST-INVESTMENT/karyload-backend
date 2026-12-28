const REDACTED = "[REDACTED BY KARYLOAD - PAY IN APP FOR FULL ACCESS]";

const patterns = [
  /\b(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?){2,4}\d{3,5}\b/g,
  /\b\d{10,12}\b/g,
  /\b(?:https?:\/\/|www\.)[^\s]+/gi,
  /\b(?:whatsapp|opay|moniepoint|palmpay|kuda|transfer|bank|account\s*number|call\s*me|dm\s*me)\b/gi
];

function maskMessage(text) {
  if (typeof text !== "string") return "";
  let masked = text;
  for (const pattern of patterns) masked = masked.replace(pattern, REDACTED);
  return masked;
}

module.exports = { REDACTED, maskMessage };
