import swaggerAutogen from "swagger-autogen";

const doc = {
  info: {
    tutle: "Product Service API",
    description: "Automatically generated Swagger docs",
    version: "1.0.0",
  },
  host: "localhost:6002",
  schemes: ["http"],
};

const outputFile = "./swagger-output.json";
const endPointsFiles = ["./routes/product.routes.ts"];

swaggerAutogen(outputFile, endPointsFiles, doc);
