if (process.env.REDIS_INTEGRATION_TESTS !== "1") {
  process.env.REDIS_URL = "";
}
