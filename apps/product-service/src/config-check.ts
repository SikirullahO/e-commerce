// Stops the service before anything else loads when a production setting is missing or unsafe.
import { assertProductionConfig } from "@packages/utils/config/production";

assertProductionConfig("product-service");
