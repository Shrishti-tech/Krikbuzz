const jwt = require("jsonwebtoken");

function signToken(userId, secret, expiresIn) {
  return jwt.sign({ sub: userId }, secret, { expiresIn });
}

module.exports = { signToken };
