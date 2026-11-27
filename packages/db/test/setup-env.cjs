// Every integration test talks to the disposable test database.
process.env.POSTGRES_URL =
  process.env.POSTGRES_TEST_URL || "postgres://ebuy:ebuy@localhost:55432/ebuy_test";
