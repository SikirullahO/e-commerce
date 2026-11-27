/** Unit tests for the Node services (no running infrastructure required). */
module.exports = {
  projects: [
    "<rootDir>/apps/auth-service/jest.config.cjs",
    "<rootDir>/apps/product-service/jest.config.cjs",
    "<rootDir>/apps/kafka-service/jest.config.cjs",
    "<rootDir>/apps/order-service/jest.config.cjs",
  ],
};
