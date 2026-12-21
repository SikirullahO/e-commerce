// Every integration test talks to the disposable test database.
// Sessions encrypt their current token with a key derived from this.
process.env.ACCESS_TOKEN_SECRET = process.env.ACCESS_TOKEN_SECRET || "test-access-token-secret";
process.env.POSTGRES_URL =
  process.env.POSTGRES_TEST_URL || "postgres://ebuy:ebuy@localhost:55432/ebuy_test";
// Redis tests use their own database number, apart from the dev data.
process.env.REDIS_DATABASE_URL = process.env.REDIS_TEST_URL || "redis://localhost:56379/15";
