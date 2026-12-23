const abusiveTerms = ["fuck", "bitch", "bastard", "motherfucker"];
const threats = ["kill you", "hurt you", "attack you", "i will find you"];
const hateful = ["hate all", "inferior race", "exterminate"];

function moderateChat(text, options = {}) {
  const normalized = text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  if (abusiveTerms.some((term) => normalized === term || normalized.includes(` ${term} `) || normalized.startsWith(`${term} `) || normalized.endsWith(` ${term}`))) {
    return { allowed: false, reason: "abusive_language", moderationStatus: "rejected" };
  }
  if (threats.some((phrase) => normalized.includes(phrase))) {
    return { allowed: false, reason: "threatening_content", moderationStatus: "rejected" };
  }
  if (hateful.some((phrase) => normalized.includes(phrase))) {
    return { allowed: false, reason: "hateful_content", moderationStatus: "rejected" };
  }
  if (/(.)\1{7,}/.test(normalized)) {
    return { allowed: false, reason: "excessive_character_repetition", moderationStatus: "rejected" };
  }
  if (normalized.length >= 4 && normalized.replace(/\s/g, "").split("").every((character) => character === normalized.replace(/\s/g, "")[0])) {
    return { allowed: false, reason: "spam", moderationStatus: "rejected" };
  }
  if (options.recentTexts && options.recentTexts.filter((value) => value === text).length >= 3) {
    return { allowed: false, reason: "repeated_spam", moderationStatus: "rejected" };
  }
  return { allowed: true, reason: null, moderationStatus: "approved" };
}

module.exports = { moderateChat };
