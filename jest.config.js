/** Unit tests for the Node services and shared packages (no running infrastructure required). */
module.exports = {
  projects: [
    "<rootDir>/apps/api-gateway/jest.config.cjs",
    "<rootDir>/apps/auth-service/jest.config.cjs",
    "<rootDir>/apps/product-service/jest.config.cjs",
    "<rootDir>/apps/kafka-service/jest.config.cjs",
    "<rootDir>/apps/order-service/jest.config.cjs",
    "<rootDir>/apps/agent-service/jest.config.cjs",
    "<rootDir>/packages/jest.config.cjs",
    "<rootDir>/apps/user-ui/jest.config.cjs",
  ],
};
